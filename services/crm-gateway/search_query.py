"""Request-scoped aggregation of existing Open Platform /search endpoints.

No database, mirror, persistent dictionary or completed-result cache is used.
Only in-flight equal queries share a result. A query never reports a partial
page set as a complete metric. Missing cross-period relations fail explicitly.
"""
from __future__ import annotations

import json
import logging
import os
import threading
import time
from dataclasses import replace
from datetime import date, datetime, timedelta
from decimal import Decimal, InvalidOperation
from typing import Any

from direct_query import DirectQueries
from open_platform import BEIJING, OBJECTS, OBJECT_PROPERTIES, OpenPlatformClient, OpenPlatformError, OpenPlatformSettings, beijing_now, day_windows

_logger = logging.getLogger("uvicorn.error")
REQUIRED_FIELDS = {
    "customers": {"customer_id", "channel_id", "create_time", "customer_type", "update_time", "del_flag"},
    "dispatches": {"dispatch_id", "customer_id", "create_time", "org_id", "update_time", "del_flag"},
    "deals": {"deal_id", "customer_id", "dispatch_id", "org_id", "amount", "transaction_type", "deal_status", "deal_date", "create_time", "update_time", "del_flag"},
    "dispatch_items": {"item_id", "dispatch_id", "customer_id", "data_id", "data_name", "create_time", "update_time", "del_flag"},
    "deal_items": {"item_id", "deal_id", "customer_id", "data_id", "data_name", "amount", "deal_date", "deal_status", "transaction_type", "update_time", "del_flag"},
}


def live(row: dict[str, Any]) -> bool:
    return int(row.get("del_flag") or 0) != 1


def chunks(values: set[str] | list[str]):
    ordered = sorted(set(values))
    for index in range(0, len(ordered), 500):
        yield ordered[index:index + 500]


def id_filter(field: str, values: list[str]) -> dict[str, Any]:
    if any(not value.isdigit() for value in values):
        raise OpenPlatformError(400, "OPEN_PLATFORM_QUERY_INVALID_SCOPE")
    return {"field": field, "op": "in", "values": [int(value) for value in values]}


