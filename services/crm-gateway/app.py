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
from contextvars import ContextVar
from datetime import date, datetime
from functools import lru_cache
from typing import Any, Optional

from fastapi import FastAPI, Header, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from legacy_mirror import CrmMirror
from metric_aggregation import Metrics
from open_platform import OpenPlatformClient, OpenPlatformError, safe_sync_error_code
from direct_query import DirectQueries, direct_queries_enabled
from customer_quality_query import QUALITY_FIELDS, QUALITY_PROFILE
from search_query import CURRENT_SNAPSHOT_OPERATIONS, DEAL_FILING_PROFILE, SearchQueries
from search_source import DEAL_FILING_MEASURES
from query_scheduler import query_priority, query_request_id, PRIORITIES
from query_lifecycle import registry
from analytics_query import FACTS, FACT_PROFILES, DISPATCH_GOAL_PROFILE, MEMBER_PROGRESS_RATE_PROFILE, MEMBER_PROGRESS_RATE_MEASURES


app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
# Uvicorn configures this logger at INFO and routes it to the container log.
# A custom logger inherits Python's WARNING root level and silently drops timing events.
_timing_logger = logging.getLogger("uvicorn.error")
_request_id_context: ContextVar[str | None] = ContextVar("workbench_request_id", default=None)


@app.middleware("http")
async def request_timing_middleware(request, call_next):
    route = request.url.path
    if not route.startswith("/v1/") or route == '/v1/cancel':
        return await call_next(request)
    supplied_id = request.headers.get("x-request-id", "")
    request_id = supplied_id if re.fullmatch(r"[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}", supplied_id) else str(uuid.uuid4())
    context_token = _request_id_context.set(request_id)
    priority = request.headers.get('x-workbench-query-priority', 'interactive')
    priority_token = query_priority.set(priority if priority in PRIORITIES else 'interactive')
    query_id_token = query_request_id.set(request_id)
    started_at = time.perf_counter()
    status = 500
    try:
        work_id=request.headers.get('x-workbench-work-id','')
        if not re.fullmatch(r'[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}',work_id):work_id=str(uuid.uuid4())
        raw_budget=request.headers.get('x-workbench-budget-ms','40000')
        budget=min(40,max(.001,int(raw_budget)/1000)) if re.fullmatch(r'[0-9]{1,6}',raw_budget) else 40
        with registry.register(work_id,budget):
            response = await call_next(request)
        status = response.status_code
        response.headers["X-Request-ID"] = request_id
        return response
    except OpenPlatformError as error:
        status=error.status
        return JSONResponse(status_code=status,content={'detail':safe_sync_error_code(error)},headers={'X-Request-ID':request_id})
    finally:
        _timing_logger.info(json.dumps({
            "event": "crm_gateway_request_timing",
            "requestId": request_id,
            "method": request.method,
            "route": '/v1/facts-batch/{profile}' if route.startswith('/v1/facts-batch/') else route,
            "status": status,
            "durationMs": round((time.perf_counter() - started_at) * 1000, 1),
        }, separators=(",", ":")))
        _request_id_context.reset(context_token)
        query_priority.reset(priority_token)
        query_request_id.reset(query_id_token)

ALLOWED_MEASURES = {"total_customers", "valid_customers", "dispatch_customers", "new_customer_dispatch_customers", "dispatch_organizations", "deal_customers", "deal_organizations", "deal_amount"}
ALLOWED_FILTERS = {"month", "date", "date_from", "date_to", "crm_employee_ids", "brand"}
REFRESH_SECONDS = max(60, int(os.environ.get("OPEN_PLATFORM_REFRESH_SECONDS", "300")))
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
    allow_current_snapshot: bool = False


class BatchQuery(BaseModel):
    queries: list[Query]


class DeepDiveQuery(BaseModel):
    month: Optional[str] = None
    date: Optional[str] = None
    date_from: Optional[str] = None
    date_to: Optional[str] = None
    brand: str = "ZHENYAN"
    crm_employee_ids: list[str] = []
    include_organizations: bool = True


class RecentDealsQuery(BaseModel):
    month: str
    crm_employee_ids: list[str] = []
    limit: int = 8
    brand: str = "ZHENYAN"


class EmployeeQuery(BaseModel):
    crm_employee_ids: list[str]


class CancelQuery(BaseModel):
    work_id: str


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


