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
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from contextvars import copy_context
from dataclasses import replace
from datetime import date, datetime, timedelta
from decimal import Decimal, InvalidOperation
from typing import Any

from direct_query import DirectQueries
from query_scheduler import QueryScheduler, query_priority, query_request_id
from query_observation import observe_source, record_source_wait, record_stage, source_timings, stage_timings
from open_platform import BEIJING, OBJECTS, OBJECT_PROPERTIES, OpenPlatformClient, OpenPlatformError, OpenPlatformSettings, beijing_now, search_payload
from statistics_query import StatisticsQueries, count_query
from monthly_pipeline import prefetch_summary
from scope_pipeline import prefetch_scope_dictionaries
from analytics_query import AnalyticsQueries, FACTS, FACT_PROFILES, MEMBER_PROGRESS_RATE_PROFILE, MEMBER_PROGRESS_RATE_FIELDS, MAX_ANALYTICS_CHANNEL_IDS, query as analytics_query, employee_query
from query_lifecycle import check_cancelled,remaining_budget
import dispatch_rate
import analytics_addons

_logger = logging.getLogger("uvicorn.error")
REQUIRED_FIELDS = {
    "customers": {"customer_id", "channel_id", "create_time", "customer_type", "update_time", "del_flag"},
    "dispatches": {"dispatch_id", "customer_id", "create_time", "org_id", "del_flag"},
    "deals": {"deal_id", "customer_id", "dispatch_id", "org_id", "amount", "transaction_type", "deal_status", "deal_date", "create_time", "del_flag"},
    "dispatch_items": {"item_id", "dispatch_id", "customer_id", "data_id", "data_name", "create_time", "update_time", "del_flag"},
    "deal_items": {"item_id", "deal_id", "customer_id", "data_id", "data_name", "amount", "deal_date", "deal_status", "transaction_type", "update_time", "del_flag"},
}


QUALITY_PROFILE = "customer_quality"
QUALITY_STARS = tuple(f"first_dispatch_quality_{star}_customers" for star in range(1, 5))
QUALITY_TOTAL = "first_dispatch_quality_total_customers"
QUALITY_FIELDS = (*QUALITY_STARS, QUALITY_TOTAL)

DEAL_FILING_PROFILE = "deal_filing_breakdown"
DEAL_FILING_MEASURES = {"same_month_filed_deal_amount", "other_month_filed_deal_amount"}

def live(row: dict[str, Any]) -> bool:
    return int(row.get("del_flag") or 0) != 1


def chunks(values: set[str] | list[str]):
    ordered = sorted(set(values))
    for index in range(0, len(ordered), 500):
        yield ordered[index:index + 500]


def id_filter(field: str, values: list[str]) -> dict[str, Any]:
    if any(not value.isdigit() for value in values):
        raise OpenPlatformError(400, "OPEN_PLATFORM_QUERY_INVALID_SCOPE")
    return {"field": field, "op": "in", "values": list(values)}


def uncovered_ranges(start: str, end: str, covered: list[tuple[str,str]]) -> list[tuple[str,str]]:
    gaps = [(date.fromisoformat(start),date.fromisoformat(end))]
    for first,last in covered:
        low,high = date.fromisoformat(first),date.fromisoformat(last)
        remaining = []
        for left,right in gaps:
            if high < left or low > right:
                remaining.append((left,right))
            else:
                if left < low:
                    remaining.append((left,low-timedelta(days=1)))
                if high < right:
                    remaining.append((high+timedelta(days=1),right))
        gaps = remaining
    return [(low.isoformat(),high.isoformat()) for low,high in gaps]