class SearchSource:
    """All dictionaries and relation maps die with this one HTTP operation."""

    def __init__(self, client: OpenPlatformClient, scopes: list[dict[str, Any]], budget_seconds: float = 40, page_limit: int = 200):
        self.client = client
        self.started = time.monotonic()
        self.deadline = self.started + budget_seconds
        self.page_limit = page_limit
        self.pages = 0
        self.start = min(scope["date_from"] for scope in scopes)
        self.end = max(scope["date_to"] for scope in scopes)
        self.today = beijing_now().date().isoformat()
        self.employee_ids = {value for scope in scopes for value in scope["crm_employee_ids"]}
        self.global_scope = any(not scope["crm_employee_ids"] for scope in scopes)
        self.data_as_of: str | None = None
        self._loaded: dict[str, Any] = {}
        self._known: dict[str, dict[str, dict[str, Any]]] = {}
        self._events: dict[str, list[dict[str, Any]]] = {}

    def check_budget(self) -> None:
        if time.monotonic() >= self.deadline or self.pages >= self.page_limit:
            raise OpenPlatformError(503, "OPEN_PLATFORM_SEARCH_QUERY_BUDGET")

    @staticmethod
    def _merge(target: dict[str, dict[str, Any]], kind: str, rows: list[dict[str, Any]]) -> None:
        key_field = OBJECTS[kind][0]
        for row in rows:
            identity = row.get(key_field)
            if identity is None or not str(identity).isdigit():
                raise OpenPlatformError(502, "OPEN_PLATFORM_QUERY_INVALID_RESPONSE")
            key = str(identity)
            old = target.get(key)
            if old is None or old == row:
                target[key] = row
                continue
            old_time, new_time = old.get("update_time"), row.get("update_time")
            if not old_time or not new_time or old_time == new_time:
                # Same-ID versions have no authoritative ordering. Do not
                # sum duplicates, resurrect a deleted row, or guess a winner.
                raise OpenPlatformError(502, "OPEN_PLATFORM_SEARCH_AMBIGUOUS_RECORD")
            if str(new_time) > str(old_time):
                target[key] = row

    def search(self, kind: str, filters: list[dict[str, Any]] | None = None) -> list[dict[str, Any]]:
        key = json.dumps([kind, filters], sort_keys=True)
        if key in self._loaded:
            return self._loaded[key]
        after = "0"
        result: dict[str, dict[str, Any]] = {}
        while True:
            self.check_budget()
            payload: dict[str, Any] = {"filters": [*(filters or []), {"field": "del_flag", "op": "in", "values": [0, 1]}], "limit": 200, "after": after}
            properties = OBJECT_PROPERTIES[kind]
            if properties:
                payload["properties"] = properties
            response = self.client.request("POST", f"/api/open/crm/v1/{OBJECTS[kind][2]}/search", payload)
            self.pages += 1
            rows = response.get("results")
            if not isinstance(rows, list) or any(not isinstance(row, dict) or not REQUIRED_FIELDS.get(kind, set()).issubset(row) for row in rows):
                raise OpenPlatformError(502, "OPEN_PLATFORM_QUERY_INVALID_RESPONSE")
            for row in rows:
                for condition in payload["filters"]:
                    field = condition["field"]
                    if field not in row:
                        continue  # Some documented filter-only fields aren't returned.
                    if condition["op"] == "in" and str(row[field]) not in {str(value) for value in condition["values"]}:
                        raise OpenPlatformError(502, "OPEN_PLATFORM_SEARCH_FILTER_NOT_APPLIED")
                    if condition["op"] == "between":
                        try:
                            value = datetime.fromisoformat(str(row[field]).replace("Z", "+00:00"))
                            if value.tzinfo:
                                value = value.astimezone(BEIJING).replace(tzinfo=None)
                            low = datetime.fromisoformat(condition["value"])
                            high = datetime.fromisoformat(condition["high_value"])
                        except (TypeError, ValueError):
                            raise OpenPlatformError(502, "OPEN_PLATFORM_QUERY_INVALID_RESPONSE")
                        if not low <= value <= high:
                            raise OpenPlatformError(502, "OPEN_PLATFORM_SEARCH_FILTER_NOT_APPLIED")
            self._merge(result, kind, rows)
            stamp = response.get("server_time")
            if isinstance(stamp, str):
                # The earliest response timestamp, not proof of atomicity:
                # individual requests may see different provider snapshots.
                self.data_as_of = min(self.data_as_of, stamp) if self.data_as_of else stamp
            paging = response.get("paging")
            if not isinstance(paging, dict):
                raise OpenPlatformError(502, "OPEN_PLATFORM_QUERY_INVALID_RESPONSE")
            next_value = paging.get("next")
            if not next_value:
                break
            next_after = str(next_value.get("after", "")) if isinstance(next_value, dict) else ""
            if not next_after.isdigit() or int(next_after) <= int(after):
                raise OpenPlatformError(502, "OPEN_PLATFORM_SEARCH_INVALID_CURSOR")
            after = next_after
        values = list(result.values())
        self._merge(self._known.setdefault(kind, {}), kind, values)
        self._loaded[key] = values
        return values

    def period(self, kind: str, start: str, end: str, extra: list[dict[str, Any]] | None = None, field: str = "create_time") -> list[dict[str, Any]]:
        result: dict[str, dict[str, Any]] = {}
        for low, high in day_windows(start, end):
            filters = [{"field": field, "op": "between", "value": f"{low} 00:00:00", "high_value": f"{high} 23:59:59"}, *(extra or [])]
            self._merge(result, kind, self.search(kind, filters))
        return list(result.values())

    def records(self, kind: str) -> list[dict[str, Any]]:
        cache_key = f"dictionary:{kind}"
        if cache_key in self._loaded:
            return self._loaded[cache_key]
        if kind == "employees":
            rows = [row for batch in chunks(self.employee_ids) for row in self.search(kind, [id_filter("crm_employee_id", batch)])]
        elif kind == "channels" and not self.global_scope:
            employees = self.records("employees")
            channels = {str(item["channel_id"]) for row in employees if live(row) for item in row.get("managed_channels", []) if isinstance(item, dict) and item.get("channel_id") is not None}
            rows = [row for batch in chunks(channels) for row in self.search(kind, [id_filter("channel_id", batch)])]
        elif kind in {"channel_types", "organization_types", "project_types"}:
            self.check_budget()
            response = self.client.request("POST", f"/api/open/crm/v1/{OBJECTS[kind][2]}/tree", {})
            self.pages += 1
            rows = []
            def flatten(nodes: Any, depth: int = 0):
                if depth > 32 or not isinstance(nodes, list):
                    raise OpenPlatformError(502, "OPEN_PLATFORM_QUERY_INVALID_RESPONSE")
                for row in nodes:
                    if not isinstance(row, dict):
                        raise OpenPlatformError(502, "OPEN_PLATFORM_QUERY_INVALID_RESPONSE")
                    rows.append({key: value for key, value in row.items() if key != "children"})
                    flatten(row.get("children", []), depth + 1)
            flatten(response.get("results"))
        elif kind == "organizations":
            events = self._events.get("dispatches", []) + self._events.get("deals", [])
            ids = {str(row["org_id"]) for row in events if row.get("org_id") is not None}
            rows = [row for batch in chunks(ids) for row in self.search(kind, [id_filter("org_id", batch)])]
        elif kind == "projects":
            # New /search item rows already carry authoritative data_name.
            # Never scan every project merely to translate one ambiguous ID.
            rows = []
        else:
            rows = self.search(kind)
        self._loaded[cache_key] = [row for row in rows if live(row)]
        return self._loaded[cache_key]

    def _event_rows(self, kind: str) -> list[dict[str, Any]]:
        if kind not in self._events:
            self._events[kind] = [row for row in self.period(kind, self.start, self.end) if live(row)]
        return self._events[kind]

    def records_in_range_for_channels(self, kind: str, start: str, end: str, channel_ids: set[str]) -> list[dict[str, Any]]:
        from app import in_range
        rows = [row for row in self._event_rows(kind) if in_range(row.get("create_time"), start, end)]
        customers = self.customer_index_by_ids({str(row["customer_id"]) for row in rows})
        return [row for row in rows if str(customers.get(str(row["customer_id"]), {}).get("channel_id")) in channel_ids and live(customers[str(row["customer_id"])])]

    def customer_index_in_range(self, channel_ids: set[str], start: str, end: str) -> dict[str, dict[str, Any]]:
        from app import in_range
        # All member/day scopes use the union date range, sharing one request-
        # local scan rather than querying 12 members x four days separately.
        cache_key = "period_customers"
        if cache_key not in self._loaded:
            ids = {str(row["channel_id"]) for row in self.records("channels")}
            rows = [row for batch in chunks(ids) for row in self.period("customers", self.start, self.end, [id_filter("channel_id", batch)])]
            self._loaded[cache_key] = rows
        return {str(row["customer_id"]): row for row in self._loaded[cache_key] if live(row) and str(row.get("channel_id")) in channel_ids and in_range(row.get("create_time"), start, end)}

    def records_by_ids(self, kind: str, record_ids: set[str]) -> dict[str, dict[str, Any]]:
        if not record_ids:
            return {}
        known = self._known.setdefault(kind, {})
        missing = record_ids - known.keys()
        # A recent update-time lookup can locate older customers without
        # assuming their creation date changed when they were dispatched.
        recent_start = (date.fromisoformat(self.today) - timedelta(days=29)).isoformat()
        for batch in chunks(missing):
            self.period(kind, recent_start, self.today, [id_filter(OBJECTS[kind][0], batch)], "update_time")
        missing = record_ids - known.keys()
        high = date.fromisoformat(self.today)
        while missing and high.year >= 2000:
            self.check_budget()
            low = max(date(2000, 1, 1), high - timedelta(days=29))
            for batch in chunks(missing):
                self.period(kind, low.isoformat(), high.isoformat(), [id_filter(OBJECTS[kind][0], batch)])
            missing = record_ids - known.keys()
            high = low - timedelta(days=1)
        if missing:
            raise OpenPlatformError(503, "OPEN_PLATFORM_SEARCH_RELATION_UNAVAILABLE")
        return {key: known[key] for key in record_ids if live(known[key])}

    def customer_index_by_ids(self, ids: set[str]) -> dict[str, dict[str, Any]]:
        return self.records_by_ids("customers", ids)

    def records_by_parent_ids(self, kind: str, parent_ids: set[str]) -> list[dict[str, Any]]:
        if not parent_ids:
            return []
        parent_kind = "dispatches" if kind == "dispatch_items" else "deals"
        parent_field = "dispatch_id" if kind == "dispatch_items" else "deal_id"
        parents = self.records_by_ids(parent_kind, parent_ids)
        start = min(str(row["create_time"])[:10] for row in parents.values()) if parents else self.start
        rows = [row for batch in chunks(parent_ids) for row in self.period(kind, start, max(self.end, self.today), [id_filter(parent_field, batch)])]
        return [row for row in rows if live(row)]

    def metric_summary(self, channels: set[str], start: str, end: str, request_id: str | None = None, history_only: bool = False) -> dict[str, Any]:
        from app import Metrics
        customers = {} if history_only else self.customer_index_in_range(channels, start, end)
        dispatches = self.records_in_range_for_channels("dispatches", start, end, channels)
        deals = [row for row in self.records_in_range_for_channels("deals", start, end, channels) if Metrics._valid_deal(row)]
        dispatched = {str(row["customer_id"]) for row in dispatches}
        dealt = {str(row["customer_id"]) for row in deals}
        try:
            amounts = [Decimal(str(row["amount"])) for row in deals]
            if any(not amount.is_finite() or amount < 0 for amount in amounts):
                raise InvalidOperation()
            amount = float(sum(amounts, Decimal(0)).quantize(Decimal(".01")))
        except (KeyError, InvalidOperation, ValueError):
            raise OpenPlatformError(502, "OPEN_PLATFORM_QUERY_INVALID_RESPONSE")
        return {"total_customers": len(customers), "valid_customers": sum(row.get("customer_type") is None or int(row["customer_type"]) != 6 for row in customers.values()), "dispatch_customers": len(dispatched), "new_customer_dispatch_customers": len(dispatched & customers.keys()), "dispatch_organizations": len({str(row["org_id"]) for row in dispatches if row.get("org_id") is not None}), "deal_customers": len(dealt), "deal_organizations": len({str(row["org_id"]) for row in deals if row.get("org_id") is not None}), "deal_orders": len(deals), "dispatch_deal_customers": len(dispatched & dealt), "deal_amount": amount, "metric_source": "OPEN_PLATFORM_QUERY"}

    def historical_summary(self, channels: set[str], start: str, end: str) -> dict[str, Any]:
        return self.metric_summary(channels, start, end, history_only=True)

    def recent_deal_ledger_rows(self, channels: set[str], start: str, end: str, limit: int) -> list[dict[str, Any]]:
        from app import Metrics
        rows = [row for row in self.records_in_range_for_channels("deals", start, end, channels) if Metrics._valid_deal(row)]
        return sorted(rows, key=lambda row: (str(row["create_time"]), int(row["deal_id"])), reverse=True)[:limit]