@app.post('/v1/cancel')
async def cancel_work(body:CancelQuery,authorization:Optional[str]=Header(default=None)):
    authorize(authorization)
    if not re.fullmatch(r'[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}',body.work_id):raise HTTPException(400,'invalid work id')
    registry.cancel(body.work_id)
    return {'accepted':True}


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
def _legacy_mirror() -> CrmMirror:
    return CrmMirror(OpenPlatformClient())


def mirror() -> CrmMirror:
    if direct_queries_enabled():
        raise OpenPlatformError(503, "OPEN_PLATFORM_QUERY_REQUIRED")
    return _legacy_mirror()


@lru_cache(maxsize=1)
def direct_queries() -> DirectQueries | SearchQueries:
    # Existing /search APIs are the default. Never require a proposed provider
    # aggregate endpoint simply because direct mode was selected.
    if os.environ.get("OPEN_PLATFORM_DIRECT_QUERY_PATH", "").strip():
        return DirectQueries.configured()
    return SearchQueries.configured()


def _background_sync_cycle(source: CrmMirror, sync_run_id: str | None = None) -> bool:
    """Give current data priority, then advance one bounded history step."""
    run_id = sync_run_id or uuid.uuid4().hex
    if source.meta("bootstrap_status") != "COMPLETE":
        source.bootstrap(sync_run_id=run_id)
        return True
    if source.meta("customer_index_status") != "COMPLETE":
        source.sync_customer_index(sync_run_id=run_id)
        # Current events may have changed while the index was catching up.
        source.sync_incremental(sync_run_id=run_id)
        return True
    if source.incremental_age_seconds() is None or source.incremental_age_seconds() >= REFRESH_SECONDS:
        source.sync_incremental(sync_run_id=run_id)
        return True
    if source.meta("history_status") != "COMPLETE":
        source.sync_history(sync_run_id=run_id)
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
        sync_run_id = uuid.uuid4().hex
        try:
            source = mirror()
            did_work = _background_sync_cycle(source, sync_run_id)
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
                "runId": sync_run_id,
                "outcome": outcome,
                "durationMs": round((time.perf_counter() - started_at) * 1000, 1),
            }, separators=(",", ":")))
        _sync_worker_stop.wait(5)


@app.on_event("startup")
def start_sync_worker() -> None:
    global _sync_worker
    if direct_queries_enabled():
        return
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
    # HTTP requests never start a competing object-mirror scan. Most values
    # come from local ledgers; a configured OA-authoritative headline may make
    # its own coalesced provider request on a cold summary-cache key.
    return Metrics(source)


@app.get("/health")
def health() -> dict[str, str]:
    try:
        if direct_queries_enabled():
            direct_queries()
            return {"status": "configured", "source": "OPEN_PLATFORM_SEARCH" if isinstance(direct_queries(), SearchQueries) else "OPEN_PLATFORM_QUERY"}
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
        if error.detail in {"OPEN_PLATFORM_NOT_CONFIGURED", "OPEN_PLATFORM_QUERY_NOT_CONFIGURED"}:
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
        if direct_queries_enabled():
            return direct_queries().employees(body.crm_employee_ids)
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
    if len(values) != len(body.filters):
        raise HTTPException(400, "duplicate filters")
    start, end = query_range(values)
    employee_ids = values.get("crm_employee_ids", "").split(",") if values.get("crm_employee_ids") else []
    if any(not employee_id.isdigit() for employee_id in employee_ids):
        raise HTTPException(400, "invalid crm employee ids")
    try:
        if direct_queries_enabled():
            reader = direct_queries()
            if body.allow_current_snapshot and isinstance(reader, SearchQueries):
                scope = DirectQueries.scope(start, end, values.get("brand", "ZHENYAN"), employee_ids)
                item = reader.summaries([{**scope, "allow_current_snapshot": True}])[0]
                if "error" in item:
                    raise OpenPlatformError(item["error"]["status"], item["error"]["detail"])
                return item
            return {"rows": [reader.summary(start, end, values.get("brand", "ZHENYAN"), employee_ids)]}
        return {"rows": [data(start).summary(start, end, values.get("brand", "ZHENYAN"), employee_ids, _request_id_context.get())]}
    except Exception as error:
        raise to_http(error)


