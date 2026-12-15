"""Shared transport for bounded Open Platform analytics requests."""
from datetime import date, timedelta
import json
import re
from decimal import Decimal
import time
from contextlib import contextmanager

from open_platform import OpenPlatformError
from query_scheduler import query_priority
from query_observation import record_stage

PREFIX = "/api/open/crm/v1"
MAX_BODY_BYTES = 256 * 1024
REASONS = frozenset({"classification_unknown", "source_conflict", "source_not_ready",
                     "source_unavailable", "contract_not_verified", "dependency_unavailable",
                     "zero_denominator", "attribution_incomplete"})


def period(start, end):
    """Internal inclusive Beijing dates -> provider exclusive next midnight."""
    try:
        first, last = date.fromisoformat(start), date.fromisoformat(end)
        if first < date(2000, 1, 1) or first > last:
            raise ValueError()
        return {"start": f"{first.isoformat()}T00:00:00+08:00",
                "end": f"{(last + timedelta(days=1)).isoformat()}T00:00:00+08:00"}
    except (ValueError, TypeError, OverflowError):
        raise OpenPlatformError(400, "OPEN_PLATFORM_QUERY_INVALID_SCOPE")


CONTRACT = "analytics-query-v2"


def analytics_response(response, requested, common=None):
    """Normalize the v2 envelope without retaining facts or inventing zeroes."""
    def invalid():
        raise OpenPlatformError(502, "OPEN_PLATFORM_QUERY_STATS_INVALID_RESPONSE")

    if not isinstance(response, dict) or not isinstance(response.get("meta"), dict):
        invalid()
    meta = {**(common or {}), **response["meta"]}
    if meta.get("contract_version") != CONTRACT:
        invalid()
    tenants = meta.get("effective_tenants")
    if not isinstance(tenants, list):
        invalid()
    tenant_ids = set()
    for item in tenants:
        identity = item.get("tenant_id") if isinstance(item, dict) else None
        if not isinstance(identity, str) or not identity or identity in tenant_ids:
            invalid()
        tenant_ids.add(identity)
    filters = requested.get("filters", {})
    if filters.get("tenant_ids") is not None and not tenant_ids.issubset(set(filters["tenant_ids"])):
        invalid()
    if filters.get("tenant_id") is not None and not tenant_ids.issubset({filters["tenant_id"]}):
        invalid()
    rows, paging = response.get("rows"), response.get("paging")
    if (not isinstance(rows, list) or not isinstance(paging, dict)
            or type(paging.get("row_count")) is not int or paging["row_count"] != len(rows)
            or "next_page_token" not in paging):
        invalid()
    first = not requested.get("page_token")
    summary = response.get("summary")
    if first:
        if not isinstance(summary, dict) or not isinstance(summary.get("total"), dict) or not isinstance(summary.get("by_tenant"), list):
            invalid()
        summary_tenants = set()
        for item in summary["by_tenant"]:
            identity = item.get("tenant_id") if isinstance(item, dict) else None
            if identity not in tenant_ids or identity in summary_tenants or not isinstance(item.get("metrics"), dict):
                invalid()
            summary_tenants.add(identity)
        if summary_tenants != tenant_ids:
            invalid()
    elif summary is not None:
        invalid()
    if not requested.get("dimensions") and not requested.get("granularity"):
        if rows or paging["next_page_token"] is not None or not first:
            invalid()
        metrics = summary["total"]
        if any(key not in metrics for key in requested.get("metrics", [])):
            invalid()
        return {**response, "meta": meta, "rows": [{"dimensions": {}, "metrics": metrics}],
                "paging": {"row_count": 1, "next_page_token": None}}
    normalized, seen = [], set()
    for row in rows:
        if not isinstance(row, dict):
            invalid()
        tenant, dimensions = row.get("tenant_id"), row.get("dimensions")
        if tenant not in tenant_ids or not isinstance(dimensions, dict) or not isinstance(row.get("metrics"), dict):
            invalid()
        if set(dimensions) != set(requested.get("dimensions", [])):
            invalid()
        shaped = {}
        for key, obj in dimensions.items():
            if not isinstance(obj, dict) or ("tenant_id" in obj and obj["tenant_id"] != tenant):
                invalid()
            shaped[key] = {**obj, "tenant_id": tenant}
        identity = json.dumps([tenant, {key: {field: obj.get(field) for field in
            ("employee_id", "project_id", "channel_id", "city_code", "unmarked", "unresolved") if field in obj}
            for key, obj in dimensions.items()}, row.get("bucket")], sort_keys=True)
        if identity in seen:
            invalid()
        seen.add(identity)
        normalized.append({**row, "dimensions": shaped})
    # Merge only disjoint tenant partitions of the same scoped employee.
    # Overlapping employee rows must never be summed into a team total.
    if requested.get("dimensions") == ["employee"]:
        combined = {}
        for row in normalized:
            employee = row["dimensions"]["employee"].get("employee_id")
            if not isinstance(employee, str) or employee not in filters.get("employee_ids", []):
                invalid()
            key = (employee, json.dumps(row.get("bucket"), sort_keys=True))
            if key not in combined:
                combined[key] = row
                continue
            previous = combined[key]
            merged = dict(previous["metrics"])
            for metric in requested.get("metrics", []):
                left, right = merged.get(metric), row["metrics"].get(metric)
                if not isinstance(left, dict) or not isinstance(right, dict):
                    invalid()
                if left.get("status") == "unavailable" or right.get("status") == "unavailable":
                    merged[metric] = left if left.get("status") == "unavailable" else right
                    continue
                if metric.endswith("_avg_days") or any(item.get("status") != "ok" or item.get("reason") is not None for item in (left, right)):
                    invalid()
                values = [item.get("value") for item in (left, right)]
                if any(not isinstance(value, str) or not re.fullmatch(r"(?:0|[1-9][0-9]*)(?:\.[0-9]{2})?", value) for value in values):
                    invalid()
                total = sum((Decimal(value) for value in values), Decimal(0))
                merged[metric] = {"status": "ok", "value": f"{total:.2f}" if any("." in value for value in values) else str(total), "reason": None}
            combined[key] = {**previous, "metrics": merged}
        normalized = list(combined.values())
    return {**response, "meta": meta, "rows": normalized, "paging": {**paging, "row_count": len(normalized)}}


