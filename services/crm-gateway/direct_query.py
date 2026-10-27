"""Signed, on-demand aggregate queries. No CRM mirror or business-data cache.

The provider must deliver the contract in open-platform-realtime-query-
requirements.md before this adapter can serve production data. Missing
capabilities fail explicitly; there is deliberately no mirror fallback.
"""
from __future__ import annotations

import math
import os
import json
import threading
import time
from datetime import datetime
from dataclasses import replace
from typing import Any

from open_platform import OpenPlatformClient, OpenPlatformError, OpenPlatformSettings


def direct_queries_enabled() -> bool:
    mode = os.environ.get("OPEN_PLATFORM_READ_MODE", "direct")
    if mode not in {"direct", "legacy-mirror"}:
        raise OpenPlatformError(503, "OPEN_PLATFORM_QUERY_NOT_CONFIGURED")
    return mode == "direct"


SUMMARY_COUNTS = (
    "total_customers", "valid_customers", "dispatch_customers",
    "new_customer_dispatch_customers", "dispatch_organizations",
    "deal_customers", "deal_organizations", "deal_orders", "dispatch_deal_customers",
)
HISTORY_COUNTS = ("dispatch_customers", "deal_customers", "deal_orders", "dispatch_deal_customers")


def _invalid() -> OpenPlatformError:
    return OpenPlatformError(502, "OPEN_PLATFORM_QUERY_INVALID_RESPONSE")


def _number(row: dict[str, Any], key: str, integer: bool = False, nullable: bool = False) -> float | int | None:
    if key not in row:
        raise _invalid()
    value = row[key]
    if nullable and value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or value < 0:
        raise _invalid()
    if integer and int(value) != value:
        raise _invalid()
    return int(value) if integer else value


def _text(row: dict[str, Any], key: str) -> str:
    value = row.get(key)
    if not isinstance(value, str):
        raise _invalid()
    return value


def _rows(value: Any) -> list[dict[str, Any]]:
    if not isinstance(value, list) or any(not isinstance(row, dict) for row in value):
        raise _invalid()
    return value


def _counts(row: dict[str, Any], counts: tuple[str, ...], money: str) -> dict[str, Any]:
    return {**{key: _number(row, key, integer=True) for key in counts}, money: _number(row, money)}


