"""Internal CRM gateway backed only by the Taoxi Open Platform.

Public workbench APIs continue to call /v1/query, /v1/deep-dive and related
routes. This compatibility boundary lets the browser remain unchanged while
the gateway migrates away from direct CRM database connections.
"""
from __future__ import annotations

import hmac
import json
import logging
import os
import re
import threading
import time
import uuid
from calendar import monthrange
from collections import defaultdict
from contextvars import ContextVar
from datetime import date, datetime
from functools import lru_cache
from typing import Any, Optional

from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel

from open_platform import CrmMirror, OpenPlatformClient, OpenPlatformError, safe_sync_error_code


app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
# Uvicorn configures this logger at INFO and routes it to the container log.
# A custom logger inherits Python's WARNING root level and silently drops timing events.
_timing_logger = logging.getLogger("uvicorn.error")
_request_id_context: ContextVar[str | None] = ContextVar("workbench_request_id", default=None)


@app.middleware("http")
async def request_timing_middleware(request, call_next):
    route = request.url.path
    if not route.startswith("/v1/"):
        return await call_next(request)
    supplied_id = request.headers.get("x-request-id", "")
    request_id = supplied_id if re.fullmatch(r"[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}", supplied_id) else str(uuid.uuid4())
    context_token = _request_id_context.set(request_id)
    started_at = time.perf_counter()
    status = 500
    try:
        response = await call_next(request)
        status = response.status_code
        response.headers["X-Request-ID"] = request_id
        return response
    finally:
        _timing_logger.info(json.dumps({
            "event": "crm_gateway_request_timing",
            "requestId": request_id,
            "method": request.method,
            "route": route,
            "status": status,
            "durationMs": round((time.perf_counter() - started_at) * 1000, 1),
        }, separators=(",", ":")))
        _request_id_context.reset(context_token)

ALLOWED_MEASURES = {"total_customers", "valid_customers", "dispatch_customers", "new_customer_dispatch_customers", "dispatch_organizations", "deal_customers", "deal_organizations", "deal_amount"}
ALLOWED_FILTERS = {"month", "date", "date_from", "date_to", "crm_employee_ids", "brand"}
REFRESH_SECONDS = max(60, int(os.environ.get("OPEN_PLATFORM_REFRESH_SECONDS", "300")))
_refresh_lock = threading.Lock()
_refreshing = False
_sync_worker_stop = threading.Event()
_sync_worker: threading.Thread | None = None


class Filter(BaseModel):
    field: str
    op: str
    value: str


class Query(BaseModel):
    version: str
    dimensions: list[str] = []
    measures: list[str]
    filters: list[Filter]
    limit: int = 1


class DeepDiveQuery(BaseModel):
    month: Optional[str] = None
    date: Optional[str] = None
    date_from: Optional[str] = None
    date_to: Optional[str] = None
    brand: str = "ZHENYAN"
    crm_employee_ids: list[str] = []


class RecentDealsQuery(BaseModel):
    month: str
    crm_employee_ids: list[str] = []
    limit: int = 8
    brand: str = "ZHENYAN"


class EmployeeQuery(BaseModel):
    crm_employee_ids: list[str]


class HistoricalSummaryQuery(BaseModel):
    date_from: str
    date_to: str
    brand: str = "ZHENYAN"
    crm_employee_ids: list[str] = []


def authorize(value: str | None) -> None:
    expected = os.environ.get("CRM_GATEWAY_TOKEN", "")
    actual = (value or "").removeprefix("Bearer ")
    if not expected or not hmac.compare_digest(expected, actual):
        raise HTTPException(401, "unauthorized")


def to_http(error: Exception) -> HTTPException:
    if isinstance(error, HTTPException):
        return error
    if isinstance(error, OpenPlatformError):
        return HTTPException(error.status, error.detail)
    # Do not leak provider request details, local paths, or environment data.
    return HTTPException(503, "CRM_GATEWAY_UNAVAILABLE")