def _query_batch(body: BatchQuery, authorization: str | None, historical: bool = False, leads_only: bool = False, profile: str | None = None) -> dict[str, Any]:
    authorize(authorization)
    if not 1 <= len(body.queries) <= 100:
        raise HTTPException(400, "invalid batch size")
    special_measures = {
        DEAL_FILING_PROFILE: DEAL_FILING_MEASURES,
        DISPATCH_GOAL_PROFILE: {'first_dispatch_customers'},
        MEMBER_PROGRESS_RATE_PROFILE: MEMBER_PROGRESS_RATE_MEASURES,
        QUALITY_PROFILE: set(QUALITY_FIELDS),
    }
    if profile in FACT_PROFILES:
        allowed_measures = {FACTS[field] for field in FACT_PROFILES[profile]}
    else:
        allowed_measures = special_measures.get(profile, {'valid_customers'} if leads_only else ALLOWED_MEASURES)
    scopes = []
    for item in body.queries:
        if item.version != "1.0" or item.dimensions or item.limit != 1 or set(item.measures) != allowed_measures:
            raise HTTPException(400, "unsupported query shape")
        if any(value.op != "eq" or value.field not in ALLOWED_FILTERS for value in item.filters):
            raise HTTPException(400, "unsupported filters")
        values = {value.field: value.value for value in item.filters}
        if len(values) != len(item.filters):
            raise HTTPException(400, "duplicate filters")
        start, end = query_range(values)
        ids = values.get("crm_employee_ids", "").split(",") if values.get("crm_employee_ids") else []
        try:
            scope = DirectQueries.scope(start, end, values.get("brand", "ZHENYAN"), ids)
            if item.allow_current_snapshot and not historical and not leads_only and (profile or "summary") in CURRENT_SNAPSHOT_OPERATIONS:
                scope["allow_current_snapshot"] = True
            scopes.append(scope)
        except Exception as error:
            raise to_http(error)
    try:
        if profile in {DEAL_FILING_PROFILE, QUALITY_PROFILE}:
            reader = direct_queries() if direct_queries_enabled() else None
            if isinstance(reader, SearchQueries):
                return {"results": reader.projected_summaries(scopes, profile)}
            raise OpenPlatformError(503, "OPEN_PLATFORM_QUERY_REQUIRED")
        if direct_queries_enabled():
            reader = direct_queries()
            if profile and isinstance(reader, SearchQueries):
                return {"results": reader.projected_summaries(scopes, profile)}
            if leads_only and isinstance(reader, SearchQueries):
                return {"results": reader.lead_summaries(scopes)}
            results = reader.summaries(scopes, historical)
            if leads_only or profile:
                # Existing explicit aggregate contract, not a guessed new
                # external operation. This compatibility path still reads all.
                results = [{"rows": [{key: value for key, value in item["rows"][0].items()
                           if key in allowed_measures | {"metric_source", "data_as_of", "warning"}}]}
                           if "rows" in item else item for item in results]
            return {"results": results}
        # Explicit rollback mode only. No new mirror source is introduced.
        metrics = Metrics(mirror())
        results = []
        for scope in scopes:
            try:
                if historical:
                    metrics.source.require_history_ready(scope["date_from"], scope["date_to"])
                    value = metrics.historical_summary(scope["date_from"], scope["date_to"], scope["brand"], scope["crm_employee_ids"])
                else:
                    metrics.source.require_ready(scope["date_from"])
                    value = metrics.summary(scope["date_from"], scope["date_to"], scope["brand"], scope["crm_employee_ids"], _request_id_context.get())
                if leads_only or profile:
                    value = {key: entry for key, entry in value.items()
                             if key in allowed_measures | {"metric_source", "data_as_of", "warning"}}
                results.append({"rows": [value]})
            except Exception as error:
                failure = to_http(error)
                results.append({"error": {"status": failure.status_code, "detail": failure.detail}})
        return {"results": results}
    except Exception as error:
        raise to_http(error)


@app.post("/v1/query-batch")
def query_batch(body: BatchQuery, authorization: Optional[str] = Header(default=None)) -> dict[str, Any]:
    return _query_batch(body, authorization)


@app.post("/v1/lead-summary-batch")
def lead_summary_batch(body: BatchQuery, authorization: Optional[str] = Header(default=None)) -> dict[str, Any]:
    return _query_batch(body, authorization, leads_only=True)


@app.post("/v1/historical-summary-batch")
def historical_summary_batch(body: BatchQuery, authorization: Optional[str] = Header(default=None)) -> dict[str, Any]:
    return _query_batch(body, authorization, True)


@app.post("/v1/member-progress-batch")
def member_progress_batch(body: BatchQuery, authorization: Optional[str] = Header(default=None)) -> dict[str, Any]:
    return _query_batch(body, authorization, profile="member_progress")