class DirectQueries:
    def __init__(self, client: OpenPlatformClient, path: str):
        # The proposed read-only operation contract uses a /query endpoint;
        # never send these POSTs to the provider's customer creation endpoint.
        if not path.startswith("/api/open/") or not path.endswith("/query") or "?" in path:
            raise OpenPlatformError(503, "OPEN_PLATFORM_QUERY_NOT_CONFIGURED")
        self.client = client
        self.path = path
        self._flight_lock = threading.Lock()
        self._flights: dict[str, dict[str, Any]] = {}

    @classmethod
    def configured(cls) -> "DirectQueries":
        path = os.environ.get("OPEN_PLATFORM_DIRECT_QUERY_PATH", "").strip()
        if not path:
            raise OpenPlatformError(503, "OPEN_PLATFORM_QUERY_NOT_CONFIGURED")
        timeout = max(1, min(8, float(os.environ.get("OPEN_PLATFORM_DIRECT_TIMEOUT_SECONDS", "5"))))
        settings = replace(
            OpenPlatformSettings.from_env(),
            retry_max_attempts=0,
            request_timeout_seconds=timeout,
            request_deadline_seconds=timeout,
        )
        return cls(OpenPlatformClient(settings), path)

    def _request(self, operation: str, **body: Any) -> tuple[dict[str, Any], str]:
        query = {"operation": operation, **body}
        key = json.dumps(query, sort_keys=True, separators=(",", ":"))
        return self._coalesce(key, lambda: self._read(query))

    def _coalesce(self, key: str, read: Any, wait_timeout: float | None = None) -> Any:
        from query_lifecycle import current_work,SharedSignal,check_cancelled
        check_cancelled();parent=current_work.get()
        with self._flight_lock:
            flight = self._flights.get(key)
            if flight is not None and flight['signal'].is_set():flight=None
            owner = flight is None
            if owner:
                flight = {"event": threading.Event(), "value": None, "error": None,"signal":SharedSignal(parent)}
                self._flights[key] = flight
            else:flight['signal'].add(parent)
        assert flight is not None
        if not owner:
            timeout = getattr(self, "max_wait_seconds", None) or getattr(getattr(self.client, "settings", None), "request_deadline_seconds", 5) or 5
            if wait_timeout is not None:
                timeout = max(0, min(timeout, wait_timeout))
            until=time.monotonic()+timeout
            while not flight['event'].wait(min(.05,max(0,until-time.monotonic())) if parent is not None else max(0,until-time.monotonic())):
                check_cancelled()
                if time.monotonic()>=until:raise OpenPlatformError(503, "OPEN_PLATFORM_QUERY_BUSY")
            check_cancelled()
            if flight["error"] is not None:
                raise flight["error"]
            return flight["value"]
        context=current_work.set(flight['signal'])
        try:
            flight["value"] = read()
            check_cancelled()
        except OpenPlatformError as error:
            flight["error"] = error
            raise
        except Exception as error:
            flight["error"] = OpenPlatformError(503, "OPEN_PLATFORM_QUERY_ITEM_UNAVAILABLE")
            raise flight["error"] from error
        finally:
            current_work.reset(context)
            with self._flight_lock:
                if self._flights.get(key) is flight:self._flights.pop(key, None)
                flight["event"].set()
        # Publish the shared value before applying this owner's private
        # cancellation. A still-interested follower must keep its result.
        check_cancelled()
        return flight['value']

    def _read(self, query: dict[str, Any]) -> tuple[dict[str, Any], str]:
        response = self.client.request("POST", self.path, query)
        payload = response.get("data")
        if not isinstance(payload, dict):
            raise _invalid()
        as_of = response.get("data_as_of")
        if not isinstance(as_of, str) or not as_of.strip():
            raise _invalid()
        try:
            if datetime.fromisoformat(as_of.replace("Z", "+00:00")).tzinfo is None:
                raise ValueError("timezone required")
        except ValueError:
            raise _invalid()
        # Do not retain provider envelopes or arbitrary fields, even on error.
        return payload, as_of

    @staticmethod
    def scope(start: str, end: str, brand: str, employee_ids: list[str]) -> dict[str, Any]:
        if brand not in {"ALL", "ZHENYAN", "YEMEI"} or any(not str(value).isdigit() for value in employee_ids):
            raise OpenPlatformError(400, "OPEN_PLATFORM_QUERY_INVALID_SCOPE")
        return {"brand": brand, "crm_employee_ids": sorted(set(employee_ids)), "date_from": start, "date_to": end, "timezone": "Asia/Shanghai"}

    @staticmethod
    def _summary(row: dict[str, Any], as_of: str) -> dict[str, Any]:
        return {**_counts(row, SUMMARY_COUNTS, "deal_amount"), "metric_source": "OPEN_PLATFORM_QUERY", "data_as_of": as_of}

    def summary(self, start: str, end: str, brand: str, employee_ids: list[str]) -> dict[str, Any]:
        row, as_of = self._request("summary", scope=self.scope(start, end, brand, employee_ids))
        return self._summary(row, as_of)

    def summaries(self, scopes: list[dict[str, Any]], historical: bool = False) -> list[dict[str, Any]]:
        if not 1 <= len(scopes) <= 100:
            raise OpenPlatformError(400, "OPEN_PLATFORM_QUERY_INVALID_BATCH")
        payload, as_of = self._request("historical_summary_batch" if historical else "summary_batch", queries=[{"key": str(index), "scope": scope} for index, scope in enumerate(scopes)])
        results = _rows(payload.get("results"))
        expected = {str(index) for index in range(len(scopes))}
        keys = [_text(row, "key") for row in results]
        if len(keys) != len(expected) or set(keys) != expected:
            raise _invalid()
        by_key = {row["key"]: row for row in results}
        output = []
        for index in range(len(scopes)):
            row = by_key[str(index)]
            if isinstance(row.get("data"), dict) and "error" not in row:
                try:
                    value = {**_counts(row["data"], HISTORY_COUNTS, "deal_amount"), "metric_source": "OPEN_PLATFORM_QUERY", "data_as_of": as_of} if historical else self._summary(row["data"], as_of)
                    output.append({"rows": [value]})
                except OpenPlatformError as error:
                    output.append({"error": {"status": error.status, "detail": error.detail}})
            elif isinstance(row.get("error"), dict) and "data" not in row:
                # Only reflect allow-listed capability/state codes; never a
                # provider detail that could contain identities or credentials.
                code = row["error"].get("code")
                safe = {"OUTSIDE_SCOPE", "EMPLOYEE_NOT_FOUND", "EMPLOYEE_UNLINKED", "HISTORY_NOT_AVAILABLE", "DATA_NOT_READY", "OPERATION_NOT_SUPPORTED"}
                detail = f"OPEN_PLATFORM_QUERY_{code}" if code in safe else "OPEN_PLATFORM_QUERY_ITEM_UNAVAILABLE"
                output.append({"error": {"status": 503, "detail": detail}})
            else:
                raise _invalid()
        return output

    def historical_summary(self, start: str, end: str, brand: str, employee_ids: list[str]) -> dict[str, Any]:
        row, as_of = self._request("historical_summary", scope=self.scope(start, end, brand, employee_ids))
        return {**_counts(row, HISTORY_COUNTS, "deal_amount"), "metric_source": "OPEN_PLATFORM_QUERY", "data_as_of": as_of}

    def employees(self, employee_ids: list[str]) -> dict[str, Any]:
        row, _ = self._request("employees", crm_employee_ids=sorted(set(employee_ids)))
        values = []
        seen = set()
        for employee in _rows(row.get("employees")):
            employee_id = _text(employee, "crm_employee_id")
            if employee_id not in employee_ids or employee_id in seen:
                raise _invalid()
            seen.add(employee_id)
            values.append({"crm_employee_id": employee_id, "created_at": _text(employee, "created_at")})
        return {"employees": values}

    @staticmethod
    def _cycle(row: dict[str, Any]) -> dict[str, Any]:
        return {"cycle_days": _number(row, "cycle_days", nullable=True), "cycle_samples": _number(row, "cycle_samples", integer=True)}

    @classmethod
    def _project(cls, row: dict[str, Any], dispatched: bool = False, depth: int = 0) -> dict[str, Any]:
        if depth > 8:
            raise _invalid()
        value = {"name": _text(row, "name"), **_counts(row, ("deal_customers", "deal_orders"), "gmv"), **cls._cycle(row)}
        if row.get("focus") in {"MAJOR", "REGENERATIVE"}:
            value["focus"] = row["focus"]
        if dispatched:
            value.update({"dispatch_customers": _number(row, "dispatch_customers", integer=True), "share": _number(row, "share")})
            if "children" in row:
                value["children"] = [cls._project(child, True, depth + 1) for child in _rows(row["children"])]
        return value

    def deep_dive(self, start: str, end: str, brand: str, employee_ids: list[str]) -> dict[str, Any]:
        row, as_of = self._request("deep_dive", scope=self.scope(start, end, brand, employee_ids))
        counts = ("deal_orders", "deal_customers", "deal_organizations", "dispatch_organizations", "new_customer_dispatch_customers")
        value = {**_counts(row, counts, "gmv"), "average_order_value": _number(row, "average_order_value"), **self._cycle(row), "data_as_of": as_of}
        buckets = row.get("cycle_buckets")
        if not isinstance(buckets, list) or len(buckets) != 3:
            raise _invalid()
        value["cycle_buckets"] = [_number({"value": item}, "value", integer=True) for item in buckets]
        value["dispatch_projects"] = [self._project(item, True) for item in _rows(row.get("dispatch_projects"))]
        value["deal_projects"] = [self._project(item) for item in _rows(row.get("deal_projects"))]
        value["organization_types"] = [{"id": _text(item, "id"), "name": _text(item, "name"), "path": _text(item, "path"), **_counts(item, ("dispatch_organizations", "dispatch_customers", "deal_organizations", "deal_customers"), "gmv")} for item in _rows(row.get("organization_types"))]
        return value

    def dispatch_projects(self, start: str, end: str, brand: str, employee_ids: list[str]) -> dict[str, Any]:
        # Explicit old /query-contract deployments keep their supported deep
        # operation; do not invent a new operation on the external platform.
        value = self.deep_dive(start, end, brand, employee_ids)
        return {key: value[key] for key in ("deal_orders", "gmv", "dispatch_projects")}

    def recent_deals(self, start: str, end: str, brand: str, employee_ids: list[str], limit: int) -> dict[str, Any]:
        row, _ = self._request("recent_deals", scope=self.scope(start, end, brand, employee_ids), limit=limit)
        deals = _rows(row.get("deals"))
        if len(deals) > limit:
            raise _invalid()
        return {"deals": [{**{key: _text(item, key) for key in ("id", "createdAt", "dealDate", "organization", "projects")}, "amount": _number(item, "amount"), "cycleDays": _number(item, "cycleDays")} for item in deals]}