class SearchQueries(DirectQueries):
    def __init__(self, client: OpenPlatformClient, budget_seconds: float = 40):
        self.client = client
        self.budget_seconds = budget_seconds
        self.max_wait_seconds = budget_seconds + 6
        self._flight_lock = threading.Lock()
        self._flights: dict[str, dict[str, Any]] = {}
        self._slots = threading.BoundedSemaphore(4)

    @classmethod
    def configured(cls):
        # This app was verified to have a 50-request/10-second path window and
        # 300 requests/minute. A single shared client at >=0.3s stays below
        # both even during the isolated check alongside the legacy worker.
        # Never multiply this allowance by users or query scopes.
        interval = max(.3, float(os.environ.get("OPEN_PLATFORM_DIRECT_SEARCH_INTERVAL_SECONDS", ".3")))
        settings = replace(OpenPlatformSettings.from_env(), retry_max_attempts=0, request_interval_seconds=interval, request_timeout_seconds=5, request_deadline_seconds=6)
        return cls(OpenPlatformClient(settings))

    def request(self, method: str, path: str, payload: dict[str, Any]):
        # Share identical dictionary/event pages only while they are pending.
        # Distinct consumers still apply their own authorized scope afterwards.
        return self._coalesce(json.dumps(["search_page", method, path, payload], sort_keys=True), lambda: self.client.request(method, path, payload))

    def _calculate(self, operation: str, scopes: list[dict[str, Any]], limit: int):
        from app import Metrics
        source = SearchSource(self, scopes, self.budget_seconds)
        metrics = Metrics(source)
        results = []
        for scope in scopes:
            try:
                args = (scope["date_from"], scope["date_to"], scope["brand"], scope["crm_employee_ids"])
                if any(identity not in metrics.employees for identity in scope["crm_employee_ids"]):
                    raise OpenPlatformError(503, "OPEN_PLATFORM_QUERY_EMPLOYEE_NOT_FOUND")
                channels, warning = metrics.channel_scope(scope["brand"], scope["crm_employee_ids"])
                if warning or not channels:
                    raise OpenPlatformError(503, "OPEN_PLATFORM_QUERY_EMPLOYEE_UNLINKED" if scope["crm_employee_ids"] else "OPEN_PLATFORM_QUERY_OUTSIDE_SCOPE")
                if operation == "deep_dive":
                    value = metrics.deep_dive(*args)
                elif operation == "recent_deals":
                    value = {"deals": metrics.recent_deals(scope["date_from"][:7], scope["brand"], scope["crm_employee_ids"], limit)}
                elif operation == "historical_summary":
                    value = metrics.historical_summary(*args)
                else:
                    value = metrics.summary(*args)
                results.append({"rows": [value]})
            except OpenPlatformError as error:
                results.append({"error": {"status": error.status, "detail": error.detail}})
        _logger.info(json.dumps({"event": "crm_gateway_search_query_timing", "operation": operation, "queries": len(scopes), "pages": source.pages, "durationMs": round((time.monotonic() - source.started) * 1000, 1), "successfulItems": sum("rows" in result for result in results), "errorCodes": sorted({result["error"]["detail"] for result in results if "error" in result})}, separators=(",", ":")))
        return results

    def _operation(self, operation: str, scopes: list[dict[str, Any]], limit: int = 8):
        key = json.dumps([operation, scopes, limit], sort_keys=True)
        def read():
            if not self._slots.acquire(timeout=.5):
                raise OpenPlatformError(503, "OPEN_PLATFORM_QUERY_BUSY")
            try:
                return self._calculate(operation, scopes, limit)
            finally:
                self._slots.release()
        return self._coalesce(key, read)

    def summary(self, start: str, end: str, brand: str, employee_ids: list[str]):
        result = self.summaries([self.scope(start, end, brand, employee_ids)])[0]
        if "error" in result:
            raise OpenPlatformError(result["error"]["status"], result["error"]["detail"])
        return result["rows"][0]

    def summaries(self, scopes: list[dict[str, Any]], historical: bool = False):
        if not 1 <= len(scopes) <= 100:
            raise OpenPlatformError(400, "OPEN_PLATFORM_QUERY_INVALID_BATCH")
        return self._operation("historical_summary" if historical else "summary", scopes)

    def historical_summary(self, start: str, end: str, brand: str, employee_ids: list[str]):
        result = self.summaries([self.scope(start, end, brand, employee_ids)], True)[0]
        if "error" in result:
            raise OpenPlatformError(result["error"]["status"], result["error"]["detail"])
        return result["rows"][0]

    def deep_dive(self, start: str, end: str, brand: str, employee_ids: list[str]):
        result = self._operation("deep_dive", [self.scope(start, end, brand, employee_ids)])[0]
        if "error" in result:
            raise OpenPlatformError(result["error"]["status"], result["error"]["detail"])
        return result["rows"][0]

    def recent_deals(self, start: str, end: str, brand: str, employee_ids: list[str], limit: int):
        result = self._operation("recent_deals", [self.scope(start, end, brand, employee_ids)], limit)[0]
        if "error" in result:
            raise OpenPlatformError(result["error"]["status"], result["error"]["detail"])
        return result["rows"][0]

    def employees(self, employee_ids: list[str]):
        scopes = [self.scope(beijing_now().date().isoformat(), beijing_now().date().isoformat(), "ALL", employee_ids)]
        def read():
            rows = SearchSource(self, scopes, self.budget_seconds).records("employees")
            if any(str(row["crm_employee_id"]) not in employee_ids for row in rows):
                raise OpenPlatformError(502, "OPEN_PLATFORM_QUERY_INVALID_RESPONSE")
            return {"employees": [{"crm_employee_id": str(row["crm_employee_id"]), "created_at": str(row.get("create_time") or "")[:10]} for row in rows]}
        return self._coalesce(json.dumps(["employees", sorted(set(employee_ids))]), read)