@app.post("/v1/customer-count-batch")
def customer_count_batch(body: BatchQuery, authorization: Optional[str] = Header(default=None)) -> dict[str, Any]:
    return _query_batch(body, authorization, profile="customer_count")


@app.post('/v1/facts-batch/{profile}')
def facts_batch(profile:str,body:BatchQuery,authorization:Optional[str]=Header(default=None)):
    authorize(authorization)
    if profile not in set(FACT_PROFILES)|{DISPATCH_GOAL_PROFILE, DEAL_FILING_PROFILE, MEMBER_PROGRESS_RATE_PROFILE, QUALITY_PROFILE}:raise HTTPException(400,'unsupported facts profile')
    return _query_batch(body,authorization,profile=profile)


@app.post("/v1/historical-value-batch")
def historical_value_batch(body: BatchQuery, authorization: Optional[str] = Header(default=None)) -> dict[str, Any]:
    return _query_batch(body, authorization, historical=True, profile="historical_value")


@app.post("/v1/historical-summary")
def historical_summary(body: HistoricalSummaryQuery, authorization: Optional[str] = Header(default=None)) -> dict[str, Any]:
    authorize(authorization)
    if any(not str(value).isdigit() for value in body.crm_employee_ids):
        raise HTTPException(400, "invalid crm employee ids")
    start, end = query_range({"date_from": body.date_from, "date_to": body.date_to})
    try:
        if direct_queries_enabled():
            return {"rows": [direct_queries().historical_summary(start, end, body.brand, body.crm_employee_ids)]}
        source = mirror()
        source.require_history_ready(start, end)
        return {"rows": [Metrics(source).historical_summary(start, end, body.brand, body.crm_employee_ids)]}
    except Exception as error:
        raise to_http(error)


@app.post("/v1/dispatch-projects")
def dispatch_projects(body: DeepDiveQuery, authorization: Optional[str] = Header(default=None)) -> dict[str, Any]:
    authorize(authorization)
    if any(not str(value).isdigit() for value in body.crm_employee_ids):
        raise HTTPException(400, "invalid crm employee ids")
    start, end = query_range({key: value for key, value in {"month": body.month, "date": body.date, "date_from": body.date_from, "date_to": body.date_to}.items() if value})
    try:
        if direct_queries_enabled():
            return direct_queries().dispatch_projects(start, end, body.brand, body.crm_employee_ids)
        return data(start).deep_dive(start, end, body.brand, body.crm_employee_ids, dispatch_only=True)
    except Exception as error:
        raise to_http(error)


@app.post('/v1/dispatch-cities')
def dispatch_cities(body: DeepDiveQuery, authorization: Optional[str] = Header(default=None)):
    authorize(authorization)
    start, end = query_range(body.model_dump(exclude_none=True))
    try:
        reader = direct_queries() if direct_queries_enabled() else None
        if not isinstance(reader, SearchQueries):
            raise OpenPlatformError(503, 'OPEN_PLATFORM_QUERY_DISPATCH_CITY_UNAVAILABLE')
        return reader.dispatch_cities(start, end, body.brand, body.crm_employee_ids)
    except Exception as error:
        raise to_http(error)


@app.post('/v1/dispatch-project-counts')
def dispatch_project_counts(body:DeepDiveQuery,authorization:Optional[str]=Header(default=None)):
    authorize(authorization)
    start,end=query_range({key:value for key,value in {'month':body.month,'date':body.date,'date_from':body.date_from,'date_to':body.date_to}.items() if value})
    try:
        reader=direct_queries() if direct_queries_enabled() else None
        if not isinstance(reader,SearchQueries):raise OpenPlatformError(503,'OPEN_PLATFORM_QUERY_PROJECT_COUNTS_UNAVAILABLE')
        return reader.dispatch_project_counts(start,end,body.brand,body.crm_employee_ids)
    except Exception as error:raise to_http(error)


@app.post('/v1/dispatch-cities-batch')
def dispatch_cities_batch(items: list[DeepDiveQuery], authorization: Optional[str] = Header(default=None), include_total: bool = True):
    authorize(authorization)
    if not 1 <= len(items) <= 10 or any(not item.crm_employee_ids for item in items):
        raise HTTPException(400, 'invalid batch scope')
    try:
        reader = direct_queries() if direct_queries_enabled() else None
        if not isinstance(reader, SearchQueries):
            raise OpenPlatformError(503, 'OPEN_PLATFORM_QUERY_DISPATCH_CITY_UNAVAILABLE')
        scopes = [reader.scope(*query_range(item.model_dump(exclude_none=True)), item.brand, item.crm_employee_ids)
                  for item in items]
        return {'results': reader.dispatch_city_batches(scopes, include_total=include_total)}
    except Exception as error:
        raise to_http(error)