def month_range(value: str) -> tuple[str, str]:
    try:
        start = datetime.strptime(value, "%Y-%m").date()
    except ValueError as error:
        raise HTTPException(400, "invalid month") from error
    return start.isoformat(), start.replace(day=monthrange(start.year, start.month)[1]).isoformat()


def query_range(values: dict[str, str]) -> tuple[str, str]:
    if "date_from" in values or "date_to" in values:
        if not values.get("date_from") or not values.get("date_to"):
            raise HTTPException(400, "date_from and date_to are both required")
        try:
            start, end = date.fromisoformat(values["date_from"]), date.fromisoformat(values["date_to"])
        except ValueError as error:
            raise HTTPException(400, "invalid date range") from error
        if end < start:
            raise HTTPException(400, "invalid date range")
        return start.isoformat(), end.isoformat()
    if "date" in values:
        try:
            selected = date.fromisoformat(values["date"])
        except ValueError as error:
            raise HTTPException(400, "invalid date") from error
        return selected.isoformat(), selected.isoformat()
    if "month" in values:
        return month_range(values["month"])
    raise HTTPException(400, "month or date is required")


@lru_cache(maxsize=1)
def mirror() -> CrmMirror:
    return CrmMirror(OpenPlatformClient())


def parse_iso(value: Any) -> str:
    return str(value or "")[:10]


def in_range(value: Any, start: str, end: str) -> bool:
    current = parse_iso(value)
    return bool(current) and start <= current <= end


def stable_id(value: Any) -> tuple[int, Any]:
    try:
        return (0, int(str(value)))
    except ValueError:
        return (1, str(value))


