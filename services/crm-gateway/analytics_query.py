"""v23 facts adapter. Only capability metadata survives a request, never CRM facts."""
from datetime import datetime, timedelta
from decimal import Decimal, InvalidOperation
import json
import re
import threading
import time

from open_platform import BEIJING, OpenPlatformError, beijing_now
from statistics_query import MAX_BODY_BYTES, REASONS, period, CONTRACT
from query_observation import observe_stage, record_stage

PREFIX = "/analytics"  # StatisticsQueries owns the common /api/open/crm/v1 prefix.
# v27 permits up to 2,000 channel predicates; the old 1,000 limit belongs
# to legacy aggregates/details, not explicit analytics channel_ids.
MAX_ANALYTICS_CHANNEL_IDS = 2000
FACTS = {
    "total_customers": "total_customers", "valid_customers": "valid_customers",
    "dispatched_customers": "dispatch_customers",
    "filed_dispatched_customers": "new_customer_dispatch_customers",
    "dispatch_orgs": "dispatch_organizations",
    "current_channel_deal_customers": "deal_customers",
    "deal_gmv_current_channel": "deal_amount", "deal_orders": "deal_orders",
    "deal_orgs": "deal_organizations", "dispatched_deal_customers": "dispatch_deal_customers",
}
REASONS = REASONS | {"source_value_invalid"}
FACT_PROFILES={
    'comparison':['total_customers','valid_customers','dispatched_customers','current_channel_deal_customers','deal_gmv_current_channel','deal_orders'],
    'weekly_report':['total_customers','valid_customers','dispatched_customers','current_channel_deal_customers',
                     'deal_gmv_current_channel','deal_orders','dispatched_deal_customers'],
    'weekly_month':['deal_gmv_current_channel'],
    'customer_count':['total_customers'],
    'management':['total_customers','valid_customers','dispatched_customers'],
    'performance':['valid_customers','dispatched_customers','deal_gmv_current_channel'],
    'ranking':['total_customers','valid_customers','dispatched_customers','current_channel_deal_customers','deal_gmv_current_channel'],
    'trend':['total_customers','valid_customers','dispatched_customers','current_channel_deal_customers','deal_gmv_current_channel','dispatched_deal_customers'],
    'member_progress':['total_customers','valid_customers','dispatched_customers','deal_gmv_current_channel','deal_orders','dispatched_deal_customers'],
    'member_progress_core':['total_customers','valid_customers','dispatched_customers','deal_gmv_current_channel','deal_orders','dispatched_deal_customers'],
    'summary_core':['total_customers','valid_customers','dispatched_customers','filed_dispatched_customers','dispatch_orgs','current_channel_deal_customers','deal_gmv_current_channel','deal_orders','deal_orgs','dispatched_deal_customers'],
    'sales_core':['current_channel_deal_customers','deal_gmv_current_channel','deal_orders'],
    'historical_value':['dispatched_customers','deal_gmv_current_channel'],
}
DISPATCH_GOAL_PROFILE = 'dispatch_goal'
MEMBER_PROGRESS_RATE_PROFILE = 'member_progress_rate'
MEMBER_PROGRESS_RATE_FIELDS = ('first_dispatched_customers', 'total_customers')
MEMBER_PROGRESS_RATE_MEASURES = {'first_dispatch_customers', 'dispatch_rate_total_customers'}


def invalid():
    return OpenPlatformError(502, "OPEN_PLATFORM_QUERY_STATS_INVALID_RESPONSE")


def ids(values):
    if not values or any(not isinstance(v, str) or not re.fullmatch(r"[1-9][0-9]*", v) for v in values):
        raise OpenPlatformError(400, "OPEN_PLATFORM_QUERY_INVALID_SCOPE")
    return sorted(set(values), key=int)


