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
import time
import uuid
from calendar import monthrange
from datetime import date, datetime
from functools import lru_cache
from typing import Any, Optional

from fastapi import FastAPI, Header, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from open_platform import OpenPlatformError, safe_provider_error_code
from direct_query import DirectQueries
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


@app.middleware("http")
async def request_timing_middleware(request, call_next):
    route = request.url.path
    if not route.startswith("/v1/") or route == '/v1/cancel':
        return await call_next(request)
    supplied_id = request.headers.get("x-request-id", "")
    request_id = supplied_id if re.fullmatch(r"[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}", supplied_id) else str(uuid.uuid4())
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
        return JSONResponse(status_code=status,content={'detail':safe_provider_error_code(error)},headers={'X-Request-ID':request_id})
    finally:
        _timing_logger.info(json.dumps({
            "event": "crm_gateway_request_timing",
            "requestId": request_id,
            "method": request.method,
            "route": '/v1/facts-batch/{profile}' if route.startswith('/v1/facts-batch/') else route,
            "status": status,
            "durationMs": round((time.perf_counter() - started_at) * 1000, 1),
        }, separators=(",", ":")))
        query_priority.reset(priority_token)
        query_request_id.reset(query_id_token)

ALLOWED_MEASURES = {"total_customers", "valid_customers", "dispatch_customers", "new_customer_dispatch_customers", "dispatch_organizations", "deal_customers", "deal_organizations", "deal_amount"}
ALLOWED_FILTERS = {"month", "date", "date_from", "date_to", "crm_employee_ids", "brand"}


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
def direct_queries() -> DirectQueries | SearchQueries:
    if os.environ.get("OPEN_PLATFORM_READ_MODE", "direct") != "direct":
        raise OpenPlatformError(503, "OPEN_PLATFORM_QUERY_NOT_CONFIGURED")
    if os.environ.get("OPEN_PLATFORM_DIRECT_QUERY_PATH", "").strip():
        return DirectQueries.configured()
    return SearchQueries.configured()


@app.get("/health")
def health() -> dict[str, str]:
    try:
        reader = direct_queries()
        return {"status": "configured", "source": "OPEN_PLATFORM_SEARCH" if isinstance(reader, SearchQueries) else "OPEN_PLATFORM_QUERY"}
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
        return direct_queries().employees(body.crm_employee_ids)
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
        reader = direct_queries()
        if body.allow_current_snapshot and isinstance(reader, SearchQueries):
            scope = DirectQueries.scope(start, end, values.get("brand", "ZHENYAN"), employee_ids)
            item = reader.summaries([{**scope, "allow_current_snapshot": True}])[0]
            if "error" in item:
                raise OpenPlatformError(item["error"]["status"], item["error"]["detail"])
            return item
        return {"rows": [reader.summary(start, end, values.get("brand", "ZHENYAN"), employee_ids)]}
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
        reader = direct_queries()
        if isinstance(reader, SearchQueries):
            if profile:
                return {"results": reader.projected_summaries(scopes, profile)}
            if leads_only:
                return {"results": reader.lead_summaries(scopes)}
        elif profile in {DEAL_FILING_PROFILE, QUALITY_PROFILE}:
            raise OpenPlatformError(503, "OPEN_PLATFORM_QUERY_REQUIRED")
        results = reader.summaries(scopes, historical)
        if leads_only or profile:
            results = [{"rows": [{key: value for key, value in item["rows"][0].items()
                       if key in allowed_measures | {"metric_source", "data_as_of", "warning"}}]}
                       if "rows" in item else item for item in results]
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
        return {"rows": [direct_queries().historical_summary(start, end, body.brand, body.crm_employee_ids)]}
    except Exception as error:
        raise to_http(error)


@app.post("/v1/dispatch-projects")
def dispatch_projects(body: DeepDiveQuery, authorization: Optional[str] = Header(default=None)) -> dict[str, Any]:
    authorize(authorization)
    if any(not str(value).isdigit() for value in body.crm_employee_ids):
        raise HTTPException(400, "invalid crm employee ids")
    start, end = query_range({key: value for key, value in {"month": body.month, "date": body.date, "date_from": body.date_from, "date_to": body.date_to}.items() if value})
    try:
        return direct_queries().dispatch_projects(start, end, body.brand, body.crm_employee_ids)
    except Exception as error:
        raise to_http(error)


@app.post('/v1/dispatch-cities')
def dispatch_cities(body: DeepDiveQuery, authorization: Optional[str] = Header(default=None)):
    authorize(authorization)
    start, end = query_range(body.model_dump(exclude_none=True))
    try:
        reader = direct_queries()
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
        reader=direct_queries()
        if not isinstance(reader,SearchQueries):raise OpenPlatformError(503,'OPEN_PLATFORM_QUERY_PROJECT_COUNTS_UNAVAILABLE')
        return reader.dispatch_project_counts(start,end,body.brand,body.crm_employee_ids)
    except Exception as error:raise to_http(error)


@app.post('/v1/dispatch-cities-batch')
def dispatch_cities_batch(items: list[DeepDiveQuery], authorization: Optional[str] = Header(default=None), include_total: bool = True):
    authorize(authorization)
    if not 1 <= len(items) <= 10 or any(not item.crm_employee_ids for item in items):
        raise HTTPException(400, 'invalid batch scope')
    try:
        reader = direct_queries()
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
        reader=direct_queries()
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
        reader = direct_queries()
        if isinstance(reader, SearchQueries):
            return reader.dispatch_distribution(start, end, body.brand, body.crm_employee_ids)
        full = reader.deep_dive(start, end, body.brand, body.crm_employee_ids)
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
        reader = direct_queries()
        if not body.include_organizations and isinstance(reader, SearchQueries):
            return reader.sales_analysis(start, end, body.brand, body.crm_employee_ids)
        return reader.deep_dive(start, end, body.brand, body.crm_employee_ids)
    except Exception as error:
        raise to_http(error)


@app.post("/v1/recent-deals")
def recent_deals(body: RecentDealsQuery, authorization: Optional[str] = Header(default=None)) -> dict[str, Any]:
    authorize(authorization)
    if any(not str(value).isdigit() for value in body.crm_employee_ids):
        raise HTTPException(400, "invalid crm employee ids")
    try:
        start, end = month_range(body.month)
        return direct_queries().recent_deals(start, end, body.brand, body.crm_employee_ids, min(20, max(1, body.limit)))
    except Exception as error:
        raise to_http(error)