class Metrics:
    def __init__(self, source: CrmMirror):
        self.source = source
        # Keep normal summary requests independent from the large rolling raw
        # cache.  These members are intentionally loaded only by drill-down
        # routes that genuinely need record-level project attribution.
        self._dispatches: dict[str, dict[str, Any]] | None = None
        self._dispatch_items: list[dict[str, Any]] | None = None
        self._deals: dict[str, dict[str, Any]] | None = None
        self._deal_items: list[dict[str, Any]] | None = None
        self._channels: list[dict[str, Any]] | None = None
        self._employees: dict[str, dict[str, Any]] | None = None
        self._projects: dict[str, Any] | None = None
        self._project_types: dict[str, dict[str, Any]] | None = None
        self._channel_types: dict[str, dict[str, Any]] | None = None
        self._organizations: dict[str, dict[str, Any]] | None = None
        self._organization_types: dict[str, dict[str, Any]] | None = None

    @property
    def dispatches(self) -> dict[str, dict[str, Any]]:
        if self._dispatches is None:
            self._dispatches = {str(row.get("dispatch_id")): row for row in self.source.records("dispatches")}
        return self._dispatches

    @property
    def dispatch_items(self) -> list[dict[str, Any]]:
        if self._dispatch_items is None:
            self._dispatch_items = self.source.records("dispatch_items")
        return self._dispatch_items

    @property
    def deals(self) -> dict[str, dict[str, Any]]:
        if self._deals is None:
            self._deals = {str(row.get("deal_id")): row for row in self.source.records("deals")}
        return self._deals

    @property
    def deal_items(self) -> list[dict[str, Any]]:
        if self._deal_items is None:
            self._deal_items = self.source.records("deal_items")
        return self._deal_items

    @property
    def channels(self) -> list[dict[str, Any]]:
        if self._channels is None:
            self._channels = self.source.records("channels")
        return self._channels

    @property
    def employees(self) -> dict[str, dict[str, Any]]:
        if self._employees is None:
            self._employees = {str(row.get("crm_employee_id")): row for row in self.source.records("employees") if not self._deleted(row)}
        return self._employees

    @property
    def projects(self) -> dict[str, Any]:
        if self._projects is None:
            self._projects = {str(row.get("project_id")): row.get("project_name") for row in self.source.records("projects")}
        return self._projects

    @property
    def project_types(self) -> dict[str, dict[str, Any]]:
        if self._project_types is None:
            self._project_types = {str(row.get("type_id")): row for row in self.source.records("project_types")}
        return self._project_types

    @property
    def channel_types(self) -> dict[str, dict[str, Any]]:
        if self._channel_types is None:
            self._channel_types = {str(row.get("type_id")): row for row in self.source.records("channel_types")}
        return self._channel_types

    @property
    def organizations(self) -> dict[str, dict[str, Any]]:
        if self._organizations is None:
            self._organizations = {str(row.get("org_id")): row for row in self.source.records("organizations")}
        return self._organizations

    @property
    def organization_types(self) -> dict[str, dict[str, Any]]:
        if self._organization_types is None:
            self._organization_types = {str(row.get("type_id")): row for row in self.source.records("organization_types")}
        return self._organization_types

    @staticmethod
    def _deleted(row: dict[str, Any]) -> bool:
        try:
            return int(row.get("del_flag") or 0) == 1
        except (TypeError, ValueError):
            return False

    @staticmethod
    def _tree_path(nodes: dict[str, dict[str, Any]], type_id: Any) -> list[str]:
        current = str(type_id) if type_id is not None else ""
        seen: set[str] = set()
        path: list[str] = []
        while current and current not in seen:
            seen.add(current)
            row = nodes.get(current)
            if not row:
                break
            name = str(row.get("type_name") or "").strip()
            if name:
                path.append(name)
            parent_id = row.get("parent_id")
            current = str(parent_id) if parent_id is not None else ""
        return list(reversed(path))

    def _organization_type(self, organization_id: Any) -> tuple[str, str, str]:
        organization = self.organizations.get(str(organization_id)) or {}
        type_id = organization.get("org_type")
        path = self._tree_path(self.organization_types, type_id)
        if not path:
            return ("UNCLASSIFIED", "未配置机构分类", "未配置机构分类")
        return (str(type_id), path[-1], " / ".join(path))

    def _project_name(self, item: dict[str, Any]) -> str:
        # Open Platform v3 documents data_name as the only reliable label:
        # data_type is currently always 0 even when data_id points to a
        # project-type node.  Prefer the row label and only use the two
        # dictionaries to render records cached before data_name existed.
        name = str(item.get("data_name") or "").strip()
        if name:
            return name
        data_id = str(item.get("data_id") or "")
        project_name = str(self.projects.get(data_id) or "").strip()
        type_name = str((self.project_types.get(data_id) or {}).get("type_name") or "").strip()
        if project_name and not type_name:
            return project_name
        if type_name and not project_name:
            return type_name
        if project_name and type_name and project_name == type_name:
            return project_name
        # An old cached id that exists in both dictionaries is ambiguous; do
        # not guess a category.  The bounded v3 backfill will replace it.
        return "待同步项目名称" if project_name or type_name else "未标记项目"

    def channel_scope(self, brand: str, employee_ids: list[str]) -> tuple[set[str], str | None]:
        if brand not in {"ZHENYAN", "YEMEI", "ALL"}:
            raise HTTPException(400, "invalid brand")
        by_brand: set[str] = set()
        for row in self.channels:
            if self._deleted(row):
                continue
            name = str(row.get("channel_name") or "")
            category_path = " ".join(self._tree_path(self.channel_types, row.get("channel_type_id")))
            channel_id = str(row.get("channel_id"))
            scope_label = f"{category_path} {name}"
            is_zhenyan = "帧颜" in scope_label
            is_yemei = "野美" in scope_label or "智美星翰" in scope_label
            # The super-admin "ALL" tab is the union of the two workbench
            # brands, never every unrelated CRM channel.
            if (brand == "ALL" and (is_zhenyan or is_yemei)) or (brand == "ZHENYAN" and is_zhenyan) or (brand == "YEMEI" and is_yemei):
                by_brand.add(channel_id)
        if not by_brand:
            return set(), "CRM品牌渠道映射为空"
        if not employee_ids:
            return by_brand, None
        managed: set[str] = set()
        for employee_id in employee_ids:
            row = self.employees.get(str(employee_id))
            if row:
                # 历史 OA 员工对象返回一组渠道 ID；新版开放平台改为
                # managed_channels: [{channel_id, channel_name}, ...]。
                # 两种载荷都只取渠道 ID，后续仍与品牌渠道范围求交集，
                # 因此兼容字段不会扩大成员可见范围或穿透品牌。
                legacy_ids = row.get("managed_channel_ids") or []
                if not isinstance(legacy_ids, (list, tuple, set)):
                    legacy_ids = [legacy_ids]
                managed.update(str(value) for value in legacy_ids if value not in (None, ""))
                current_channels = row.get("managed_channels") or []
                if not isinstance(current_channels, (list, tuple, set)):
                    current_channels = [current_channels]
                for channel in current_channels:
                    channel_id = channel.get("channel_id") if isinstance(channel, dict) else channel
                    if channel_id not in (None, ""):
                        managed.add(str(channel_id))
        if not managed:
            return set(), "CRM员工ID尚未关联任何渠道"
        return by_brand.intersection(managed), None

    def _scoped_customer_ids(self, channel_ids: set[str], candidate_ids: set[str]) -> tuple[set[str], dict[str, dict[str, Any]]]:
        rows = self.source.customer_index_by_ids(candidate_ids)
        return {customer_id for customer_id, row in rows.items() if str(row.get("channel_id")) in channel_ids}, rows

    @staticmethod
    def _valid_deal(row: dict[str, Any]) -> bool:
        return int(row.get("deal_status") or 0) != 2 and int(row.get("transaction_type") or 0) != 0

    def summary(self, start: str, end: str, brand: str, employee_ids: list[str]) -> dict[str, Any]:
        channels, warning = self.channel_scope(brand, employee_ids)
        if warning:
            return self._empty(warning)
        return self.source.metric_summary(channels, start, end)

    def historical_summary(self, start: str, end: str, brand: str, employee_ids: list[str]) -> dict[str, Any]:
        channels, warning = self.channel_scope(brand, employee_ids)
        if warning:
            return self._empty(warning)
        values = self.source.historical_summary(channels, start, end)
        return {
            "total_customers": 0,
            "valid_customers": 0,
            "new_customer_dispatch_customers": 0,
            **values,
        }

    @staticmethod
    def _empty(warning: str | None = None) -> dict[str, Any]:
        result = {"total_customers": 0, "valid_customers": 0, "dispatch_customers": 0, "new_customer_dispatch_customers": 0, "dispatch_organizations": 0, "deal_customers": 0, "deal_organizations": 0, "deal_amount": 0, "deal_orders": 0, "dispatch_deal_customers": 0}
        if warning:
            result["warning"] = warning
        return result

    def deep_dive(self, start: str, end: str, brand: str, employee_ids: list[str]) -> dict[str, Any]:
        channels, warning = self.channel_scope(brand, employee_ids)
        if warning:
            return {**self._empty(warning), "gmv": 0, "average_order_value": 0, "dispatch_projects": [], "deal_projects": [], "organization_types": [], "cycle_days": None, "cycle_samples": 0, "cycle_buckets": [0, 0, 0]}
        # Use the mirror's indexed event-date range instead of deserializing all
        # recent records and filtering them in Python for every deep-dive call.
        candidate_dispatches = self.source.records_in_range("dispatches", start, end)
        candidate_deals = self.source.records_in_range("deals", start, end)
        candidates = {str(row.get("customer_id")) for row in candidate_dispatches}
        candidates.update(str(row.get("customer_id")) for row in candidate_deals)
        scoped_ids, customers = self._scoped_customer_ids(channels, candidates)
        dispatches = [row for row in candidate_dispatches if str(row.get("customer_id")) in scoped_ids]
        by_customer: dict[str, dict[str, Any]] = {}
        for row in sorted(dispatches, key=lambda item: (str(item.get("create_time") or ""), stable_id(item.get("dispatch_id")))):
            by_customer.setdefault(str(row.get("customer_id")), row)
        selected_dispatch_ids = {str(row.get("dispatch_id")) for row in by_customer.values()}
        items_by_dispatch: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for item in self.source.records_by_parent_ids("dispatch_items", selected_dispatch_ids):
            items_by_dispatch[str(item.get("dispatch_id"))].append(item)
        first_project: dict[str, str] = {}
        for customer_id, dispatch in by_customer.items():
            items = sorted(items_by_dispatch.get(str(dispatch.get("dispatch_id")), []), key=lambda item: (str(item.get("create_time") or ""), stable_id(item.get("item_id"))))
            first_project[customer_id] = self._project_name(items[0]) if items else "未标记项目"
        valid_deals = [row for row in candidate_deals if str(row.get("customer_id")) in scoped_ids and self._valid_deal(row)]
        valid_deal_ids = {str(row.get("deal_id")) for row in valid_deals}
        linked_dispatch_ids = {str(row.get("dispatch_id")) for row in valid_deals if row.get("dispatch_id") is not None}
        dispatch_by_id = {str(row.get("dispatch_id")): row for row in candidate_dispatches}
        missing_dispatch_ids = linked_dispatch_ids - dispatch_by_id.keys()
        dispatch_by_id.update(self.source.records_by_ids("dispatches", missing_dispatch_ids))
        deals_by_customer: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for deal in valid_deals:
            deals_by_customer[str(deal.get("customer_id"))].append(deal)
        cycle_values: list[int] = []
        project_summary: dict[str, dict[str, Any]] = {}
        for customer_id, dispatch in by_customer.items():
            name = first_project[customer_id]
            row = project_summary.setdefault(name, {"name": name, "dispatch_customers": 0, "deal_customers": set(), "deal_orders": set(), "gmv": 0.0, "cycles": []})
            row["dispatch_customers"] += 1
            for deal in deals_by_customer.get(customer_id, []):
                row["deal_customers"].add(customer_id)
                row["deal_orders"].add(str(deal.get("deal_id")))
                row["gmv"] += float(deal.get("amount") or 0)
                cycle = self._cycle(dispatch, deal)
                if cycle is not None:
                    row["cycles"].append(cycle)
                    cycle_values.append(cycle)
        total_dispatch = len(by_customer)
        dispatch_projects = [{"name": row["name"], "dispatch_customers": row["dispatch_customers"], "share": round(row["dispatch_customers"] / total_dispatch * 100, 2) if total_dispatch else 0, "deal_customers": len(row["deal_customers"]), "deal_orders": len(row["deal_orders"]), "gmv": round(row["gmv"], 2), "cycle_days": round(sum(row["cycles"]) / len(row["cycles"]), 1) if row["cycles"] else None, "cycle_samples": len(row["cycles"])} for row in project_summary.values()]
        dispatch_projects.sort(key=lambda row: (-row["dispatch_customers"], row["name"]))
        items_by_deal: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for item in self.source.records_by_parent_ids("deal_items", valid_deal_ids):
            items_by_deal[str(item.get("deal_id"))].append(item)
        deal_summary: dict[str, dict[str, Any]] = {}
        for deal in valid_deals:
            cycle = self._cycle(dispatch_by_id.get(str(deal.get("dispatch_id"))), deal)
            for item in items_by_deal.get(str(deal.get("deal_id")), []):
                name = self._project_name(item)
                row = deal_summary.setdefault(name, {"name": name, "deal_orders": set(), "deal_customers": set(), "gmv": 0.0, "cycles": []})
                row["deal_orders"].add(str(deal.get("deal_id")))
                row["deal_customers"].add(str(deal.get("customer_id")))
                row["gmv"] += float(item.get("amount") or 0)
                if cycle is not None:
                    row["cycles"].append(cycle)
        deal_projects = [{"name": row["name"], "deal_orders": len(row["deal_orders"]), "deal_customers": len(row["deal_customers"]), "gmv": round(row["gmv"], 2), "cycle_days": round(sum(row["cycles"]) / len(row["cycles"]), 1) if row["cycles"] else None, "cycle_samples": len(row["cycles"])} for row in deal_summary.values()]
        deal_projects.sort(key=lambda row: (-row["deal_orders"], row["name"]))
        organization_summary: dict[str, dict[str, Any]] = {}
        for source_name, rows in (("dispatch", dispatches), ("deal", valid_deals)):
            for row in rows:
                organization_id = row.get("org_id")
                if organization_id is None:
                    continue
                type_id, name, path = self._organization_type(organization_id)
                result = organization_summary.setdefault(type_id, {"id": type_id, "name": name, "path": path, "dispatch_organizations": set(), "dispatch_customers": set(), "deal_organizations": set(), "deal_customers": set(), "gmv": 0.0})
                if source_name == "dispatch":
                    result["dispatch_organizations"].add(str(organization_id))
                    result["dispatch_customers"].add(str(row.get("customer_id")))
                else:
                    result["deal_organizations"].add(str(organization_id))
                    result["deal_customers"].add(str(row.get("customer_id")))
                    result["gmv"] += float(row.get("amount") or 0)
        organization_types = [{"id": row["id"], "name": row["name"], "path": row["path"], "dispatch_organizations": len(row["dispatch_organizations"]), "dispatch_customers": len(row["dispatch_customers"]), "deal_organizations": len(row["deal_organizations"]), "deal_customers": len(row["deal_customers"]), "gmv": round(row["gmv"], 2)} for row in organization_summary.values()]
        organization_types.sort(key=lambda row: (-row["dispatch_customers"], -row["deal_customers"], row["path"]))
        all_deal_customers = {str(row.get("customer_id")) for row in valid_deals}
        amount = round(sum(float(row.get("amount") or 0) for row in valid_deals), 2)
        return {"deal_orders": len({str(row.get("deal_id")) for row in valid_deals}), "deal_customers": len(all_deal_customers), "deal_organizations": len({str(row.get("org_id")) for row in valid_deals if row.get("org_id") is not None}), "dispatch_organizations": len({str(row.get("org_id")) for row in dispatches if row.get("org_id") is not None}), "gmv": amount, "average_order_value": round(amount / len(valid_deals), 2) if valid_deals else 0, "new_customer_dispatch_customers": len({customer_id for customer_id in by_customer if in_range(customers.get(customer_id, {}).get("create_time"), start, end)}), "dispatch_projects": dispatch_projects, "deal_projects": deal_projects, "organization_types": organization_types, "cycle_days": round(sum(cycle_values) / len(cycle_values), 1) if cycle_values else None, "cycle_samples": len(cycle_values), "cycle_buckets": [sum(cycle <= 7 for cycle in cycle_values), sum(7 < cycle <= 30 for cycle in cycle_values), sum(cycle > 30 for cycle in cycle_values)]}

    @staticmethod
    def _cycle(dispatch: dict[str, Any] | None, deal: dict[str, Any]) -> int | None:
        if not dispatch:
            return None
        try:
            start = date.fromisoformat(parse_iso(dispatch.get("create_time")))
            end = date.fromisoformat(parse_iso(deal.get("deal_date")))
        except ValueError:
            return None
        delta = (end - start).days
        return delta if delta >= 0 else None

    def recent_deals(self, month: str, brand: str, employee_ids: list[str], limit: int) -> list[dict[str, Any]]:
        start, end = month_range(month)
        channels, warning = self.channel_scope(brand, employee_ids)
        if warning:
            return []
        rows = self.source.recent_deal_ledger_rows(channels, start, end, limit)
        raw_deals = self.source.records_by_ids("deals", {str(row["deal_id"]) for row in rows})
        raw_dispatches = self.source.records_by_ids(
            "dispatches",
            {str(row["dispatch_id"]) for row in rows if row.get("dispatch_id") is not None},
        )
        values = []
        for row in rows:
            deal_id = str(row["deal_id"])
            raw = raw_deals.get(deal_id, {})
            org_id = raw.get("org_id", row.get("org_id"))
            organization = self.organizations.get(str(org_id)) or {}
            dispatch_id = raw.get("dispatch_id", row.get("dispatch_id"))
            cycle = self._cycle(raw_dispatches.get(str(dispatch_id)), raw) if raw else None
            values.append({
                "id": deal_id,
                "amount": float(row.get("amount") or 0),
                "createdAt": str(row.get("create_time") or ""),
                "dealDate": str(raw.get("deal_date") or row.get("create_time") or ""),
                "organization": str(organization.get("org_name") or "机构待同步"),
                # Recent-deal cards must not trigger an all-record item scan.
                # Full project detail is available in the project drill-down.
                "projects": "项目明细请在数据中心查看",
                "cycleDays": cycle or 0,
            })
        return values