@app.post('/v1/dispatch-project-counts-batch')
def dispatch_project_counts_batch(items: list[DeepDiveQuery], authorization: Optional[str]=Header(default=None), cycle_only: bool=False, include_cycle_projects: bool=False):
    authorize(authorization)
    if not 1 <= len(items) <= 10:
        raise HTTPException(400, "invalid batch size")
    try:
        reader=direct_queries() if direct_queries_enabled() else None
        if not isinstance(reader,SearchQueries):
            raise OpenPlatformError(503,'OPEN_PLATFORM_QUERY_PROJECT_COUNTS_UNAVAILABLE')
        scopes=[]
        for item in items:
            start,end=query_range({key:value for key,value in {'date_from':item.date_from,'date_to':item.date_to}.items() if value})
            if not item.crm_employee_ids and not cycle_only:
                raise OpenPlatformError(400,'OPEN_PLATFORM_QUERY_INVALID_SCOPE')
            scopes.append(reader.scope(start,end,item.brand,item.crm_employee_ids))
        return {'results':reader.dispatch_project_count_batches(scopes,cycle_only=cycle_only,
                                                               include_cycle_projects=cycle_only and include_cycle_projects)}
    except Exception as error:
        raise to_http(error)

@app.post("/v1/dispatch-distribution")
def dispatch_distribution(body: DeepDiveQuery, authorization: Optional[str] = Header(default=None)) -> dict[str, Any]:
    authorize(authorization)
    if any(not str(value).isdigit() for value in body.crm_employee_ids):
        raise HTTPException(400, "invalid crm employee ids")
    start, end = query_range({key: value for key, value in {"month": body.month, "date": body.date, "date_from": body.date_from, "date_to": body.date_to}.items() if value})
    try:
        if direct_queries_enabled():
            reader = direct_queries()
            if isinstance(reader, SearchQueries):
                return reader.dispatch_distribution(start, end, body.brand, body.crm_employee_ids)
            full = reader.deep_dive(start, end, body.brand, body.crm_employee_ids)
        else:
            full = data(start).deep_dive(start, end, body.brand, body.crm_employee_ids)
        projects = [{key: row[key] for key in ("name", "dispatch_customers", "share")} for row in full["dispatch_projects"]]
        return {"dispatch_projects": projects, "dispatch_customers": sum(row["dispatch_customers"] for row in projects),
                "new_customer_dispatch_customers": full["new_customer_dispatch_customers"], **({"warning": full["warning"]} if full.get("warning") else {})}
    except Exception as error:
        raise to_http(error)


@app.post("/v1/deep-dive")
def deep_dive(body: DeepDiveQuery, authorization: Optional[str] = Header(default=None)) -> dict[str, Any]:
    authorize(authorization)
    if any(not str(value).isdigit() for value in body.crm_employee_ids):
        raise HTTPException(400, "invalid crm employee ids")
    start, end = query_range({key: value for key, value in {"month": body.month, "date": body.date, "date_from": body.date_from, "date_to": body.date_to}.items() if value})
    try:
        if direct_queries_enabled():
            reader = direct_queries()
            if not body.include_organizations and isinstance(reader, SearchQueries):
                return reader.sales_analysis(start, end, body.brand, body.crm_employee_ids)
            return reader.deep_dive(start, end, body.brand, body.crm_employee_ids)
        return data(start).deep_dive(start, end, body.brand, body.crm_employee_ids, include_organizations=body.include_organizations)
    except Exception as error:
        raise to_http(error)


@app.post("/v1/recent-deals")
def recent_deals(body: RecentDealsQuery, authorization: Optional[str] = Header(default=None)) -> dict[str, Any]:
    authorize(authorization)
    if any(not str(value).isdigit() for value in body.crm_employee_ids):
        raise HTTPException(400, "invalid crm employee ids")
    try:
        start, _ = month_range(body.month)
        if direct_queries_enabled():
            _, end = month_range(body.month)
            return direct_queries().recent_deals(start, end, body.brand, body.crm_employee_ids, min(20, max(1, body.limit)))
        return {"deals": data(start).recent_deals(body.month, body.brand, body.crm_employee_ids, min(20, max(1, body.limit)))}
    except Exception as error:
        raise to_http(error)