def query(start, end, filters, metrics, projects=False):
    if not metrics or not set(metrics).issubset(FACTS):
        raise OpenPlatformError(400, "OPEN_PLATFORM_QUERY_INVALID_SCOPE")
    fields = set(filters) - {"include_disabled"}
    if fields not in ({"channel_ids"}, {"channel_type_ids"}) or filters.get("include_disabled") is not True:
        raise OpenPlatformError(400, "OPEN_PLATFORM_QUERY_INVALID_SCOPE")
    field = next(iter(fields))
    selected = ids(filters[field])
    if len(selected) > (MAX_ANALYTICS_CHANNEL_IDS if field == "channel_ids" else 1000):
        raise OpenPlatformError(400, "OPEN_PLATFORM_QUERY_ANALYTICS_SCOPE_LIMIT")
    result = {"view": "rows", "period": period(start, end), "metrics": sorted(set(metrics)),
              "filters": {field: selected, "include_disabled": True}, "contract_version": CONTRACT}
    if projects:
        if result["metrics"] != ["dispatched_customers"]:
            raise OpenPlatformError(400, "OPEN_PLATFORM_QUERY_INVALID_SCOPE")
        result["dimensions"] = ["dispatch_project"]
    return result


def employee_query(start, end, filters, metrics, employee_ids):
    people = ids(employee_ids)
    if len(people) > 2000:
        raise OpenPlatformError(400, "OPEN_PLATFORM_QUERY_ANALYTICS_SCOPE_LIMIT")
    body = query(start, end, filters, metrics)
    return {**body, "dimensions": ["employee"], "filters": {**body["filters"], "employee_ids": people}}


def scalar(item, amount=False):
    if not isinstance(item, dict):
        raise invalid()
    if item.get("status") == "unavailable":
        if item.get("value") is not None or item.get("reason") not in REASONS:
            raise invalid()
        raise OpenPlatformError(503, "OPEN_PLATFORM_QUERY_STATS_" + item["reason"].upper())
    value = item.get("value")
    pattern = r"(?:0|[1-9][0-9]*)\.[0-9]{2}" if amount else r"0|[1-9][0-9]*"
    if item.get("status") != "ok" or item.get("reason") is not None or not isinstance(value, str) or len(value) > 22 or not re.fullmatch(pattern, value):
        raise invalid()
    try:
        number = Decimal(value)
        if number > Decimal("9007199254740991") / (100 if amount else 1):
            raise invalid()
        return float(number) if amount else int(number)
    except InvalidOperation:
        raise invalid()


def fact_values(metrics, requested):
    if not isinstance(metrics, dict):
        raise invalid()
    values = {FACTS[key]: scalar(metrics.get(key), key == "deal_gmv_current_channel") for key in requested["metrics"]}
    for small, large in (("valid_customers", "total_customers"), ("new_customer_dispatch_customers", "dispatch_customers"),
                         ("new_customer_dispatch_customers", "total_customers"), ("dispatch_deal_customers", "dispatch_customers"),
                         ("dispatch_deal_customers", "deal_customers"), ("deal_customers", "deal_orders")):
        if small in values and large in values and values[small] > values[large]:
            raise OpenPlatformError(502, "OPEN_PLATFORM_QUERY_STATS_CONFLICT")
    return {**values, "metric_source": "OPEN_PLATFORM_QUERY", "analytics_contract": CONTRACT}


def window(actual, requested):
    if not isinstance(actual, dict) or set(actual) != {"start", "end"} or actual["start"] != requested["start"]:
        raise invalid()
    try:
        end = datetime.fromisoformat(actual["end"])
        expected = datetime.fromisoformat(requested["end"])
        now = beijing_now()
        if end.utcoffset() != BEIJING.utcoffset(None) or end.microsecond or end <= datetime.fromisoformat(actual["start"]):
            raise ValueError()
        if end != expected and not (expected >= now-timedelta(seconds=45) and now-timedelta(seconds=45) <= end <= min(expected, now)):
            raise ValueError()
    except (TypeError, ValueError, OverflowError):
        raise invalid()


def row_window(row, requested, effective):
    """Non-trend totals may omit bucket; the provider still owns the window.

    Never substitute the request period. A present bucket must agree with
    the effective period, including the cutoff for an in-progress day.
    """
    window(effective, requested["period"])
    if "bucket" in row:
        window(row["bucket"], requested["period"])
        if row["bucket"] != effective:
            raise invalid()
    elif "granularity" in requested or requested.get("view", "rows") != "rows":
        raise invalid()