def _maybe_refresh(source: CrmMirror) -> None:
    global _refreshing
    age = source.incremental_age_seconds()
    stale = age is None or age >= REFRESH_SECONDS
    if not stale:
        return
    with _refresh_lock:
        if _refreshing:
            return
        _refreshing = True

    def refresh() -> None:
        global _refreshing
        try:
            source.sync_incremental()
        except OpenPlatformError as error:
            source.set_meta("last_sync_error", safe_sync_error_code(error))
        except Exception:
            source.set_meta("last_sync_error", "OPEN_PLATFORM_REFRESH_FAILED")
        finally:
            with _refresh_lock:
                _refreshing = False

    threading.Thread(target=refresh, name="crm-open-platform-refresh", daemon=True).start()


def _background_sync_cycle(source: CrmMirror) -> bool:
    """Give current data priority, then advance one bounded history step."""
    if source.meta("bootstrap_status") != "COMPLETE":
        source.bootstrap()
        return True
    if source.meta("customer_index_status") != "COMPLETE":
        source.sync_customer_index()
        # Current events may have changed while the index was catching up.
        source.sync_incremental()
        return True
    if source.incremental_age_seconds() is None or source.incremental_age_seconds() >= REFRESH_SECONDS:
        source.sync_incremental()
        return True
    if source.meta("history_status") != "COMPLETE":
        source.sync_history()
        return True
    return False


