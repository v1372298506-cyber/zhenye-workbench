"""Request-local paging, field validation and scoped relation lookup."""
from __future__ import annotations
import json
import logging
import threading
import time
from collections import deque
from datetime import date, datetime, timedelta
from decimal import Decimal, InvalidOperation
from typing import Any
from query_scheduler import query_request_id
from open_platform import BEIJING, OBJECTS, OBJECT_PROPERTIES, OpenPlatformClient, OpenPlatformError, beijing_now, search_payload
from query_lifecycle import check_cancelled
import dispatch_rate
from direct_query import DirectQueries
from metric_aggregation import Metrics, in_range


_logger = logging.getLogger("uvicorn.error")
DEAL_FILING_MEASURES = {"same_month_filed_deal_amount", "other_month_filed_deal_amount"}


REQUIRED_FIELDS = {
    "customers": {"customer_id", "channel_id", "create_time", "customer_type", "update_time", "del_flag"},
    "dispatches": {"dispatch_id", "customer_id", "create_time", "org_id", "del_flag"},
    "deals": {"deal_id", "customer_id", "dispatch_id", "org_id", "amount", "transaction_type", "deal_status", "deal_date", "create_time", "del_flag"},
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

    def __init__(self, client: OpenPlatformClient | DirectQueries, scopes: list[dict[str, Any]], budget_seconds: float = 40, page_limit: int = 200, history_only: bool = False, include_details: bool = True, request_state: dict | None = None):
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
        if isinstance(self.client, (DirectQueries, OpenPlatformClient)):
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
        rows = [row for row in self.records_in_range_for_channels("deals", start, end, channels) if Metrics._valid_deal(row)]
        return sorted(rows, key=lambda row: (str(row["create_time"]), int(row["deal_id"])), reverse=True)[:limit]