class SearchSource:
    """All dictionaries and relation maps die with this one HTTP operation."""

    def __init__(self, client: OpenPlatformClient, scopes: list[dict[str, Any]], budget_seconds: float = 40, page_limit: int = 200, history_only: bool = False, include_details: bool = True, request_state: dict | None = None):
        self.client = client
        self.started = time.monotonic()
        self.deadline = self.started + budget_seconds
        self.page_limit = page_limit
        self.history_only = history_only
        self.include_details = include_details
        self.dispatch_only = False
        self.include_quality = False
        self.pages = 0
        self.start = min(scope["date_from"] for scope in scopes)
        self.end = max(scope["date_to"] for scope in scopes)
        self.today = beijing_now().date().isoformat()
        self.employee_ids = {value for scope in scopes for value in scope["crm_employee_ids"]}
        self.scopes = scopes
        self.global_scope = any(not scope["crm_employee_ids"] for scope in scopes)
        self.data_as_of: str | None = None
        self.request_state = request_state if request_state is not None else {}
        self._dictionaries = self.request_state.setdefault('dictionaries',{})
        self._loaded: dict[str, Any] = {}
        self._known: dict[str, dict[str, dict[str, Any]]] = self.request_state.setdefault('known',{})
        self._events: dict[str, list[dict[str, Any]]] = {}
        self._embedded_parents: dict[str, set[str]] = {"dispatch_items": set(), "deal_items": set()}
        self._query_channels: set[str] | None = None
        self._pending_employee_ids: set[str] = set()
        self.statistics_counts: dict[tuple, Any] = {}
        self._cancelled: threading.Event | None = None
        self._page_reservation = None

    def check_budget(self) -> None:
        check_cancelled()
        if self._cancelled is not None and self._cancelled.is_set():
            raise OpenPlatformError(503, "OPEN_PLATFORM_QUERY_CANCELLED")
        if time.monotonic() >= self.deadline or self.pages >= self.page_limit:
            raise OpenPlatformError(503, "OPEN_PLATFORM_SEARCH_QUERY_BUDGET")

    def _read_page(self, path, payload):
        self.check_budget()
        if self._page_reservation is not None:
            self._page_reservation()
        if isinstance(self.client, (SearchQueries, OpenPlatformClient)):
            response = self.client.request("POST", path, payload, deadline=self.deadline)
        else:
            response = self.client.request("POST", path, payload)
        self.pages += 1
        return response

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
        if kind in {"dispatch_items", "deal_items"}:
            raise OpenPlatformError(503, "OPEN_PLATFORM_QUERY_RETIRED_ENDPOINT")
        key = json.dumps([kind, filters], sort_keys=True)
        if key in self._loaded:
            return self._loaded[key]
        after = "0"
        result: dict[str, dict[str, Any]] = {}
        while True:
            self.check_budget()
            conditions = [*(filters or []), {"field": "del_flag", "op": "in", "values": [0, 1]}]
            payload = search_payload(conditions, after)
            direct = kind in {"dispatches", "deals"}
            response = self._read_page(f"/api/open/crm/v1/{OBJECTS[kind][2]}/search", payload)
            rows = response.get("results")
            if not isinstance(rows, list) or any(not isinstance(row, dict) or not REQUIRED_FIELDS.get(kind, set()).issubset(row) for row in rows):
                raise OpenPlatformError(502, "OPEN_PLATFORM_QUERY_INVALID_RESPONSE")
            safe_rows = []
            for raw in rows:
                # Explicit whitelisting happens before any request-local map
                # retains data. v14 always returns all authorized fields.
                row = {field: raw[field] for field in OBJECT_PROPERTIES[kind] if field in raw and field != "data_type"} if OBJECT_PROPERTIES[kind] else {field: raw[field] for field in ("crm_employee_id", "create_time", "enable_flag", "del_flag") if field in raw}
                if kind == "employees":
                    for collection, identity in (("managed_channels", "channel_id"), ("departments", "dept_id")):
                        linked = raw.get(collection)
                        if not isinstance(linked, list) or any(not isinstance(item, dict) or not str(item.get(identity, "")).isdigit() for item in linked):
                            raise OpenPlatformError(502, "OPEN_PLATFORM_QUERY_INVALID_RESPONSE")
                        row[collection] = [{identity: str(item[identity])} for item in linked]
                if kind == "customers" and self.include_quality:
                    rating = raw.get("quality_rating")
                    if type(rating) is not int or rating not in (1, 2, 3, 4):
                        raise OpenPlatformError(502, "OPEN_PLATFORM_QUERY_QUALITY_UNAVAILABLE")
                    row["quality_rating"] = rating
                for condition in conditions:
                    field = condition["field"]
                    if field not in row:
                        continue  # Some documented filter-only fields aren't returned.
                    if condition["op"] == "in" and str(row[field]) not in {str(value) for value in condition["values"]}:
                        raise OpenPlatformError(502, "OPEN_PLATFORM_SEARCH_FILTER_NOT_APPLIED")
                    if condition["op"] in {"between", "gte", "lte"}:
                        try:
                            value = datetime.fromisoformat(str(row[field]).replace("Z", "+00:00"))
                            if value.tzinfo:
                                value = value.astimezone(BEIJING).replace(tzinfo=None)
                            low = datetime.fromisoformat(condition["value"])
                            high = datetime.fromisoformat(condition["high_value"]) if condition["op"] == "between" else low
                        except (TypeError, ValueError):
                            raise OpenPlatformError(502, "OPEN_PLATFORM_QUERY_INVALID_RESPONSE")
                        matches = low <= value <= high if condition["op"] == "between" else value >= low if condition["op"] == "gte" else value <= high
                        if not matches:
                            raise OpenPlatformError(502, "OPEN_PLATFORM_SEARCH_FILTER_NOT_APPLIED")
                if direct:
                    if "customer" not in raw:
                        raise OpenPlatformError(503, "OPEN_PLATFORM_SEARCH_CUSTOMER_PERMISSION_REQUIRED")
                    customer = raw.get("customer")
                    if customer is None:
                        raise OpenPlatformError(503, "OPEN_PLATFORM_SEARCH_RELATION_UNAVAILABLE")
                    if not isinstance(customer, dict) or not REQUIRED_FIELDS["customers"].issubset(customer) or str(customer["customer_id"]) != str(row["customer_id"]):
                        raise OpenPlatformError(502, "OPEN_PLATFORM_QUERY_INVALID_RESPONSE")
                    safe_customer = {field: customer[field] for field in OBJECT_PROPERTIES["customers"] if field in customer}
                    self._merge(self._known.setdefault("customers", {}), "customers", [safe_customer])
                    selected_channels = {str(value) for value in payload.get("channel_id", [])}
                    if selected_channels and str(safe_customer["channel_id"]) not in selected_channels:
                        raise OpenPlatformError(502, "OPEN_PLATFORM_SEARCH_FILTER_NOT_APPLIED")
                    if not self.include_details or (self.dispatch_only and kind == "deals"):
                        safe_rows.append(row)
                        continue
                    item_kind = "dispatch_items" if kind == "dispatches" else "deal_items"
                    if "items" not in raw:
                        permission = "DISPATCH" if kind == "dispatches" else "DEAL"
                        raise OpenPlatformError(503, f"OPEN_PLATFORM_SEARCH_{permission}_ITEMS_PERMISSION_REQUIRED")
                    items = raw["items"]
                    if not isinstance(items, list):
                        raise OpenPlatformError(502, "OPEN_PLATFORM_QUERY_INVALID_RESPONSE")
                    parent = "dispatch_id" if kind == "dispatches" else "deal_id"
                    safe_items = []
                    for item in items:
                        if not isinstance(item, dict):
                            raise OpenPlatformError(502, "OPEN_PLATFORM_QUERY_INVALID_RESPONSE")
                        safe_item = {field: item[field] for field in OBJECT_PROPERTIES[item_kind] if field in item and field != "data_type"}
                        safe_item.setdefault(parent, row[parent])
                        if not REQUIRED_FIELDS[item_kind].issubset(safe_item) or str(safe_item[parent]) != str(row[parent]) or str(safe_item["customer_id"]) != str(row["customer_id"]):
                            raise OpenPlatformError(502, "OPEN_PLATFORM_QUERY_INVALID_RESPONSE")
                        safe_items.append(safe_item)
                    self._merge(self._known.setdefault(item_kind, {}), item_kind, safe_items)
                    self._embedded_parents[item_kind].add(str(row[parent]))
                safe_rows.append(row)
            self._merge(result, kind, safe_rows)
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
        # v14 has no date-span ceiling; paging and the original total budget
        # still bound this read. Do not multiply empty scans every 30 days.
        filters = [{"field": field, "op": "between", "value": f"{start} 00:00:00", "high_value": f"{end} 23:59:59"}, *(extra or [])]
        return self.search(kind, filters)

    def _scoped_employees(self) -> list[dict[str, Any]]:
        def read(identities: set[str]) -> list[dict[str, Any]]:
            return [row for batch in chunks(identities)
                    for row in self.search("employees", [id_filter("crm_employee_id", batch)])]

        try:
            return read(self.employee_ids)
        except OpenPlatformError as error:
            scopes = list(dict.fromkeys(frozenset(scope["crm_employee_ids"]) for scope in self.scopes if scope["crm_employee_ids"]))
            if error.status != 403 or len(scopes) < 2:
                raise

        # The provider rejects a mixed employee filter as a whole. Split
        # only the rejected batch and keep each original team's scope intact.
        pending = deque()
        def split(group):
            middle = len(group) // 2
            pending.extend((group[:middle], group[middle:]))

        split(scopes)
        verified = dict(self._known.get("employees", {}))
        # An isolated permission problem must not start unbounded source calls.
        # Use a small number of targeted reads even for a very large roster.
        attempts_left = 16
        while pending and attempts_left:
            group = pending.popleft()
            identities = set().union(*group) - verified.keys()
            if not identities:
                continue
            attempts_left -= 1
            try:
                self._merge(verified, "employees", read(identities))
            except OpenPlatformError as error:
                if error.status != 403:
                    raise
                if len(group) > 1:
                    split(group)

        self._pending_employee_ids = {identity for group in pending for members in group for identity in members}
        visible = {identity for identity, row in verified.items() if live(row)}
        _logger.info(json.dumps({"event": "crm_gateway_employee_scope_isolation", "requestId": query_request_id.get(),
            "requestedEmployees":len(self.employee_ids), "unverifiedEmployees":len(self.employee_ids-visible),
            "affectedScopes":sum(not members <= visible for members in scopes)}, separators=(",",":")))
        return list(verified.values())

    def require_employees(self, requested: list[str], resolved: dict[str, Any]) -> None:
        missing = set(requested) - resolved.keys()
        if missing:
            detail = "OPEN_PLATFORM_QUERY_EMPLOYEE_SCOPE_UNVERIFIED" if missing & self._pending_employee_ids else "OPEN_PLATFORM_QUERY_EMPLOYEE_NOT_FOUND"
            raise OpenPlatformError(503, detail)

    def records(self, kind: str) -> list[dict[str, Any]]:
        cache_key = f"dictionary:{kind}"
        if cache_key in self._dictionaries:
            return self._dictionaries[cache_key]
        if kind == "employees":
            rows = self._scoped_employees()
        elif kind == "channels" and not self.global_scope:
            employees = self.records("employees")
            channels = {str(item["channel_id"]) for row in employees if live(row) for item in row.get("managed_channels", []) if isinstance(item, dict) and item.get("channel_id") is not None}
            rows = [row for batch in chunks(channels) for row in self.search(kind, [id_filter("channel_id", batch)])]
        elif kind in {"channel_types", "organization_types", "project_types"}:
            self.check_budget()
            response = self._read_page(f"/api/open/crm/v1/{OBJECTS[kind][2]}/tree", {})
            rows = []
            def flatten(nodes: Any, depth: int = 0):
                if depth > 32 or not isinstance(nodes, list):
                    raise OpenPlatformError(502, "OPEN_PLATFORM_QUERY_INVALID_RESPONSE")
                for row in nodes:
                    if not isinstance(row, dict):
                        raise OpenPlatformError(502, "OPEN_PLATFORM_QUERY_INVALID_RESPONSE")
                    rows.append({key: row[key] for key in OBJECT_PROPERTIES[kind] if key in row})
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
        self._dictionaries[cache_key] = [row for row in rows if live(row)]
        return self._dictionaries[cache_key]

    def period_rows(self, kind: str) -> list[dict[str,Any]]:
        """Reuse complete date windows only inside this one query operation."""
        rows = self.request_state.setdefault('period_rows',{}).setdefault(kind,{})
        covered = self.request_state.setdefault('covered',{}).setdefault(kind,[])
        for low,high in uncovered_ranges(self.start,self.end,covered):
            fetched = [row for batch in chunks(self.query_channels()) for row in self.period(kind,low,high,[id_filter('channel_id',batch)])]
            self._merge(rows,kind,fetched)
            covered.append((low,high))  # Only complete validated windows qualify.
        return list(rows.values())

    def _event_rows(self, kind: str) -> list[dict[str, Any]]:
        if kind not in self._events:
            channels = self.query_channels()
            if self.history_only:
                # Preserve the caller's original historical range. v14 has no
                # lte operator; neither omit the cutoff nor invent a new start.
                rows = [row for batch in chunks(channels) for row in self.period(kind, self.start, self.end, [id_filter("channel_id", batch)])]
            else:
                rows = self.period_rows(kind)
            self._events[kind] = [row for row in rows if live(row)]
        return self._events[kind]

    def query_channels(self) -> set[str]:
        if self._query_channels is None:
            from app import Metrics
            mapper = Metrics(self)
            self._query_channels = set()
            for scope in self.scopes:
                if any(identity not in mapper.employees for identity in scope["crm_employee_ids"]):
                    continue
                channels, warning = mapper.channel_scope(scope["brand"], scope["crm_employee_ids"])
                if not warning:
                    self._query_channels.update(channels)
        return self._query_channels

    def records_in_range_for_channels(self, kind: str, start: str, end: str, channel_ids: set[str]) -> list[dict[str, Any]]:
        from app import in_range
        rows = [row for row in self._event_rows(kind) if in_range(row.get("create_time"), start, end)]
        customers = self.customer_index_by_ids({str(row["customer_id"]) for row in rows})
        return [row for row in rows if str(customers.get(str(row["customer_id"]), {}).get("channel_id")) in channel_ids and live(customers[str(row["customer_id"])])]

    def rated_dispatch_candidates(self, channels: set[str]):
        self.include_quality = True
        customers = {}
        for batch in chunks(channels):
            rows = self.search("customers", [
                id_filter("channel_id", batch), {"field": "quality_rating", "op": "in", "values": [1, 2, 3, 4]},
            ])
            self._merge(customers, "customers", rows)
        return [row for row in customers.values() if live(row)]

    def customer_index_in_range(self, channel_ids: set[str], start: str, end: str) -> dict[str, dict[str, Any]]:
        from app import in_range
        # All member/day scopes use the union date range, sharing one request-
        # local scan rather than querying 12 members x four days separately.
        cache_key = "period_customers"
        if cache_key not in self._loaded:
            rows = self.period_rows('customers')
            self._loaded[cache_key] = rows
        return {str(row["customer_id"]): row for row in self._loaded[cache_key] if live(row) and str(row.get("channel_id")) in channel_ids and in_range(row.get("create_time"), start, end)}

    def records_by_ids(self, kind: str, record_ids: set[str]) -> dict[str, dict[str, Any]]:
        if not record_ids:
            return {}
        known = self._known.setdefault(kind, {})
        missing = record_ids - known.keys()
        for batch in chunks(missing):
            self.search(kind, [id_filter(OBJECTS[kind][0], batch)])
        missing = record_ids - known.keys()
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
        self.records_by_ids(parent_kind, parent_ids)
        if not parent_ids.issubset(self._embedded_parents[kind]):
            raise OpenPlatformError(503, "OPEN_PLATFORM_SEARCH_RELATION_UNAVAILABLE")
        return [row for row in self._known.get(kind, {}).values() if str(row[parent_field]) in parent_ids and live(row)]

    def deal_filing_breakdown(self, channels: set[str], start: str, end: str) -> dict[str, Any]:
        from app import Metrics
        deals = self.records_in_range_for_channels("deals", start, end, channels)
        totals = {field: Decimal(0) for field in DEAL_FILING_MEASURES}
        customers = self._known.get("customers", {})

        def local_month(value: Any) -> str:
            timestamp = datetime.fromisoformat(value)
            if timestamp.tzinfo:
                timestamp = timestamp.astimezone(BEIJING)
            return timestamp.date().isoformat()[:7]

        try:
            for deal in deals:
                if not Metrics._valid_deal(deal):
                    continue
                customer = customers[str(deal["customer_id"])]
                same_month = local_month(customer["create_time"]) == local_month(deal["create_time"])
                amount = Decimal(str(deal["amount"]))
                if not amount.is_finite() or amount < 0 or amount != amount.quantize(Decimal(".01")):
                    raise InvalidOperation()
                field = "same_month_filed_deal_amount" if same_month else "other_month_filed_deal_amount"
                totals[field] += amount
        except (KeyError, TypeError, ValueError, InvalidOperation) as error:
            raise OpenPlatformError(502, "OPEN_PLATFORM_QUERY_INVALID_RESPONSE") from error
        return {**{field: float(amount) for field, amount in totals.items()}, "metric_source": "OPEN_PLATFORM_QUERY"}

    def lead_summary(self, channels: set[str], start: str, end: str) -> dict[str, Any]:
        # Same customer predicate/window/dedup as metric_summary, but no
        # dispatch/deal dependency for a valid-leads-only consumer.
        customers = self.customer_index_in_range(channels, start, end)
        return {"valid_customers": sum(row.get("customer_type") is None or int(row["customer_type"]) != 6 for row in customers.values()),
                "metric_source": "OPEN_PLATFORM_QUERY"}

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
        return {"total_customers": len(customers), "valid_customers": sum(row.get("customer_type") is None or int(row["customer_type"]) != 6 for row in customers.values()), "dispatch_customers": len(dispatched), "new_customer_dispatch_customers": len(dispatched & customers.keys()), "dispatch_organizations": len({str(row["org_id"]) for row in dispatches if row.get("org_id") is not None}), "deal_customers": len(dealt), "deal_organizations": len({str(row["org_id"]) for row in deals if row.get("org_id") is not None}), "deal_orders": len(deals), "dispatch_deal_customers": len(dispatched & dealt), "deal_amount": amount, "metric_source": "OPEN_PLATFORM_QUERY", **({} if history_only or getattr(self, 'skip_dispatch_rate', False) else dispatch_rate.rate_facts(self, channels, start, end))}

    def historical_summary(self, channels: set[str], start: str, end: str) -> dict[str, Any]:
        count = self.statistics_counts.get((start, end, tuple(sorted(channels))))
        if count is not None:
            if isinstance(count, dict):
                error = count["error"]
                raise OpenPlatformError(error["status"], error["detail"])
            return self._historical_with_count(channels, start, end, count)
        return self.metric_summary(channels, start, end, history_only=True)

    def _historical_with_count(self, channels, start, end, dispatched_count):
        from app import Metrics
        # The new GMV basis is incompatible. Keep current-customer-channel
        # attribution and the original validity rule for every deal.
        deals = [row for row in self.records_in_range_for_channels("deals", start, end, channels) if Metrics._valid_deal(row)]
        dealt = {str(row["customer_id"]) for row in deals}
        dispatched_dealt = set()
        if dispatched_count and dealt:
            for customers in chunks(dealt):
                for channel_batch in chunks(channels):
                    rows = self.period("dispatches", start, end, [id_filter("channel_id", channel_batch), id_filter("customer_id", customers)])
                    dispatched_dealt.update(str(row["customer_id"]) for row in rows if live(row))
        if len(dispatched_dealt) > dispatched_count:
            raise OpenPlatformError(502, "OPEN_PLATFORM_QUERY_STATS_CONFLICT")
        try:
            amounts = [Decimal(str(row["amount"])) for row in deals]
            if any(not value.is_finite() or value < 0 for value in amounts):
                raise InvalidOperation()
            amount = float(sum(amounts, Decimal(0)).quantize(Decimal(".01")))
        except (KeyError, InvalidOperation, ValueError):
            raise OpenPlatformError(502, "OPEN_PLATFORM_QUERY_INVALID_RESPONSE")
        # Historical APIs consume these facts, not dispatch organization counts.
        # Omit uncomputed metrics rather than making up zero values.
        return {"dispatch_customers": dispatched_count, "deal_customers": len(dealt),
                "deal_orders": len(deals), "deal_amount": amount,
                "deal_organizations": len({str(row["org_id"]) for row in deals if row.get("org_id") is not None}),
                "dispatch_deal_customers": len(dispatched_dealt),
                "metric_source": "OPEN_PLATFORM_QUERY", "dispatch_count_source": "OPEN_PLATFORM_STATISTICS"}

    def recent_deal_ledger_rows(self, channels: set[str], start: str, end: str, limit: int) -> list[dict[str, Any]]:
        from app import Metrics
        rows = [row for row in self.records_in_range_for_channels("deals", start, end, channels) if Metrics._valid_deal(row)]
        return sorted(rows, key=lambda row: (str(row["create_time"]), int(row["deal_id"])), reverse=True)[:limit]