def _sync_worker_loop() -> None:
    # All provider work is serialized inside CrmMirror.  A failure is recorded
    # as a stable status and retried on the next short cycle without taking the
    # HTTP server down.
    while not _sync_worker_stop.is_set():
        started_at = time.perf_counter()
        outcome = "ok"
        did_work = False
        try:
            source = mirror()
            did_work = _background_sync_cycle(source)
            # Schema additions to the compact ledger are recovered in bounded
            # local batches.  This uses no upstream request and never blocks a
            # dashboard HTTP response behind a full raw-cache scan.
            source.enrich_operational_ledger_dimensions()
        except OpenPlatformError as error:
            outcome = safe_sync_error_code(error)
            try:
                # The mirror stores a stable reason before raising.  Preserve
                # it here instead of replacing it with an opaque worker error.
                mirror().set_meta("last_sync_error", safe_sync_error_code(error))
            except Exception:
                pass
        except Exception as error:
            outcome = type(error).__name__
            try:
                mirror().set_meta("last_sync_error", "OPEN_PLATFORM_BACKGROUND_SYNC_FAILED")
            except Exception:
                pass
        if did_work or outcome != "ok":
            _timing_logger.info(json.dumps({
                "event": "crm_gateway_sync_timing",
                "outcome": outcome,
                "durationMs": round((time.perf_counter() - started_at) * 1000, 1),
            }, separators=(",", ":")))
        _sync_worker_stop.wait(5)