class AnalyticsQueries:
    def __init__(self, statistics):
        self.statistics = statistics  # SAME two statistics slots / quota / deadline.
        self._capability_lock = threading.Lock()
        self._capabilities = None
        self._capabilities_until = 0.0
        self.employee_groups = False
        self.supported_metrics = set()
        self.employee_filters = False
        self.employee_group_metrics = set()
        self.supported_dimensions = set()

    def available(self, deadline):
        """60s capability/permission metadata only. No records or metric results."""
        lock_started = time.monotonic()
        from query_lifecycle import check_cancelled,current_work
        until=min(deadline,time.monotonic()+8);acquired=False
        while time.monotonic()<until:
            check_cancelled()
            if self._capability_lock.acquire(timeout=min(.05,max(0,until-time.monotonic())) if current_work.get() is not None else max(0,until-time.monotonic())):
                acquired=True;break
        record_stage('capabilityWaitMs',(time.monotonic()-lock_started)*1000)
        if not acquired:
            raise OpenPlatformError(503, "OPEN_PLATFORM_QUERY_STATS_BUSY")
        try:
            if self._capabilities_until > time.monotonic():
                return self._capabilities
            employee_groups = False
            self.supported_metrics = set()
            self.employee_filters = False
            self.employee_group_metrics = set()
            self.supported_dimensions = set()
            try:
                with observe_stage('capabilityReadMs'):
                    response = self.statistics._request(PREFIX + "/catalog", {}, deadline)
            except OpenPlatformError as error:
                if error.status not in {403, 404, 501}:
                    raise  # Runtime outage never launches an additional full scan.
                available = False
            else:
                metrics = response.get("metrics")
                if not isinstance(metrics, list) or any(not isinstance(row, dict) or not isinstance(row.get("id"), str) for row in metrics):
                    raise invalid()
                allowed = {row["id"] for row in metrics if row.get("basis_group") == "channel_current"}
                self.supported_metrics = allowed
                self.employee_filters = any(row.get("id")=="first_dispatched_customers" and "employee_ids" in row.get("supported_filters",[]) for row in metrics)
                available = set(FACTS).issubset(allowed)
                declared = {row["id"] for row in metrics if row.get("basis_group") == "channel_current"
                            and isinstance(row.get("supported_filters"), list) and "employee_ids" in row["supported_filters"]}
                dimensions = response.get("dimensions", [])
                self.supported_dimensions = {row['id'] for row in dimensions if isinstance(row,dict) and isinstance(row.get('id'),str)
                    and isinstance(row.get('supported_groups'),list) and 'channel_current' in row['supported_groups']} if isinstance(dimensions,list) else set()
                has_employee_dimension = isinstance(dimensions, list) and any(
                    isinstance(row, dict) and row.get("id") == "employee" and isinstance(row.get("supported_groups"), list) and "channel_current" in row["supported_groups"]
                    for row in dimensions)
                self.employee_group_metrics = declared if has_employee_dimension else set()
                employee_groups = available and set(FACTS).issubset(self.employee_group_metrics)
            self._capabilities = available
            self.employee_groups = employee_groups
            self._capabilities_until = time.monotonic() + 60
            return available
        finally:
            self._capability_lock.release()

    def _meta(self, meta, requested, resolved_count, batch=False, effective=None, *, explicit_batch_scope=False,
              allow_current_snapshot=False):
        if not isinstance(meta,dict):raise invalid()
        expected={'contract_version':CONTRACT,'basis_group':'channel_current','channel_basis':'customer_current','consistency':'source_snapshot'}
        if any((not batch or key in meta) and meta.get(key)!=value for key,value in expected.items()):raise invalid()
        effective_period = effective if batch else meta.get("effective_period")
        window(effective_period, requested['period'])
        filters = requested.get("filters", {})
        channels = filters.get("channel_ids")
        # The documented S01 batch omits this count without employee filters.
        # Trust the provider's whole-batch authorization only for exact explicit
        # channel lists. V2 abbreviated batch metadata may omit counts and
        # employee scope echoes; grouped readers independently verify every
        # requested employee. Present scope evidence must still match exactly.
        omitted_for_explicit_list = (
            (explicit_batch_scope or meta.get("contract_version") == CONTRACT) and batch and "resolved_channel_count" not in meta
            and meta.get("basis_group") == "channel_current" and meta.get("consistency") == "source_snapshot"
            and set(filters) in ({"channel_ids", "include_disabled"}, {"channel_ids", "include_disabled", "employee_ids"}) and filters["include_disabled"] is True
            and isinstance(channels, list) and len(channels) == resolved_count > 0
            and len(set(channels)) == resolved_count
        )
        if not omitted_for_explicit_list and meta.get("resolved_channel_count") != str(resolved_count):
            raise OpenPlatformError(502, "OPEN_PLATFORM_QUERY_STATS_SCOPE_CHANGED")
        if requested.get('filters',{}).get('employee_ids') and self.employee_filters and not (
                omitted_for_explicit_list and 'employee_scope' not in meta):
            employee_scope=meta.get('employee_scope')
            if not isinstance(employee_scope,dict) or employee_scope.get('basis')!='employee_current_channels' or employee_scope.get('dedup')!='channel_union' or employee_scope.get('requested_employees')!=str(len(set(requested['filters']['employee_ids']))):
                raise invalid()
        watermark, complete = meta.get("watermark_status"), meta.get("data_complete_through")
        freshness = {}
        if watermark not in ("known", "unknown", "stopped", "verified_refresh"):
            raise invalid()
        if watermark in ("known", "verified_refresh"):
            try:
                stamp = datetime.fromisoformat(complete)
                if stamp.utcoffset() != BEIJING.utcoffset(None):
                    raise ValueError()
                end = datetime.fromisoformat(effective_period["end"])
                if watermark == "verified_refresh" and stamp < end:
                    now = beijing_now()
                    if not (allow_current_snapshot and end.date() == now.date()
                            and end < datetime.fromisoformat(requested["period"]["end"])
                            and stamp >= datetime.fromisoformat(effective_period["start"])
                            and end - stamp <= timedelta(minutes=10)):
                        raise ValueError()
                    freshness = {"data_as_of": stamp.isoformat(), "current_snapshot": True}
            except (ValueError, TypeError):
                raise invalid()
        elif complete is not None:
            raise invalid()
        for key in ("credential_channel_count", "scope_fingerprint"):
            if key in meta and (not isinstance(meta[key], str) or not meta[key]):
                raise invalid()
        return freshness

    def _facts(self, response, requested, count, batch=False, *, allow_current_snapshot=False):
        if not isinstance(response, dict):
            raise invalid()
        freshness = {}
        if not batch or response.get("meta") is not None:
            freshness = self._meta(response.get("meta"), requested, count, batch=batch, effective=response.get("effective_period"),
                                   allow_current_snapshot=allow_current_snapshot)
        rows, paging = response.get("rows"), response.get("paging")
        if not isinstance(rows, list) or len(rows) != 1 or not isinstance(paging, dict) or "next_page_token" not in paging or paging["next_page_token"] is not None or type(paging.get("row_count")) is not int or paging["row_count"] != 1:
            raise invalid()
        row = rows[0]
        if not isinstance(row, dict) or row.get("dimensions") != {} or not isinstance(row.get("metrics"), dict):
            raise invalid()
        effective = response.get("effective_period") if batch else response.get("meta", {}).get("effective_period")
        row_window(row, requested, effective)
        # Never equate generated_at with source completeness.
        return {**fact_values(row["metrics"], requested), **freshness}

    def _employees(self, response, requested, count, batch=False, *, allow_current_snapshot=False):
        if not isinstance(response, dict):
            raise invalid()
        freshness = {}
        if not batch or response.get("meta") is not None:
            # This counts the explicit OUTER channel scope, not the sum or
            # union of individual employee rows. The rows may overlap.
            freshness = self._meta(response.get("meta"), requested, count, batch=batch, effective=response.get("effective_period"),
                                   allow_current_snapshot=allow_current_snapshot)
        effective = response.get("effective_period") if batch else response.get("meta", {}).get("effective_period")
        window(effective, requested["period"])
        rows, paging = response.get("rows"), response.get("paging")
        people = set(requested["filters"]["employee_ids"])
        if (not isinstance(rows, list) or len(rows) != len(people) or not isinstance(paging, dict)
                or "next_page_token" not in paging or paging["next_page_token"] is not None
                or type(paging.get("row_count")) is not int or paging["row_count"] != len(rows)):
            raise invalid()
        parsed = {}
        for row in rows:
            dimension = row.get("dimensions") if isinstance(row, dict) else None
            employee = dimension.get("employee") if isinstance(dimension, dict) and set(dimension) == {"employee"} else None
            identity = employee.get("employee_id") if isinstance(employee, dict) else None
            if not isinstance(identity, str) or identity not in people or identity in parsed:
                raise OpenPlatformError(502, "OPEN_PLATFORM_QUERY_STATS_SCOPE_CHANGED")
            row_window(row, requested, effective)
            try:
                parsed[identity] = {**fact_values(row.get("metrics"), requested), **freshness}
            except OpenPlatformError as error:
                # One unavailable row is not zero and does not blank siblings.
                parsed[identity] = {"error": {"status": error.status, "detail": error.detail}}
        if set(parsed) != people:
            raise invalid()
        return {"employees": parsed}

    def facts(self, plans, deadline, *, allow_current_snapshot=False):
        return self._plans(plans, deadline, lambda r, q, c, batch=False:
                           self._facts(r, q, c, batch=batch, allow_current_snapshot=allow_current_snapshot),
                           require_current_watermark=allow_current_snapshot)

    def employee_facts(self, plans, deadline):
        return self._plans(plans, deadline, self._employees)

    def mixed_facts(self, plans, deadline, *, allow_current_snapshot=False):
        def parse(response, requested, count, batch=False):
            reader = self._employees if requested.get('dimensions') == ['employee'] else self._facts
            return reader(response, requested, count, batch=batch, allow_current_snapshot=allow_current_snapshot)
        return self._plans(plans, deadline, parse, require_current_watermark=allow_current_snapshot)

    def _plans(self, plans, deadline, parse, *, require_current_watermark=False):
        """Independent scopes, bounded 20-item batches. Never sum distinct windows."""
        results = []
        offset = 0
        today = beijing_now().date().isoformat() if require_current_watermark else None
        while offset < len(plans):
            chunk = []
            for plan in plans[offset:offset + 20]:
                # The v40 batch shape can omit per-item metadata for C01–C10.
                # Use the single response for open-period cards to get their cutoff.
                period = plan[0]["period"]
                needs_watermark = today is not None and period["start"][:10] <= today < period["end"][:10]
                if needs_watermark and chunk:
                    break
                candidate = chunk + [plan]
                body = {"queries": [{"key": str(offset + i), "query": p[0]} for i, p in enumerate(candidate)]}
                if len(json.dumps(body, separators=(",", ":")).encode()) > MAX_BODY_BYTES:
                    break
                chunk = candidate
                if needs_watermark:
                    break
            if not chunk:
                raise OpenPlatformError(400, "OPEN_PLATFORM_QUERY_INVALID_SCOPE")
            try:
                if len(chunk) == 1:
                    requested, count = chunk[0]
                    response = self.statistics._request(PREFIX + "/query", requested, deadline)
                    with observe_stage('responseParseMs'):
                        loaded = [parse(response, requested, count)]
                else:
                    response = self.statistics._request(PREFIX + "/query/batch", {"queries": [
                        {"key": str(offset + i), "query": p[0]} for i, p in enumerate(chunk)]}, deadline)
                    rows = response.get("results")
                    keys = [str(offset + i) for i in range(len(chunk))]
                    if not isinstance(rows, list) or len(rows) != len(keys):
                        raise invalid()
                    by_key = {}
                    for item in rows:
                        if not isinstance(item, dict) or item.get("key") not in keys or item["key"] in by_key:
                            raise invalid()
                        by_key[item["key"]] = item
                    loaded = []
                    for key, (requested, count) in zip(keys, chunk):
                        item = by_key[key]
                        try:
                            if item.get("error") is not None or item.get("status") not in {"ok", "success"}:
                                error = item.get("error")
                                if (requested.get("granularity") == "day" and isinstance(error,dict)
                                        and error.get("code") == "invalid_argument"):
                                    raise OpenPlatformError(400, "OPEN_PLATFORM_QUERY_STATS_DAY_NOT_SUPPORTED")
                                if isinstance(error, dict) and error.get("gateway_detail") == "OPEN_PLATFORM_QUERY_STATS_INVALID_RESPONSE":
                                    raise invalid()
                                raise OpenPlatformError(503, "OPEN_PLATFORM_QUERY_STATS_SOURCE_UNAVAILABLE")
                            # Batch items document their own window. Prefer per-item
                            # meta; common tracking fields may live on the envelope.
                            window(item.get("effective_period"), requested["period"])
                            # v23's batch contract promises per-key rows/paging/window,
                            # not the single-query meta fields on every item. Never
                            # manufacture a watermark or a resolved count to fill it.
                            common = response.get("meta")
                            if common is not None and (not isinstance(common, dict) or common.get("contract_version") != CONTRACT):
                                raise invalid()
                            with observe_stage('responseParseMs'):
                                loaded.append(parse(item, requested, count, batch=True))
                        except OpenPlatformError as error:
                            loaded.append({"error": {"status": error.status, "detail": error.detail}})
                results.extend(loaded)
            except OpenPlatformError as error:
                results.extend({"error": {"status": error.status, "detail": error.detail}} for _ in chunk)
            offset += len(chunk)
        return results

    def distribution(self, requested, count, deadline):
        rows, seen_tokens, seen_projects = [], set(), set()
        first_meta = None
        body = dict(requested)
        while True:
            response = self.statistics._request(PREFIX + "/query", body, deadline)
            self._meta(response.get("meta"), requested, count)
            meta = response["meta"]
            stamp = tuple(meta.get(k) for k in ("effective_period", "scope_fingerprint", "credential_channel_count"))
            if first_meta is not None and stamp != first_meta:
                raise OpenPlatformError(502, "OPEN_PLATFORM_QUERY_STATS_SCOPE_CHANGED")
            first_meta = stamp
            page, paging = response.get("rows"), response.get("paging")
            if not isinstance(page, list) or not isinstance(paging, dict) or "next_page_token" not in paging or type(paging.get("row_count")) is not int or paging["row_count"] != len(page):
                raise invalid()
            for row in page:
                project = row.get("dimensions", {}).get("dispatch_project") if isinstance(row, dict) else None
                if not isinstance(project, dict) or type(project.get("unmarked")) is not bool:
                    raise invalid()
                row_window(row, requested, meta.get("effective_period"))
                unmarked = project["unmarked"]
                identity = "unmarked" if unmarked else project.get("project_id")
                name = "未标记项目" if unmarked else project.get("project_name")
                if not unmarked:
                    ids([identity])
                tenant_identity = (project.get("tenant_id"), identity)
                if tenant_identity in seen_projects or not isinstance(name, str) or not name.strip():
                    raise invalid()
                seen_projects.add(tenant_identity)
                value = scalar(row.get("metrics", {}).get("dispatched_customers"))
                rows.append({"project_id": identity, "tenant_id": project.get("tenant_id"), "name": name, "dispatch_customers": value})
            token = paging.get("next_page_token")
            if token is None:
                return rows
            if not isinstance(token, str) or not token or token in seen_tokens or len(seen_tokens) >= 199:
                raise invalid()
            seen_tokens.add(token)
            body = {**requested, "page_token": token}
