"""Scoped customer, dispatch and deal aggregations shared by gateway read modes."""
from __future__ import annotations
from collections import defaultdict
from datetime import date
from typing import Any
from fastapi import HTTPException
from open_platform import OpenPlatformError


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
    def __init__(self, source):
        self.source = source
        # Keep normal summary requests independent from the large rolling raw
        # cache.  These members are intentionally loaded only by drill-down
        # routes that genuinely need record-level project attribution.
        self._dispatches: dict[str, dict[str, Any]] | None = None
        self._dispatch_items: list[dict[str, Any]] | None = None
        self._deals: dict[str, dict[str, Any]] | None = None
        self._deal_items: list[dict[str, Any]] | None = None
        self._channels: list[dict[str, Any]] | None = None
        self._brand_channels: dict[str, set[str]] | None = None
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
        if self._brand_channels is None:
            by_brand_id = {"ZHENYAN": set(), "YEMEI": set()}
            paths = {}
            for row in self.channels:
                if self._deleted(row):
                    continue
                value = row.get("channel_type_id")
                type_id = str(value) if value is not None else ""
                if type_id not in paths:
                    paths[type_id] = " ".join(self._tree_path(self.channel_types, type_id))
                label = f"{paths[type_id]} {row.get('channel_name') or ''}"
                channel_id = str(row.get("channel_id"))
                if "帧颜" in label:
                    by_brand_id["ZHENYAN"].add(channel_id)
                if "野美" in label or "智美星翰" in label:
                    by_brand_id["YEMEI"].add(channel_id)
            # ALL is the union of the Workbench brands, not all CRM channels.
            by_brand_id["ALL"] = by_brand_id["ZHENYAN"] | by_brand_id["YEMEI"]
            self._brand_channels = by_brand_id
        by_brand = self._brand_channels[brand]
        if not by_brand:
            return set(), "CRM品牌渠道映射为空"
        if not employee_ids:
            return by_brand.copy(), None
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

    def summary(
        self,
        start: str,
        end: str,
        brand: str,
        employee_ids: list[str],
        request_id: str | None = None,
    ) -> dict[str, Any]:
        channels, warning = self.channel_scope(brand, employee_ids)
        if warning:
            return self._empty(warning)
        return self.source.metric_summary(channels, start, end, request_id)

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

    def dispatch_distribution(self, start: str, end: str, brand: str, employee_ids: list[str]) -> dict[str, Any]:
        """Count-only compatibility, exactly the deep_dive first-dispatch rule."""
        channels, warning = self.channel_scope(brand, employee_ids)
        if warning or not channels:
            raise OpenPlatformError(503, "OPEN_PLATFORM_QUERY_EMPLOYEE_UNLINKED" if employee_ids else "OPEN_PLATFORM_QUERY_OUTSIDE_SCOPE")
        candidates = self.source.records_in_range_for_channels("dispatches", start, end, channels)
        scoped_ids, customers = self._scoped_customer_ids(channels, {str(row["customer_id"]) for row in candidates})
        selected = {}
        for row in sorted(candidates, key=lambda item: (str(item.get("create_time") or ""), stable_id(item.get("dispatch_id")))):
            if str(row["customer_id"]) in scoped_ids:
                selected.setdefault(str(row["customer_id"]), row)
        items = defaultdict(list)
        for row in self.source.records_by_parent_ids("dispatch_items", {str(row["dispatch_id"]) for row in selected.values()}):
            items[str(row["dispatch_id"])].append(row)
        counts = {}
        for customer_id, dispatch in selected.items():
            first = sorted(items.get(str(dispatch["dispatch_id"]), []), key=lambda item: (str(item.get("create_time") or ""), stable_id(item.get("item_id"))))
            name = self._project_name(first[0]) if first else "未标记项目"
            counts[name] = counts.get(name, 0) + 1
        total = len(selected)
        return {"dispatch_customers": total,
                "new_customer_dispatch_customers": sum(in_range(customers[identity].get("create_time"), start, end) for identity in selected),
                "dispatch_projects": [{"name": name, "dispatch_customers": count, "share": round(count / total * 100, 2) if total else 0} for name, count in sorted(counts.items(), key=lambda pair: (-pair[1], pair[0]))]}

    def deep_dive(self, start: str, end: str, brand: str, employee_ids: list[str], dispatch_only: bool = False, include_organizations: bool = True) -> dict[str, Any]:
        channels, warning = self.channel_scope(brand, employee_ids)
        if warning:
            return {**self._empty(warning), "gmv": 0, "average_order_value": 0, "dispatch_projects": [], "deal_projects": [], "organization_types": [], "cycle_days": None, "cycle_samples": 0, "cycle_buckets": [0, 0, 0]}
        # Use the mirror's indexed event-date range instead of deserializing all
        # recent records and filtering them in Python for every deep-dive call.
        candidate_dispatches = self.source.records_in_range_for_channels("dispatches", start, end, channels)
        candidate_deals = self.source.records_in_range_for_channels("deals", start, end, channels)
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
        if not dispatch_only:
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
        if dispatch_only:
            # The weekly project card does not consume deal-item distribution,
            # organization classification, or linked historical dispatch cycles.
            return {"deal_orders": len(valid_deal_ids), "gmv": round(sum(float(row.get("amount") or 0) for row in valid_deals), 2), "dispatch_projects": dispatch_projects}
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
        for source_name, rows in ((("dispatch", dispatches), ("deal", valid_deals)) if include_organizations else ()):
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