@app.on_event("startup")
def start_sync_worker() -> None:
    global _sync_worker
    if _sync_worker and _sync_worker.is_alive():
        return
    _sync_worker_stop.clear()
    _sync_worker = threading.Thread(target=_sync_worker_loop, name="crm-open-platform-sync", daemon=True)
    _sync_worker.start()


@app.on_event("shutdown")
def stop_sync_worker() -> None:
    _sync_worker_stop.set()


def data(start_date: str | None = None) -> Metrics:
    source = mirror()
    source.require_ready(start_date)
    _maybe_refresh(source)
    return Metrics(source)


@app.get("/health")
def health() -> dict[str, str]:
    try:
        source = mirror()
        # Docker calls this endpoint frequently.  It must only report local
        # gateway readiness, not turn every container health probe into an
        # upstream API request and exhaust the Open Platform rate limit.
        # Business endpoints and scheduled syncs still fail closed when the
        # provider is unavailable.
        status = source.meta("bootstrap_status")
        if status == "COMPLETE":
            if source.meta("customer_index_status") != "COMPLETE":
                return {"status": "syncing"}
            return {"status": "ok"}
        if status == "PAUSED_RATE_LIMIT":
            return {"status": "rate_limited"}
        if status == "PAUSED_ERROR":
            return {"status": "paused"}
        return {"status": "syncing"}
    except OpenPlatformError as error:
        if error.detail == "OPEN_PLATFORM_NOT_CONFIGURED":
            # Local/mock compose runs must remain usable without production
            # provider credentials.  Gateway-mode requests still fail closed.
            return {"status": "unconfigured"}
        raise to_http(error)
    except Exception as error:
        raise to_http(error)


