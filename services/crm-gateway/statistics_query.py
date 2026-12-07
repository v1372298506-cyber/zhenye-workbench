"""v17 count statistics. Request-local, explicit employee scope, no mirror.

Only counts whose basis can be proven equivalent by the caller are exposed.
Saved-attribution GMV and cohort funnel metrics are intentionally not aliases
for workbench current-customer-channel metrics.
"""
from datetime import date, datetime, timedelta
import json
import re
import time
from contextlib import contextmanager

from open_platform import BEIJING, OpenPlatformError
from query_scheduler import query_priority
from query_observation import record_stage

PREFIX = "/api/open/crm/v1"
CONTRACT = "workbench-performance-v1"
COUNT_METRICS = frozenset({"lead_count", "dispatch_customer_count"})
MAX_BODY_BYTES = 256 * 1024
REASONS = frozenset({"classification_unknown", "source_conflict", "source_not_ready",
                     "source_unavailable", "contract_not_verified", "dependency_unavailable",
                     "zero_denominator", "attribution_incomplete"})


def invalid():
    return OpenPlatformError(502, "OPEN_PLATFORM_QUERY_STATS_INVALID_RESPONSE")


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


def count_query(start, end, employee_ids, metrics):
    if (not isinstance(employee_ids, list) or not 1 <= len(employee_ids) <= 1000
            or any(not isinstance(value, str) or not re.fullmatch(r"[1-9][0-9]*", value) for value in employee_ids)
            or not metrics or not set(metrics).issubset(COUNT_METRICS)):
        raise OpenPlatformError(400, "OPEN_PLATFORM_QUERY_INVALID_SCOPE")
    return {"period": period(start, end), "scope": {"employee_ids": sorted(set(employee_ids))},
            "leads_source": "all", "enabled_only": False, "metrics": sorted(set(metrics))}


def validate_meta(meta, window=None):
    if not isinstance(meta, dict) or meta.get("contract_version") != CONTRACT:
        raise invalid()
    # Deliberately don't reinterpret generation time as data completeness.
    if window is not None:
        if meta.get("consistency") != "source_snapshot":
            raise invalid()
        validate_window(meta, window)


def validate_window(row, window):
    if row.get("effective_period") != window:
        raise invalid()  # This integration only requests completed historical days.
    watermark, complete = row.get("watermark_status"), row.get("data_complete_through")
    if watermark not in {"known", "unknown", "stopped"}:
        raise invalid()
    if watermark == "known":
        try:
            stamp = datetime.fromisoformat(complete)
            if stamp.utcoffset() != BEIJING.utcoffset(None):
                raise ValueError()
        except (ValueError, TypeError):
            raise invalid()
    elif complete is not None:
        raise invalid()


def read_counts(row, metrics):
    if not isinstance(row, dict) or not isinstance(row.get("metrics"), dict):
        raise invalid()
    values = {}
    for metric in metrics:
        item = row["metrics"].get(metric)
        if not isinstance(item, dict):
            raise invalid()
        if item.get("status") == "unavailable":
            if item.get("value") is not None or item.get("reason") not in REASONS:
                raise invalid()
            values[metric] = {"error": {"status": 503,
                "detail": "OPEN_PLATFORM_QUERY_STATS_" + item["reason"].upper()}}
        elif (item.get("status") == "ok" and item.get("reason") is None
              and isinstance(item.get("value"), str) and len(item["value"]) <= 16
              and re.fullmatch(r"0|[1-9][0-9]*", item["value"]) and int(item["value"]) <= 9007199254740991):
            values[metric] = int(item["value"])
        else:
            raise invalid()
    return values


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
                return self.request("POST", PREFIX + path, payload, deadline=deadline)

        if self.coalesce is None:
            return read()
        # Queue once per identical wire query. Distinct consumers still
        # validate their own scope and may detach without cancelling others.
        key = json.dumps(["statistics", query_priority.get(), path, payload], sort_keys=True)
        return self.coalesce(key, read, wait_timeout=max(0, deadline - time.monotonic()))

    def counts(self, queries, deadline):
        """Split safely at provider's 20-item cap; never sum distinct counts.

        Results retain input order even if the provider reorders batch keys.
        One chunk's failure does not discard previous complete chunks.
        """
        results = []
        offset = 0
        while offset < len(queries):
            chunk = []
            for query in queries[offset:offset + 20]:
                candidate = chunk + [query]
                envelope = {"queries": [{"key": str(offset + index), "query": item} for index, item in enumerate(candidate)]}
                if chunk and len(json.dumps(envelope, ensure_ascii=False, separators=(",", ":")).encode()) > MAX_BODY_BYTES:
                    break
                chunk = candidate
            try:
                if len(chunk) == 1:
                    response = self._request("/aggregates/performance", chunk[0], deadline)
                    validate_meta(response.get("meta"), chunk[0]["period"])
                    rows = response.get("results")
                    if not isinstance(rows, list) or len(rows) != 1:
                        raise invalid()
                    loaded = [read_counts(rows[0], chunk[0]["metrics"])]
                else:
                    keys = [str(index) for index in range(offset, offset + len(chunk))]
                    response = self._request("/aggregates/performance/batch", {"queries": [
                        {"key": key, "query": query} for key, query in zip(keys, chunk)]}, deadline)
                    validate_meta(response.get("meta"))
                    rows = response.get("results")
                    if not isinstance(rows, list) or len(rows) != len(chunk):
                        raise invalid()
                    by_key = {}
                    for row in rows:
                        if not isinstance(row, dict) or row.get("key") not in keys or row["key"] in by_key:
                            raise invalid()
                        by_key[row["key"]] = row
                    loaded = []
                    for key, query in zip(keys, chunk):
                        validate_window(by_key[key], query["period"])
                        loaded.append(read_counts(by_key[key], query["metrics"]))
                results.extend(loaded)
            except OpenPlatformError as error:
                results.extend({"error": {"status": error.status, "detail": error.detail}} for _ in chunk)
            offset += len(chunk)
        return results