class SearchQueries(DirectQueries):
    def __init__(self, client: OpenPlatformClient, budget_seconds: float = 40, *, analytics_enabled: bool = False):
        self.client = client
        self.budget_seconds = budget_seconds
        self.max_wait_seconds = budget_seconds + 6
        self._flight_lock = threading.Lock()
        self._flights: dict[str, dict[str, Any]] = {}
        self.scheduler = QueryScheduler()
        self.statistics = StatisticsQueries(self.request, QueryScheduler(capacity=2), self._coalesce)
        self.analytics = AnalyticsQueries(self.statistics)
        self.analytics_enabled = analytics_enabled

    @classmethod
    def configured(cls):
        # Verified contract: 50 starts/10 seconds per path and 300/minute per
        # app. Known paths keep >=0.3s spacing; one shared rolling app budget
        # stays <=200/minute (slower configured intervals reduce it further).
        # Cross-path starts may overlap, never multiply the app quota by users.
        interval = max(.3, float(os.environ.get("OPEN_PLATFORM_DIRECT_SEARCH_INTERVAL_SECONDS", ".3")))
        settings = replace(OpenPlatformSettings.from_env(), retry_max_attempts=0, request_interval_seconds=interval, request_timeout_seconds=5, request_deadline_seconds=6, per_path_pacing=True)
        return cls(OpenPlatformClient(settings), analytics_enabled=True)

    def request(self, method: str, path: str, payload: dict[str, Any], deadline: float | None = None):
        check_cancelled()
        # Share identical dictionary/event pages only while they are pending.
        # Distinct consumers still apply their own authorized scope afterwards.
        owned = False
        started = time.monotonic()
        def read():
            nonlocal owned
            owned = True
            if deadline is not None and isinstance(self.client, OpenPlatformClient):
                return self.client.request(method,path,payload,deadline=deadline)
            return self.client.request(method,path,payload)
        try:
            return self._coalesce(json.dumps(["search_page", method, path, payload], sort_keys=True), read,
                                  wait_timeout=max(0, deadline - time.monotonic()) if deadline is not None else None)
        finally:
            if not owned:
                record_source_wait(path,(time.monotonic()-started)*1000)

    def _calculate(self, operation: str, scopes: list[dict[str, Any]], limit: int, budget_seconds: float | None = None):
        if operation in {'dispatch_goal', MEMBER_PROGRESS_RATE_PROFILE, QUALITY_PROFILE}:
            requested = set(MEMBER_PROGRESS_RATE_FIELDS) if operation == MEMBER_PROGRESS_RATE_PROFILE else {'first_dispatched_customers'}
            deadline=time.monotonic()+(self.budget_seconds if budget_seconds is None else budget_seconds)
            if self.analytics_enabled:
                self.analytics.available(deadline)
                if requested <= self.analytics.supported_metrics:
                    return self._analytics_calculate(operation,scopes,deadline)
            # Missing optional capability is unknown, never a repeat-dispatch
            # substitute or a new full-history scan.
            return [{'error':{'status':503,'detail':'OPEN_PLATFORM_QUERY_FIRST_DISPATCH_UNAVAILABLE'}} for _ in scopes]
        if self.analytics_enabled and operation in set(FACT_PROFILES)|{"summary", "lead_summary", "historical_summary", "dispatch_distribution"}:
            deadline = time.monotonic() + (self.budget_seconds if budget_seconds is None else budget_seconds)
            if self.analytics.available(deadline):
                return self._analytics_calculate(operation, scopes, deadline)
            _logger.info(json.dumps({"event": "crm_gateway_analytics_compatibility", "requestId": query_request_id.get(),
                "reason": "v23_capability_or_permission_missing", "operation": operation}))
            budget_seconds = max(0, deadline - time.monotonic())
        if operation in {'dispatch_city', 'dispatch_city_coverage'}:
            deadline = time.monotonic() + (self.budget_seconds if budget_seconds is None else budget_seconds)
            if self.analytics_enabled:
                self.analytics.available(deadline)
                if ('dispatch_city' in self.analytics.supported_dimensions
                        and 'dispatched_customers' in self.analytics.supported_metrics):
                    return self._analytics_dispatch_cities(scopes, deadline, include_total=operation=='dispatch_city')
            return [{'error': {'status': 503, 'detail': 'OPEN_PLATFORM_QUERY_DISPATCH_CITY_UNAVAILABLE'}} for _ in scopes]
        if operation in {'sales_analysis','dispatch_project_counts','dispatch_cycle','dispatch_cycle_projects'} and self.analytics_enabled:
            deadline=time.monotonic()+(self.budget_seconds if budget_seconds is None else budget_seconds)
            available=self.analytics.available(deadline)
            cycle_only = operation in {'dispatch_cycle','dispatch_cycle_projects'}
            fields = analytics_addons.CYCLE if cycle_only else ['dispatched_customers']
            supported=('dispatch_project' in self.analytics.supported_dimensions and set(fields)<=self.analytics.supported_metrics) if operation!='sales_analysis' else available and set(analytics_addons.DISPATCH+analytics_addons.DEAL)<=self.analytics.supported_metrics
            if supported:
                if operation=='sales_analysis':
                    return self._analytics_sales(scopes,deadline)
                return self._analytics_project_counts(scopes,deadline,cycle_only=cycle_only,
                                                      include_cycle_projects=operation=='dispatch_cycle_projects')
            budget_seconds=max(0,deadline-time.monotonic())
        if operation in {'dispatch_project_counts','dispatch_cycle','dispatch_cycle_projects'}:
            # The small project ranking must not trigger legacy detail scans.
            return [{'error':{'status':503,'detail':'OPEN_PLATFORM_QUERY_PROJECT_COUNTS_UNAVAILABLE'}} for _ in scopes]
        if operation == "dispatch_distribution":
            # Explicit old-provider compatibility; do not fake outcome metrics.
            return self._distribution_compat(scopes, budget_seconds)
        if operation in FACT_PROFILES:
            # Older providers keep their verified computation. Projection is
            # explicit and never changes the full-summary contract.
            selected = {FACTS[field] for field in FACT_PROFILES[operation]}
            results = self._calculate("historical_summary" if operation == "historical_value" else "summary_core_compat" if operation in {"member_progress_core", "summary_core", "sales_core", "performance"} else "summary", scopes, limit, budget_seconds)
            return [{"rows": [{key: value for key, value in item["rows"][0].items() if key in selected | {"metric_source", "data_as_of", "warning", "first_dispatch_customers", "dispatch_rate_warning", "dispatch_rate_basis"}}]} if "rows" in item else item for item in results]
        from app import Metrics
        started = time.monotonic()
        deadline = started + (self.budget_seconds if budget_seconds is None else budget_seconds)
        groups = {}
        for index,scope in enumerate(scopes):
            # Equal-length daily/member batches keep their existing union scan.
            # For mixed week/month/today ranges, complete smaller ranges first.
            span = (date.fromisoformat(scope["date_to"])-date.fromisoformat(scope["date_from"])).days if operation in {"summary", "summary_core_compat", "lead_summary"} else 0
            groups.setdefault(span,[]).append((index,scope))
        results = [None] * len(scopes)
        request_state = {}
        pages = 0
        for _,group in sorted(groups.items()):
            source = SearchSource(self,scopes,max(0,deadline-time.monotonic()),max(0,200-pages),history_only=operation == "historical_summary",include_details=operation in {"deep_dive","sales_analysis","recent_deals","distribution_only"},request_state=request_state)
            source.skip_dispatch_rate = operation == "summary_core_compat"
            source.dispatch_only = operation in {"dispatch_projects", "distribution_only"}
            if source.dispatch_only:
                source.include_details = True
            if operation in {"summary", "summary_core_compat", "lead_summary"}:
                source.start = min(scope["date_from"] for _,scope in group)
                source.end = max(scope["date_to"] for _,scope in group)
            try:
                source.check_budget()
                metrics = Metrics(source)
            except OpenPlatformError as error:
                for index,_ in group:
                    results[index] = {"error":{"status":error.status,"detail":error.detail}}
                pages += source.pages
                continue
            if operation == "historical_summary":
                self._prepare_historical_counts(source, metrics, group)
            prefetch_attempted, prefetch_error = False, None
            broad_summary = (operation == "summary" and all(not scope["crm_employee_ids"] for _, scope in group)
                             and (date.fromisoformat(source.end) - date.fromisoformat(source.start)).days >= 7)
            for index,scope in group:
                try:
                    source.check_budget()
                    if prefetch_error is not None:
                        raise prefetch_error
                    args = (scope["date_from"],scope["date_to"],scope["brand"],scope["crm_employee_ids"])
                    if scope["crm_employee_ids"]:
                        source.require_employees(scope["crm_employee_ids"], metrics.employees)
                    channels,warning = metrics.channel_scope(scope["brand"],scope["crm_employee_ids"])
                    if warning or not channels:
                        raise OpenPlatformError(503,"OPEN_PLATFORM_QUERY_EMPLOYEE_UNLINKED" if scope["crm_employee_ids"] else "OPEN_PLATFORM_QUERY_OUTSIDE_SCOPE")
                    if broad_summary and not prefetch_attempted:
                        prefetch_attempted = True
                        try:
                            self._prefetch_monthly(source)
                        except OpenPlatformError as error:
                            prefetch_error = error
                            raise
                    if operation == "lead_summary":
                        value = source.lead_summary(channels, scope["date_from"], scope["date_to"])
                    elif operation == "deep_dive":
                        value = metrics.deep_dive(*args)
                    elif operation == "sales_analysis":
                        value = metrics.deep_dive(*args, include_organizations=False)
                    elif operation == "dispatch_projects":
                        value = metrics.deep_dive(*args, dispatch_only=True)
                    elif operation == "distribution_only":
                        value = metrics.dispatch_distribution(*args)
                    elif operation == "recent_deals":
                        value = {"deals":metrics.recent_deals(scope["date_from"][:7],scope["brand"],scope["crm_employee_ids"],limit)}
                    elif operation == DEAL_FILING_PROFILE:
                        value = source.deal_filing_breakdown(channels, scope["date_from"], scope["date_to"])
                    elif operation == "historical_summary":
                        value = metrics.historical_summary(*args)
                    else:
                        value = metrics.summary(*args)
                    results[index] = {"rows":[value]}
                except OpenPlatformError as error:
                    results[index] = {"error":{"status":error.status,"detail":error.detail}}
            pages += source.pages
        _logger.info(json.dumps({"event":"crm_gateway_search_query_timing","requestId":query_request_id.get(),"operation":operation,"queries":len(scopes),"pages":pages,"durationMs":round((time.monotonic()-started)*1000,1),"sourceTimings":source_timings(),"successfulItems":sum("rows" in result for result in results),"errorCodes":sorted({result["error"]["detail"] for result in results if "error" in result})},separators=(",",":")))
        return results

    def _analytics_calculate(self, operation, scopes, deadline):
        from app import Metrics
        started = time.monotonic()
        source = SearchSource(self, scopes, max(0, deadline-time.monotonic()), include_details=False)
        metrics = Metrics(source)
        results = [None] * len(scopes)
        plans, keys, owners = [], {}, []
        native_groups = addon_groups = 0
        selected = ["valid_customers"] if operation == "lead_summary" else list(FACTS)
        if operation == "customer_count":
            selected = ["total_customers"]
        if operation == "member_progress":
            selected = ["total_customers", "valid_customers", "dispatched_customers", "deal_gmv_current_channel", "deal_orders", "dispatched_deal_customers"]
        if operation == "historical_value":
            selected = ["dispatched_customers", "deal_gmv_current_channel"]
        if operation == "historical_summary":
            selected = ["dispatched_customers", "deal_gmv_current_channel", "current_channel_deal_customers", "deal_orders", "dispatched_deal_customers"]
        if operation in FACT_PROFILES:
            selected = FACT_PROFILES[operation]
        if operation == "dispatch_distribution":
            selected = ["dispatched_customers", "filed_dispatched_customers"]
        if operation in {'dispatch_goal', QUALITY_PROFILE}:
            selected = ['first_dispatched_customers']
        elif operation == MEMBER_PROGRESS_RATE_PROFILE:
            selected = list(MEMBER_PROGRESS_RATE_FIELDS)
        addon_fields = (list(analytics_addons.S01) if operation in {'summary','comparison'} else ['first_dispatched_customers'])+['total_customers']
        if operation=='comparison':
            addon_fields=[field for field in addon_fields if field in self.analytics.supported_metrics]
        addon_available = operation in {'summary','comparison','member_progress','ranking','trend','management'} and len(addon_fields)>1 and set(addon_fields)<=self.analytics.supported_metrics
        # Combine only when the catalog also permits employee filtering for
        # EVERY selected metric. Otherwise retain the verified two-stage path.
        # The analytics contract allows at most ten metrics in one query. The
        # catalog declaring each metric does not relax that limit; the full
        # summary retains separate core/add-on reads instead of a source 400.
        inline_addons = addon_available and len(set(selected+addon_fields))<=10 and (not any(scope['crm_employee_ids'] for scope in scopes)
            or set(selected+addon_fields)<=self.analytics.employee_group_metrics)
        if inline_addons:
            selected=list(dict.fromkeys(selected+addon_fields))
        use_addon_reader=operation in {'dispatch_goal', MEMBER_PROGRESS_RATE_PROFILE, QUALITY_PROFILE} or inline_addons
        try:
            self._prefetch_analytics_scope(source, metrics, scopes)
            for index, scope in enumerate(scopes):
                try:
                    source.check_budget()
                    if scope["crm_employee_ids"]:
                        source.require_employees(scope["crm_employee_ids"], metrics.employees)
                    channels, warning = metrics.channel_scope(scope["brand"], scope["crm_employee_ids"])
                    if warning or not channels:
                        raise OpenPlatformError(503, "OPEN_PLATFORM_QUERY_EMPLOYEE_UNLINKED" if scope["crm_employee_ids"] else "OPEN_PLATFORM_QUERY_OUTSIDE_SCOPE")
                    filters = self._analytics_channel_filter(metrics, channels)
                    request = (analytics_addons.request(scope['date_from'],scope['date_to'],filters,selected,
                               scope['crm_employee_ids'] if self.analytics.employee_filters else ())
                               if use_addon_reader else analytics_query(scope["date_from"], scope["date_to"], filters, selected))
                    key = json.dumps(request, sort_keys=True)
                    if key not in keys:
                        keys[key] = len(plans)
                        plans.append((request, len(channels)))
                    owners.append((index, keys[key], channels, filters))
                except OpenPlatformError as error:
                    results[index] = {"error": {"status": error.status, "detail": error.detail}}
            record_stage('scopePlanningMs', (time.monotonic()-started)*1000)
            query_operation = 'dispatch_goal' if operation == QUALITY_PROFILE else operation
            queried, native_groups = self._analytics_scope_facts(query_operation, scopes, owners, plans, metrics, deadline,
                addon=use_addon_reader)
            if operation == QUALITY_PROFILE:
                all_brand_channels = {plan: channels for index, plan, channels, _ in owners
                                      if scopes[index]["brand"] == "ALL" and not scopes[index]["crm_employee_ids"]}
                if len(scopes) == 1 and 0 in all_brand_channels and "error" in queried[0]:
                    with self.scheduler.try_admit(query_priority.get()) as borrowed:
                        if borrowed:
                            return self._quality_with_prefetch(scopes, owners, plans, queried, all_brand_channels,
                                                               metrics, source, results, deadline)
                self._recover_quality_totals(plans, queried, all_brand_channels, metrics, deadline)
                return self._quality_distributions(scopes, owners, queried, source, results)
            if operation=='comparison' and inline_addons:
                queried=self._recover_comparison_core(scopes,owners,queried,metrics,deadline)
            addon_values={}
            if addon_available and not inline_addons:
                extra_plans=[];extra_keys={};extra_owners=[]
                for index,planned,channels,filters in owners:
                    if 'error' in queried[planned]:continue
                    scope=scopes[index]
                    body=analytics_addons.request(scope['date_from'],scope['date_to'],filters,addon_fields,
                        scope['crm_employee_ids'] if self.analytics.employee_filters else ())
                    key=json.dumps(body,sort_keys=True)
                    if key not in extra_keys:
                        extra_keys[key]=len(extra_plans);extra_plans.append((body,len(channels)))
                    extra_owners.append((index,extra_keys[key],channels,filters))
                extra_values,addon_groups=self._analytics_scope_facts(operation,scopes,extra_owners,extra_plans,metrics,deadline,addon=True)
                for index,planned,_,_ in extra_owners:
                    value=extra_values[planned]
                    addon_values[index]=value if 'error' not in value else {'first_dispatch_customers':None,'funnel_warning':'附加指标暂不可用：'+value['error']['detail']}
            rate_scopes = [scopes[index] for index, planned, _, _ in owners if "error" not in queried[planned]
                           and (operation != "trend" or scopes[index]["date_to"] == max(item["date_to"] for item in scopes))]
            # Share one request-local read across successful member scopes;
            # neither retry failed facts nor scan six unused trend months.
            rate_source = SearchSource(self, rate_scopes, max(0, deadline-time.monotonic()), include_details=False, request_state=source.request_state) if rate_scopes and not addon_available and operation in {"summary", "comparison", "member_progress", "ranking", "trend", "management"} else None
            for index, planned, channels, filters in owners:
                value = queried[planned]
                if "error" in value:
                    results[index] = value
                    continue
                if operation in {'dispatch_goal', MEMBER_PROGRESS_RATE_PROFILE} and value.get('first_dispatch_customers') is None:
                    results[index]={'error':{'status':503,'detail':'OPEN_PLATFORM_QUERY_FIRST_DISPATCH_UNAVAILABLE'}}
                    continue
                if operation == "dispatch_distribution":
                    try:
                        scope = scopes[index]
                        requested = analytics_query(scope["date_from"], scope["date_to"], filters, ["dispatched_customers"], projects=True)
                        rows = self.analytics.distribution(requested, len(channels), deadline)
                        if sum(row["dispatch_customers"] for row in rows) != value["dispatch_customers"]:
                            raise OpenPlatformError(502, "OPEN_PLATFORM_QUERY_STATS_CONFLICT")
                        total = value["dispatch_customers"]
                        value = {**value, "dispatch_projects": [{**row, "share": round(row["dispatch_customers"] / total * 100, 2) if total else 0} for row in rows]}
                    except OpenPlatformError as error:
                        results[index] = {"error": {"status": error.status, "detail": error.detail}}
                        continue
                if operation in {"summary", "comparison", "member_progress", "ranking", "trend", "management"}:
                    scope = scopes[index]
                    if rate_source is not None and (operation != "trend" or scope["date_to"] == max(item["date_to"] for item in scopes)):
                        value = {**value, **dispatch_rate.rate_facts(rate_source, channels, scope["date_from"], scope["date_to"])}
                results[index] = {"rows": [{**value,**addon_values.get(index,{})}]}
        except OpenPlatformError as error:
            for index in range(len(results)):
                if results[index] is None:
                    results[index] = {"error": {"status": error.status, "detail": error.detail}}
        _logger.info(json.dumps({"event": "crm_gateway_analytics_timing", "requestId": query_request_id.get(),
            "operation": operation, "queries": len(scopes), "uniqueQueries": len(plans), "nativeEmployeeGroups": native_groups,
            "inlineAddonMetrics": addon_fields if inline_addons else [],
            "nativeAddonEmployeeGroups": addon_groups,
            "directoryPages": source.pages, "durationMs": round((time.monotonic()-started)*1000, 1),
            "sourceTimings": source_timings(), "stageTimings": stage_timings(), "successfulItems": sum("rows" in result for result in results),
            "errorCodes": sorted({result["error"]["detail"] for result in results if "error" in result})}, separators=(",", ":")))
        return results

    def _quality_with_prefetch(self, scopes, owners, plans, totals, channels, metrics, source, results, deadline):
        # The caller has already verified the one exact authorization scope.
        # Borrow only an idle lane and discard the rated data if any partition
        # fails. The reader keeps its own page state and the original deadline.
        cancelled = threading.Event()
        with ThreadPoolExecutor(max_workers=1, thread_name_prefix="crm-quality") as pool:
            candidate_read = None

            def prefetch():
                nonlocal candidate_read
                if candidate_read is not None:
                    return
                remaining = max(0, source.page_limit - source.pages)
                reader = SearchSource(self, scopes, max(0, deadline-time.monotonic()), remaining,
                                      include_details=False)
                reader.deadline, reader._cancelled = deadline, cancelled
                candidate_read = pool.submit(copy_context().run, self._rated_quality, reader, channels[0])

            try:
                self._recover_quality_totals(plans, totals, channels, metrics, deadline, on_positive=prefetch)
                total = totals[0].get("first_dispatch_customers")
                if candidate_read is not None and type(total) is int and total > 0:
                    candidates = candidate_read.result()
                else:
                    cancelled.set()
                    candidates = None
                return self._quality_distributions(scopes, owners, totals, source, results, candidates)
            finally:
                cancelled.set()

    def _recover_quality_totals(self, plans, totals, all_brand_channels, metrics, deadline, *, on_positive=None):
        recoverable = {"OPEN_PLATFORM_DATA_UNAVAILABLE", "OPEN_PLATFORM_QUERY_STATS_SOURCE_UNAVAILABLE",
                       "OPEN_PLATFORM_QUERY_TIMEOUT"}
        for index, (body, channel_count) in enumerate(plans):
            if totals[index].get("error", {}).get("detail") not in recoverable or time.monotonic() >= deadline:
                continue
            start = datetime.fromisoformat(body["period"]["start"]).date()
            end = datetime.fromisoformat(body["period"]["end"]).date()
            parts = [(body["filters"], channel_count)]
            if index in all_brand_channels:
                channels = all_brand_channels[index]
                first_brand, _ = metrics.channel_scope("ZHENYAN", [])
                first = channels & first_brand
                second = channels - first
                if first and second:
                    # CRM assigns one current channel per customer. Disjoint
                    # channel sets partition the original scope, even when
                    # both workbench brand labels match a channel.
                    parts = [(self._analytics_channel_filter(metrics, part), len(part))
                             for part in (first, second)]
            if (end - start).days <= 7 and len(parts) == 1:
                continue
            count = self._read_quality_total_windows(body["metrics"], parts, start, end, deadline, on_positive=on_positive)
            if count is not None:
                totals[index] = {"first_dispatch_customers": count}

    def _read_quality_total_windows(self, fields, parts, start, end, deadline, *, on_positive=None):
        plans = []
        # Lifetime-first customers can occur in exactly one time window and
        # one current channel. Require every non-overlapping part to succeed.
        for filters, channel_count in parts:
            low = start
            while low < end:
                high = min(low + timedelta(days=7), end)
                window = analytics_addons.request(low.isoformat(), (high - timedelta(days=1)).isoformat(), filters, fields)
                plans.append((window, channel_count))
                low = high
        total = 0
        for offset in range(0, len(plans), 4):
            if time.monotonic() >= deadline:
                return None
            chunk = plans[offset:offset + 4]
            values = analytics_addons.summary(self.analytics, chunk, deadline, explicit_batch_scope=True)
            if len(values) != len(chunk):
                return None
            for plan, part in zip(chunk, values):
                count = part.get("first_dispatch_customers")
                if type(count) is not int or count < 0:
                    detail = part.get("error", {}).get("detail")
                    if len(chunk) == 1 or detail not in {
                        "OPEN_PLATFORM_DATA_UNAVAILABLE", "OPEN_PLATFORM_QUERY_STATS_SOURCE_UNAVAILABLE",
                        "OPEN_PLATFORM_QUERY_STATS_INVALID_RESPONSE", "OPEN_PLATFORM_QUERY_STATS_SCOPE_CHANGED",
                        "OPEN_PLATFORM_QUERY_TIMEOUT",
                    } or time.monotonic() >= deadline:
                        return None
                    single = analytics_addons.summary(self.analytics, [plan], deadline)[0]
                    count = single.get("first_dispatch_customers")
                    if type(count) is not int or count < 0:
                        return None
                total += count
            if on_positive is not None and total > 0 and offset + len(chunk) < len(plans):
                on_positive()
        return total

    @staticmethod
    def _rated_quality(source, channels):
        rated_by_channel = {}
        try:
            for customer in source.rated_dispatch_candidates(channels):
                day = customer.get("first_dispatch_time")
                first_id = customer.get("first_dispatch_id")
                if "first_dispatch_time" not in customer or "first_dispatch_id" not in customer:
                    raise OpenPlatformError(502, "OPEN_PLATFORM_DISPATCH_FIRST_FIELDS_REQUIRED")
                if day is None and first_id is None:
                    continue
                if day is None or not str(first_id).isdigit() or int(first_id) <= 0:
                    raise OpenPlatformError(502, "OPEN_PLATFORM_DISPATCH_FIRST_RELATION_INVALID")
                dispatch_day = dispatch_rate.timestamp(day).date().isoformat()
                rated_by_channel.setdefault(str(customer["channel_id"]), []).append((dispatch_day, customer["quality_rating"]))
        except OpenPlatformError as error:
            return {}, {"error": {"status": error.status, "detail": error.detail}}
        return rated_by_channel, None

    def _quality_distributions(self, scopes, owners, totals, source, results, candidates=None):
        # The provider validates lifetime-first data across the whole scope.
        # Only fetch customers rated 1–4, once for the union of this batch.
        channels = set().union(*(channels for _, plan, channels, _ in owners
                                 if type(total := totals[plan].get("first_dispatch_customers")) is int and total > 0))
        rated_by_channel, candidate_error = candidates if candidates is not None else (
            self._rated_quality(source, channels) if channels else ({}, None))
        for index, plan, channels, _ in owners:
            value = totals[plan]
            total = value.get("first_dispatch_customers")
            if "error" in value:
                results[index] = value
            elif type(total) is not int or total < 0:
                results[index] = {"error": {"status": 503, "detail": "OPEN_PLATFORM_QUERY_FIRST_DISPATCH_UNAVAILABLE"}}
            elif total and candidate_error:
                results[index] = candidate_error
            else:
                counts = dict.fromkeys(QUALITY_STARS, 0)
                if total:
                    start, end = scopes[index]["date_from"], scopes[index]["date_to"]
                    for channel in channels:
                        for day, rating in rated_by_channel.get(channel, []):
                            if start <= day <= end:
                                counts[QUALITY_STARS[rating - 1]] += 1
                if sum(counts.values()) > total:
                    results[index] = {"error": {"status": 502, "detail": "OPEN_PLATFORM_QUERY_STATS_CONFLICT"}}
                else:
                    results[index] = {"rows": [{**counts, QUALITY_TOTAL: total, "metric_source": "WORKBENCH_DERIVED"}]}
        return results

    def _recover_comparison_core(self, scopes, owners, queried, metrics, deadline):
        # The compact request can hit an upstream optional-metric failure.
        # Recover the six core facts for those scopes only; never requery a
        # forbidden scope or an already successful item.
        recoverable = {"OPEN_PLATFORM_DATA_UNAVAILABLE", "OPEN_PLATFORM_QUERY_TIMEOUT",
                       "OPEN_PLATFORM_QUERY_STATS_SOURCE_UNAVAILABLE", "OPEN_PLATFORM_QUERY_STATS_INVALID_RESPONSE",
                       "OPEN_PLATFORM_QUERY_STATS_ATTRIBUTION_INCOMPLETE"}
        plans, keys, retry_owners = [], {}, []
        for index, original, channels, filters in owners:
            if queried[original].get("error", {}).get("detail") not in recoverable:
                continue
            scope=scopes[index]
            body=analytics_query(scope["date_from"], scope["date_to"], filters, FACT_PROFILES["comparison"])
            key=json.dumps(body, sort_keys=True)
            if key not in keys:
                keys[key]=len(plans)
                plans.append((body,len(channels)))
            retry_owners.append((index,keys[key],channels,filters))
        if not plans or time.monotonic() >= deadline:
            return queried
        recovered,_=self._analytics_scope_facts("comparison",scopes,retry_owners,plans,metrics,deadline)
        by_scope={index: recovered[plan] for index,plan,_,_ in retry_owners}
        for index,original,_,_ in owners:
            value=by_scope.get(index)
            if value and "error" not in value:
                detail=queried[original].get("error",{}).get("detail")
                if detail:
                    queried[original]={**value,"funnel_warning":"附加指标暂不可用："+detail}
        return queried

    def _analytics_project_counts(self, scopes, deadline, *, cycle_only=False, include_cycle_projects=False):
        from app import Metrics
        source=SearchSource(self,scopes,max(0,deadline-time.monotonic()),include_details=False)
        metrics=Metrics(source)
        results=[None]*len(scopes)
        plans, positions = [], []
        try:
            self._prefetch_analytics_scope(source,metrics,scopes)
        except OpenPlatformError as error:
            return [{'error':{'status':error.status,'detail':error.detail}} for _ in scopes]
        for index,scope in enumerate(scopes):
            try:
                filters, count, people = self._dispatch_distribution_scope(source, metrics, scope)
                fields=analytics_addons.CYCLE if cycle_only else ['dispatched_customers']
                body=analytics_addons.request(scope['date_from'],scope['date_to'],filters,fields,people,'dispatch_project')
                plans.append((body,count))
                positions.append(index)
            except OpenPlatformError as error:
                results[index]={'error':{'status':error.status,'detail':error.detail}}
        loaded=analytics_addons.dispatch_counts_batch(self.analytics,plans,deadline,cycle_only=cycle_only,
                                                      include_cycle_projects=include_cycle_projects)
        for index,result in zip(positions,loaded):
            results[index]=result
        return results

    def _dispatch_distribution_scope(self, source, metrics, scope):
        employees = scope['crm_employee_ids']
        if employees:
            source.require_employees(employees, metrics.employees)
        channels, warning = metrics.channel_scope(scope['brand'], employees)
        if warning or not channels:
            raise OpenPlatformError(503, 'OPEN_PLATFORM_QUERY_EMPLOYEE_UNLINKED')
        return self._analytics_channel_filter(metrics, channels), len(channels), employees if self.analytics.employee_filters else ()

    def _analytics_dispatch_cities(self, scopes, deadline, *, include_total):
        from app import Metrics
        source = SearchSource(self, scopes, max(0, deadline-time.monotonic()), include_details=False)
        metrics = Metrics(source)
        try:
            self._prefetch_analytics_scope(source, metrics, scopes)
        except OpenPlatformError as error:
            return [{'error': {'status': error.status, 'detail': error.detail}} for _ in scopes]
        results = [None] * len(scopes)
        plans, positions = [], []
        for index, scope in enumerate(scopes):
            try:
                filters, count, people = self._dispatch_distribution_scope(source, metrics, scope)
                total = analytics_addons.request(scope['date_from'], scope['date_to'], filters, ['dispatched_customers'], people)
                plans.append((total, count))
                positions.append(index)
            except OpenPlatformError as error:
                results[index] = {'error': {'status': error.status, 'detail': error.detail}}
        for index, result in zip(positions, analytics_addons.dispatch_city_batches(self.analytics, plans, deadline, include_total=include_total)):
            results[index] = result
        return results

    def _analytics_sales(self, scopes, deadline):
        from app import Metrics
        source=SearchSource(self,scopes,max(0,deadline-time.monotonic()),include_details=False)
        metrics=Metrics(source);results=[]
        for scope in scopes:
            try:
                if scope['crm_employee_ids']:
                    source.require_employees(scope['crm_employee_ids'], metrics.employees)
                channels,warning=metrics.channel_scope(scope['brand'],scope['crm_employee_ids'])
                if warning or not channels:raise OpenPlatformError(503,'OPEN_PLATFORM_QUERY_EMPLOYEE_UNLINKED')
                filters=self._analytics_channel_filter(metrics,channels)
                people=scope['crm_employee_ids'] if self.analytics.employee_filters else ()
                make=lambda fields,dim=None:analytics_addons.request(scope['date_from'],scope['date_to'],filters,fields,people,dim)
                dispatch,_=analytics_addons.projects(self.analytics,make(analytics_addons.DISPATCH,'dispatch_project'),len(channels),deadline)
                deals,reconciliation=analytics_addons.projects(self.analytics,make(analytics_addons.DEAL,'deal_project'),len(channels),deadline)
                value={'deal_orders':reconciliation['deal_orders'],'deal_customers':reconciliation['deal_customers'],'deal_amount':reconciliation['main_amount']}
                total=sum(r['dispatch_customers'] for r in dispatch)
                for row in dispatch:row['share']=round(row['dispatch_customers']/total*100,2) if total else 0
                # Null cycles never become a fabricated zero-day result.
                valid_cycles=[r for r in dispatch if r['cycle_days'] is not None and r['cycle_samples'] is not None]
                samples=sum(r['cycle_samples'] for r in valid_cycles)
                result={'deal_orders':value['deal_orders'],'deal_customers':value['deal_customers'],'gmv':value['deal_amount'],
                        'average_order_value':round(value['deal_amount']/value['deal_orders'],2) if value['deal_orders'] else 0,
                        'dispatch_projects':sorted(dispatch,key=lambda r:-r['dispatch_customers']),
                        'deal_projects':sorted(deals,key=lambda r:-r['gmv']),'organization_types':[],
                        'cycle_days':round(sum(r['cycle_days']*r['cycle_samples'] for r in valid_cycles)/samples,2) if samples else None,
                        'cycle_samples':samples,'cycle_buckets':[],
                        'cycle_basis':'order_linked_dispatch','reconciliation':reconciliation,
                        'project_cycle_warning':'周期按成交单关联派单至实际成交日期计算；实际成交项目维度暂未提供周期。',
                        'metric_source':'OPEN_PLATFORM_QUERY'}
                results.append({'rows':[result]})
            except OpenPlatformError as error:results.append({'error':{'status':error.status,'detail':error.detail}})
        return results

    def _prefetch_analytics_scope(self, source, metrics, scopes):
        people=metrics.employees
        if not source.global_scope and not any(all(identity in people for identity in scope['crm_employee_ids']) for scope in scopes):
            return
        # Reuse real idle capacity. At peak saturation normal serial scope
        # resolution remains available; no new source quota is created.
        with self.scheduler.try_admit(query_priority.get()) as borrowed:
            if borrowed:
                started=time.monotonic()
                try:prefetch_scope_dictionaries(source)
                finally:record_stage('directoryReadMs',(time.monotonic()-started)*1000)

    def _analytics_scope_facts(self, operation, scopes, owners, plans, metrics, deadline, addon=False):
        """Group only equal-window SINGLE-employee scopes; never sum rows.

        Teams, brands and shared-channel aliases retain independent union
        queries. First-dispatch groups rejected by the source can fall back
        to their original, independently authorized scopes.
        """
        read=(lambda requests:analytics_addons.summary(self.analytics,requests,deadline)) if addon else (lambda requests:self.analytics.facts(requests,deadline))
        def read_plans(requests, reader):
            if operation not in {'comparison', 'dispatch_goal', MEMBER_PROGRESS_RATE_PROFILE} or len(requests) <= 8:
                return reader(requests)
            # The provider admits only one heavy team batch at a time.
            # Keep each batch under the provider deadline and preserve order.
            results = []
            for offset in range(0,len(requests),8):
                results.extend(reader(requests[offset:offset+8]))
            return results
        groupable=(bool(plans) and all(set(body['metrics'])<=self.analytics.employee_group_metrics for body,_ in plans)) if addon else self.analytics.employee_groups
        if not groupable or operation == "dispatch_distribution":
            return read_plans(plans,read), 0
        by_plan = {}
        for index, planned, channels, _ in owners:
            by_plan.setdefault(planned, []).append((scopes[index], channels))
        groups = {}
        for planned, entries in by_plan.items():
            people = {s["crm_employee_ids"][0] for s, _ in entries if len(s["crm_employee_ids"]) == 1}
            if len(people) != 1 or any(len(s["crm_employee_ids"]) != 1 for s, _ in entries):
                continue
            scope, channels = entries[0]
            key = (scope["brand"], scope["date_from"], scope["date_to"])
            groups.setdefault(key, []).append((planned, next(iter(people)), channels))
        native_plans, assignments, grouped = [], [], set()
        for (brand, start, end), entries in groups.items():
            for offset in range(0, len(entries), 50):
                chunk = entries[offset:offset+50]
                if len(chunk) < 2 or len({person for _, person, _ in chunk}) != len(chunk):
                    continue
                outer_channels = set().union(*(channels for _, _, channels in chunk))
                try:
                    filters = self._analytics_channel_filter(metrics, outer_channels)
                    fields=plans[chunk[0][0]][0]['metrics'];people=[person for _,person,_ in chunk]
                    requested = (analytics_addons.request(start,end,filters,fields,people,'employee') if addon
                                 else employee_query(start,end,filters,fields,people))
                except OpenPlatformError:
                    # A scope too large to express exactly remains on its
                    # original individual queries; no failed source rescan.
                    continue
                native_plans.append((requested, len(outer_channels)))
                assignments.append(chunk)
                grouped.update(planned for planned, _, _ in chunk)
        values = [None] * len(plans)
        remaining = [i for i in range(len(plans)) if i not in grouped]
        # Native member rows and independent team totals share the same bounded
        # batch transport, never a sum and never an extra sequential round trip.
        mixed=native_plans + [plans[i] for i in remaining]
        responses = read_plans(mixed,read if addon else lambda requests:self.analytics.mixed_facts(requests,deadline))
        retry = []
        for chunk, response in zip(assignments, responses[:len(native_plans)]):
            detail = response.get("error", {}).get("detail")
            if operation in {'dispatch_goal', MEMBER_PROGRESS_RATE_PROFILE} and detail in {
                'OPEN_PLATFORM_QUERY_STATS_SOURCE_UNAVAILABLE', 'OPEN_PLATFORM_DATA_UNAVAILABLE',
            }:
                retry.extend(planned for planned, _, _ in chunk)
            for planned, person, _ in chunk:
                values[planned] = response if "error" in response else response["employees"][person]
        for planned, response in zip(remaining, responses[len(native_plans):]):
            values[planned] = response
        if retry and time.monotonic() < deadline:
            # The CRM can reject employee dimensions while serving individual
            # totals. Keep the original scope, metric and deadline, and read
            # the newest daily scopes first so the home card can recover first.
            retry.sort(key=lambda index: plans[index][0]['period']['start'], reverse=True)
            recovered = read_plans([plans[index] for index in retry], read)
            for planned, response in zip(retry, recovered):
                values[planned] = response
        return values, len(native_plans)

    @staticmethod
    def _analytics_channel_filter(metrics, channels):
        if len(channels) <= MAX_ANALYTICS_CHANNEL_IDS:
            return {"channel_ids": sorted(channels, key=int), "include_disabled": True}
        if not metrics.source.global_scope:
            # A person's narrowed directory is NOT proof of a whole category's
            # membership. Never expand it into other people's channels.
            raise OpenPlatformError(400, "OPEN_PLATFORM_QUERY_ANALYTICS_SCOPE_LIMIT")
        # Large scopes must not split/sum org DISTINCT counts. Use categories
        # ONLY when their complete current expansion proves exact equality.
        rows = metrics.channels
        types = metrics.channel_types
        coverage = {}
        for row in rows:
            current, seen = str(row.get("channel_type_id") or ""), set()
            while current and current not in seen and current in types:
                seen.add(current)
                coverage.setdefault(current, set()).add(str(row["channel_id"]))
                current = str(types[current].get("parent_id") or "")
        selected, covered = [], set()
        for identity, values in sorted(coverage.items(), key=lambda pair: (-len(pair[1]), pair[0])):
            if values and values <= channels and not values <= covered:
                selected.append(identity)
                covered.update(values)
        if covered != channels or len(selected) > 1000:
            raise OpenPlatformError(400, "OPEN_PLATFORM_QUERY_ANALYTICS_SCOPE_LIMIT")
        return {"channel_type_ids": selected, "include_disabled": True}

    def _distribution_compat(self, scopes, budget_seconds):
        return self._calculate("distribution_only", scopes, 8, budget_seconds)

    def _prefetch_monthly(self, source):
        started = time.monotonic()
        mode, outcome = "serial_no_idle_slot", "ok"
        try:
            # The outer query already owns a lane. Borrow one more from the
            # SAME four-slot scheduler; no independent concurrency allowance.
            with self.scheduler.try_admit(query_priority.get()) as borrowed:
                if borrowed:
                    mode = "two_object_lanes"
                    prefetch_summary(source)
        except OpenPlatformError as error:
            outcome = error.detail
            raise
        finally:
            _logger.info(json.dumps({"event": "crm_gateway_summary_pipeline", "requestId": query_request_id.get(),
                "mode": mode, "outcome": outcome, "durationMs": round((time.monotonic() - started) * 1000, 1),
                "pages": source.pages}, separators=(",", ":")))

    def _prepare_historical_counts(self, source, metrics, group):
        """Only use v17 when its enabled channel union equals our exact scope.

        Never send an empty scope, trim an employee's cross-brand channels, or
        add per-person counts to derive a team total. Each scope is independent.
        """
        from app import Metrics
        try:
            channels_by_id = {str(row["channel_id"]): row for row in metrics.channels}
            employees = metrics.employees
        except OpenPlatformError:
            return  # Existing per-item path reports the dictionary error.
        queries, keys, planned = [], [], {}
        for _, scope in group:
            ids = scope["crm_employee_ids"]
            if not ids or len(ids) > 1000 or any(identity not in employees for identity in ids):
                continue
            channels, warning = metrics.channel_scope(scope["brand"], ids)
            if warning or not channels or scope["date_to"] >= source.today or scope["date_from"] < "2000-01-01":
                continue
            managed = {str(item["channel_id"]) for identity in ids for item in employees[identity].get("managed_channels", [])}
            if managed != channels or any(type(channels_by_id.get(identity, {}).get("enable_flag")) is not int or channels_by_id[identity]["enable_flag"] != 1 for identity in channels):
                continue
            key = (scope["date_from"], scope["date_to"], tuple(sorted(channels)))
            if key in keys:
                continue
            try:
                query = count_query(scope["date_from"], scope["date_to"], ids, ["dispatch_customer_count"])
            except OpenPlatformError:
                continue
            queries.append(query)
            keys.append(key)
            planned[key] = scope
        for key, result in zip(keys, self.statistics.counts(queries, source.deadline)):
            error = result.get("error")
            # New read permission is independent. Compatibility for an app
            # not yet enabled must not cause an outage or a broader query.
            if error and error["status"] in {403, 404, 501}:
                continue
            source.statistics_counts[key] = result if error else result["dispatch_customer_count"]
        successful = {key: scope for key, scope in planned.items() if type(source.statistics_counts.get(key)) is int}
        if successful:
            # Stats resolve employee channels inside the platform. Re-read
            # their mapping after the call (without reusing preflight maps)
            # so an in-flight reassignment cannot silently widen the brand.
            fresh = SearchSource(self, list(successful.values()), max(0, source.deadline - time.monotonic()),
                                 max(0, source.page_limit - source.pages), history_only=True, include_details=False)
            try:
                current = Metrics(fresh)
                channel_rows = {str(row["channel_id"]): row for row in current.channels}
                for key, scope in successful.items():
                    channels, warning = current.channel_scope(scope["brand"], scope["crm_employee_ids"])
                    managed = {str(item["channel_id"]) for identity in scope["crm_employee_ids"]
                               for item in current.employees.get(identity, {}).get("managed_channels", [])}
                    if (warning or channels != set(key[2]) or managed != channels
                            or any(identity not in current.employees for identity in scope["crm_employee_ids"])
                            or any(type(channel_rows.get(identity, {}).get("enable_flag")) is not int or channel_rows[identity]["enable_flag"] != 1 for identity in channels)):
                        source.statistics_counts[key] = {"error": {"status": 503, "detail": "OPEN_PLATFORM_QUERY_STATS_SCOPE_CHANGED"}}
            except OpenPlatformError:
                for key in successful:
                    source.statistics_counts[key] = {"error": {"status": 503, "detail": "OPEN_PLATFORM_QUERY_STATS_SCOPE_UNVERIFIED"}}
            finally:
                source.pages += fresh.pages
        _logger.info(json.dumps({"event": "crm_gateway_statistics_plan", "requestId": query_request_id.get(),
            "operation": "historical_summary", "items": len(group), "eligibleScopes": len(keys),
            "optimizedScopes": sum(type(value) is int for value in source.statistics_counts.values()),
            "unavailableScopes": sum(isinstance(value, dict) for value in source.statistics_counts.values()),
            "compatibilityScopes": len(keys) - len(source.statistics_counts)}, separators=(",", ":")))

    def _operation(self, operation: str, scopes: list[dict[str, Any]], limit: int = 8):
        # A foreground read must not inherit a reference owner's queued slot.
        # Equal in-flight provider pages still coalesce across both priorities.
        key = json.dumps([operation, scopes, limit, query_priority.get()], sort_keys=True)
        def read():
            started = time.monotonic()
            priority = query_priority.get()
            budget=remaining_budget(self.budget_seconds)
            try:
                with self.scheduler.admit(priority, timeout=min(8, budget)):
                    waited = time.monotonic() - started
                    if waited >= budget:
                        raise OpenPlatformError(503, "OPEN_PLATFORM_SEARCH_QUERY_BUDGET")
                    _logger.info(json.dumps({"event": "crm_gateway_query_admission", "requestId": query_request_id.get(), "operation": operation, "priority": priority, "queueMs": round(waited*1000, 1), "result": "admitted"}))
                    with observe_source():
                        return self._calculate(operation, scopes, limit, remaining_budget(budget-waited))
            except OpenPlatformError as error:
                if error.detail in {"OPEN_PLATFORM_QUERY_QUEUE_FULL", "OPEN_PLATFORM_QUERY_QUEUE_TIMEOUT"}:
                    _logger.info(json.dumps({"event": "crm_gateway_query_admission", "requestId": query_request_id.get(), "operation": operation, "priority": priority, "queueMs": round((time.monotonic()-started)*1000, 1), "result": error.detail}))
                raise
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

    def lead_summaries(self, scopes: list[dict[str, Any]]):
        if not 1 <= len(scopes) <= 100:
            raise OpenPlatformError(400, "OPEN_PLATFORM_QUERY_INVALID_BATCH")
        return self._operation("lead_summary", scopes)

    def projected_summaries(self, scopes, profile):
        if profile not in set(FACT_PROFILES)|{'dispatch_goal', DEAL_FILING_PROFILE, MEMBER_PROGRESS_RATE_PROFILE, QUALITY_PROFILE} or not 1 <= len(scopes) <= 100:
            raise OpenPlatformError(400, "OPEN_PLATFORM_QUERY_INVALID_BATCH")
        return self._operation(profile, scopes)

    def sales_analysis(self, start: str, end: str, brand: str, employee_ids: list[str]):
        result = self._operation("sales_analysis", [self.scope(start, end, brand, employee_ids)])[0]
        if "error" in result:
            raise OpenPlatformError(result["error"]["status"], result["error"]["detail"])
        return result["rows"][0]

    def deep_dive(self, start: str, end: str, brand: str, employee_ids: list[str]):
        result = self._operation("deep_dive", [self.scope(start, end, brand, employee_ids)])[0]
        if "error" in result:
            raise OpenPlatformError(result["error"]["status"], result["error"]["detail"])
        return result["rows"][0]

    def dispatch_projects(self, start: str, end: str, brand: str, employee_ids: list[str]):
        result = self._operation("dispatch_projects", [self.scope(start, end, brand, employee_ids)])[0]
        if "error" in result:
            raise OpenPlatformError(result["error"]["status"], result["error"]["detail"])
        return result["rows"][0]

    def dispatch_project_count_batches(self, scopes, *, cycle_only=False, include_cycle_projects=False):
        operation='dispatch_cycle_projects' if include_cycle_projects else 'dispatch_cycle' if cycle_only else 'dispatch_project_counts'
        return self._operation(operation,scopes)

    def dispatch_cities(self, start, end, brand, employee_ids):
        result = self.dispatch_city_batches([self.scope(start, end, brand, employee_ids)])[0]
        if 'error' in result:
            raise OpenPlatformError(result['error']['status'], result['error']['detail'])
        return result['rows'][0]

    def dispatch_city_batches(self, scopes, *, include_total=True):
        return self._operation('dispatch_city' if include_total else 'dispatch_city_coverage', scopes)

    def dispatch_project_counts(self, start, end, brand, employee_ids):
        result=self.dispatch_project_count_batches([self.scope(start,end,brand,employee_ids)])[0]
        if 'error' in result:raise OpenPlatformError(result['error']['status'],result['error']['detail'])
        return result['rows'][0]

    def dispatch_distribution(self, start: str, end: str, brand: str, employee_ids: list[str]):
        result = self._operation("dispatch_distribution", [self.scope(start, end, brand, employee_ids)])[0]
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