@app.post("/v1/employees")
def employees(body: EmployeeQuery, authorization: Optional[str] = Header(default=None)) -> dict[str, Any]:
    authorize(authorization)
    if not body.crm_employee_ids or any(not str(value).isdigit() for value in body.crm_employee_ids):
        raise HTTPException(400, "invalid crm employee ids")
    try:
        values = data().employees
        return {"employees": [{"crm_employee_id": employee_id, "created_at": parse_iso(values[employee_id].get("create_time"))} for employee_id in body.crm_employee_ids if employee_id in values]}
    except Exception as error:
        raise to_http(error)


@app.post("/v1/query")
def query(body: Query, authorization: Optional[str] = Header(default=None)) -> dict[str, Any]:
    authorize(authorization)
    if body.version != "1.0" or body.dimensions or body.limit != 1 or set(body.measures) != ALLOWED_MEASURES:
        raise HTTPException(400, "unsupported query shape")
    if any(item.op != "eq" or item.field not in ALLOWED_FILTERS for item in body.filters):
        raise HTTPException(400, "unsupported filters")
    values = {item.field: item.value for item in body.filters}
    start, end = query_range(values)
    employee_ids = values.get("crm_employee_ids", "").split(",") if values.get("crm_employee_ids") else []
    if any(not employee_id.isdigit() for employee_id in employee_ids):
        raise HTTPException(400, "invalid crm employee ids")
    try:
        return {"rows": [data(start).summary(start, end, values.get("brand", "ZHENYAN"), employee_ids)]}
    except Exception as error:
        raise to_http(error)