def analytics_wire(path, requested, response):
    if path == "/analytics/query":
        return analytics_response(response, requested)
    if path != "/analytics/query/batch":
        return response
    if not isinstance(response, dict) or not isinstance(response.get("meta"), dict) or response["meta"].get("contract_version") != CONTRACT:
        raise OpenPlatformError(502, "OPEN_PLATFORM_QUERY_STATS_INVALID_RESPONSE")
    plans = {item["key"]: item["query"] for item in requested["queries"]}
    results = response.get("results")
    if not isinstance(results, list):
        raise OpenPlatformError(502, "OPEN_PLATFORM_QUERY_STATS_INVALID_RESPONSE")
    normalized = []
    for item in results:
        if not isinstance(item, dict) or item.get("key") not in plans:
            raise OpenPlatformError(502, "OPEN_PLATFORM_QUERY_STATS_INVALID_RESPONSE")
        if item.get("status") not in {"ok", "success"} or item.get("error") is not None:
            normalized.append(item)
            continue
        try:
            normalized.append(analytics_response(item, plans[item["key"]], response["meta"]))
        except OpenPlatformError as error:
            normalized.append({"key": item["key"], "status": "error",
                               "error": {"code": "invalid_response", "gateway_detail": error.detail}})
    return {**response, "results": normalized}


class StatisticsQueries:
    def __init__(self, request, slots, coalesce=None):
        self.request, self.slots, self.coalesce = request, slots, coalesce

    @contextmanager
    def _admitted(self, deadline):
        started = time.monotonic()
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise OpenPlatformError(503, "OPEN_PLATFORM_QUERY_STATS_BUSY")
        if hasattr(self.slots, 'admit'):
            entered = False
            try:
                with self.slots.admit(query_priority.get(), timeout=min(8,remaining)):
                    entered = True
                    record_stage('statisticsSlotWaitMs',(time.monotonic()-started)*1000)
                    yield
            except OpenPlatformError as error:
                if not entered:
                    record_stage('statisticsSlotWaitMs',(time.monotonic()-started)*1000)
                    raise OpenPlatformError(503, "OPEN_PLATFORM_QUERY_STATS_BUSY") from None
                raise
            return
        acquired = self.slots.acquire(timeout=max(0,min(8,remaining)))
        record_stage('statisticsSlotWaitMs',(time.monotonic()-started)*1000)
        if not acquired:
            raise OpenPlatformError(503, "OPEN_PLATFORM_QUERY_STATS_BUSY")
        try:
            yield
        finally:
            self.slots.release()

    def _request(self, path, payload, deadline):
        if len(json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode()) > MAX_BODY_BYTES:
            raise OpenPlatformError(400, "OPEN_PLATFORM_QUERY_INVALID_SCOPE")
        def read():
            with self._admitted(deadline):
                if time.monotonic() >= deadline:
                    raise OpenPlatformError(503, "OPEN_PLATFORM_SEARCH_QUERY_BUDGET")
                return analytics_wire(path, payload, self.request("POST", PREFIX + path, payload, deadline=deadline))

        if self.coalesce is None:
            return read()
        # Queue once per identical wire query. Distinct consumers still
        # validate their own scope and may detach without cancelling others.
        key = json.dumps(["statistics", query_priority.get(), path, payload], sort_keys=True)
        return self.coalesce(key, read, wait_timeout=max(0, deadline - time.monotonic()))
