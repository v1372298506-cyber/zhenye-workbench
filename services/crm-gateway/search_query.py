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
from datetime import date
from typing import Any

from direct_query import DirectQueries
from metric_aggregation import Metrics
from search_source import SearchSource
from customer_quality_query import QUALITY_PROFILE, quality_distributions, quality_with_prefetch, recover_quality_totals
from query_scheduler import QueryScheduler, query_priority, query_request_id
from query_observation import observe_source, record_source_wait, record_stage, source_timings, stage_timings
from open_platform import OpenPlatformClient, OpenPlatformError, OpenPlatformSettings, beijing_now
from statistics_query import StatisticsQueries, count_query
from monthly_pipeline import prefetch_summary
from scope_pipeline import prefetch_scope_dictionaries
from analytics_query import AnalyticsQueries, FACTS, FACT_PROFILES, MEMBER_PROGRESS_RATE_PROFILE, MEMBER_PROGRESS_RATE_FIELDS, MAX_ANALYTICS_CHANNEL_IDS, query as analytics_query, employee_query
from query_lifecycle import check_cancelled, remaining_budget
import dispatch_rate
import analytics_addons

_logger = logging.getLogger("uvicorn.error")
DEAL_FILING_PROFILE = "deal_filing_breakdown"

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
                            return quality_with_prefetch(self, scopes, owners, plans, queried, all_brand_channels,
                                                               metrics, source, results, deadline)
                recover_quality_totals(self, plans, queried, all_brand_channels, metrics, deadline)
                return quality_distributions(scopes, owners, queried, source, results)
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