@app.post("/v1/historical-summary")
def historical_summary(body: HistoricalSummaryQuery, authorization: Optional[str] = Header(default=None)) -> dict[str, Any]:
    authorize(authorization)
    if any(not str(value).isdigit() for value in body.crm_employee_ids):
        raise HTTPException(400, "invalid crm employee ids")
    start, end = query_range({"date_from": body.date_from, "date_to": body.date_to})
    try:
        source = mirror()
        source.require_history_ready(start, end)
        return {"rows": [Metrics(source).historical_summary(start, end, body.brand, body.crm_employee_ids)]}
    except Exception as error:
        raise to_http(error)


@app.post("/v1/deep-dive")
def deep_dive(body: DeepDiveQuery, authorization: Optional[str] = Header(default=None)) -> dict[str, Any]:
    authorize(authorization)
    if any(not str(value).isdigit() for value in body.crm_employee_ids):
        raise HTTPException(400, "invalid crm employee ids")
    start, end = query_range({key: value for key, value in {"month": body.month, "date": body.date, "date_from": body.date_from, "date_to": body.date_to}.items() if value})
    try:
        return data(start).deep_dive(start, end, body.brand, body.crm_employee_ids)
    except Exception as error:
        raise to_http(error)


@app.post("/v1/recent-deals")
def recent_deals(body: RecentDealsQuery, authorization: Optional[str] = Header(default=None)) -> dict[str, Any]:
    authorize(authorization)
    if any(not str(value).isdigit() for value in body.crm_employee_ids):
        raise HTTPException(400, "invalid crm employee ids")
    try:
        start, _ = month_range(body.month)
        return {"deals": data(start).recent_deals(body.month, body.brand, body.crm_employee_ids, min(20, max(1, body.limit)))}
    except Exception as error:
        raise to_http(error)
