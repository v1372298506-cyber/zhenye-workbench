import hmac
import json
import runpy
import asyncio
from calendar import monthrange
from datetime import datetime, timedelta, timezone
from os import environ
from threading import BoundedSemaphore
from time import sleep
from urllib.request import Request, urlopen

import clickhouse_connect
import pymysql
from fastapi import FastAPI, Header, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

# The CRM ClickHouse cluster occasionally rejects bursts with code 745.  Keep a
# small number of expensive report reads in flight, then retry only that
# transient overload instead of surfacing a raw 500 to workbench users.
CRM_READ_SLOTS = BoundedSemaphore(3)


@app.middleware("http")
async def limit_crm_read_burst(request, call_next):
    # 读 ClickHouse 的端点必须逐个登记在这里。按路径白名单判断而不是按前缀，
    # 是为了避免新端点被前缀规则意外放进保护范围外——漏登记会直接绕过 3 并发槽，
    # 全历史扫描类端点（如 forecast-lifetime）漏登记尤其危险。
    if request.url.path not in {
        "/v1/query", "/v1/deep-dive", "/v1/recent-deals", "/v1/employees",
        "/v1/forecast-cohorts", "/v1/forecast-pool", "/v1/forecast-channels", "/v1/forecast-cities",
        "/v1/forecast-actual", "/v1/forecast-lifetime",
    }:
        return await call_next(request)
    acquired = await asyncio.to_thread(CRM_READ_SLOTS.acquire, True, 12)
    if not acquired:
        return JSONResponse({"detail": "CRM_BUSY_RETRY"}, status_code=503)
    try:
        return await call_next(request)
    finally:
        CRM_READ_SLOTS.release()

ALLOWED_MEASURES = {"total_customers", "valid_customers", "dispatch_customers", "new_customer_dispatch_customers", "deal_customers", "deal_amount"}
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


class DeepDiveQuery(BaseModel):
    month: str | None = None
    date: str | None = None
    date_from: str | None = None
    date_to: str | None = None
    brand: str = "ZHENYAN"
    crm_employee_ids: list[str] = []


class RecentDealsQuery(BaseModel):
    month: str
    crm_employee_ids: list[str] = []
    limit: int = 8


class EmployeeQuery(BaseModel):
    crm_employee_ids: list[str]


class ForecastCohortsQuery(BaseModel):
    brand: str = "ZHENYAN"
    base_month: str
    crm_employee_ids: list[str] = []
    data_cutoff_month: str | None = None


class ForecastPoolQuery(BaseModel):
    brand: str = "ZHENYAN"
    as_of_month: str
    crm_employee_ids: list[str] = []
    data_cutoff_month: str | None = None


class ForecastChannelsQuery(BaseModel):
    brand: str = "ZHENYAN"
    base_month: str
    limit: int = 10


class ForecastCitiesQuery(BaseModel):
    brand: str = "ZHENYAN"
    base_month: str
    limit: int = 10


class ForecastActualQuery(BaseModel):
    brand: str = "ZHENYAN"
    base_month: str
    crm_employee_ids: list[str] = []


class ForecastLifetimeQuery(BaseModel):
    """全周期项目产值：不按预测月拆分，只回答「派到某个项目的人最终值多少钱」。

    与 forecast-cohorts 的区别：cohorts 按 lag 拆出第 1、2 月的成交率与客单价，
    供正向预测使用；lifetime 把每个客户的**全部**成交额合起来算人均产值，
    供「该派哪些项目」的决策地图使用。两者口径不同，不可互相替代。
    """
    brand: str = "ZHENYAN"
    crm_employee_ids: list[str] = []
    data_cutoff_month: str | None = None


def authorize(value: str | None):
    expected = environ.get("CRM_GATEWAY_TOKEN", "")
    actual = (value or "").removeprefix("Bearer ")
    if not expected or not hmac.compare_digest(expected, actual):
        raise HTTPException(401, "unauthorized")


def month_range(value: str):
    try:
        start = datetime.strptime(value, "%Y-%m")
    except ValueError as exc:
        raise HTTPException(400, "invalid month") from exc
    end = start.replace(day=monthrange(start.year, start.month)[1], hour=23, minute=59, second=59)
    return start - timedelta(hours=8), end - timedelta(hours=8)


def brand_condition(brand: str):
    conditions = {
        "ZHENYAN": "channel_name LIKE '%帧颜%'",
        "YEMEI": "(channel_name LIKE '%野美%' OR channel_name LIKE '%智美星翰%')",
        "ALL": "(channel_name LIKE '%帧颜%' OR channel_name LIKE '%野美%' OR channel_name LIKE '%智美星翰%')",
    }
    if brand not in conditions:
        raise HTTPException(400, "invalid brand")
    return conditions[brand]


# The forecast endpoints must read the same calendar window the CRM reports do:
# the ClickHouse server runs in Asia/Shanghai and stores local wall-clock time, so
# the month bounds are passed through unchanged.  (parse_range/month_range shift by
# -8h for the operational dashboards; that shift moves the window off the calendar
# month here and under-counts, so it is deliberately not reused.)
def local_month_start(value: str):
    try:
        return datetime.strptime(value, "%Y-%m")
    except ValueError as exc:
        raise HTTPException(400, "invalid month") from exc


def month_span(value: str):
    start = local_month_start(value)
    return start, start.replace(day=monthrange(start.year, start.month)[1], hour=23, minute=59, second=59)


def month_key(value: str, offset: int):
    start = local_month_start(value)
    index = start.year * 12 + (start.month - 1) + offset
    return f"{index // 12:04d}-{index % 12 + 1:02d}"


def last_complete_month():
    """The newest calendar month that has fully finished, in CRM local time."""
    today = datetime.now(timezone.utc) + timedelta(hours=8)
    index = today.year * 12 + (today.month - 1) - 1
    return f"{index // 12:04d}-{index % 12 + 1:02d}"


def forecast_scope(employee_ids: list[int]):
    """Resolve the optional employee filter into per-table channel predicates.

    Returns (channel_ids, customer_filter, deal_filter, unavailable).  `unavailable`
    is True when the caller asked for employees that own no CRM channel at all,
    which the existing endpoints report as a named empty result rather than 0s.
    """
    if any(not str(value).isdigit() for value in employee_ids):
        raise HTTPException(400, "invalid crm employee ids")
    channel_ids = employee_channel_ids([int(value) for value in employee_ids]) if employee_ids else []
    if employee_ids and not channel_ids:
        return [], "", "", True
    if not employee_ids:
        return [], "", "", False
    bound = "channel_id IN {channel_ids:Array(UInt64)} AND channel_id IN (SELECT id FROM brand_channels)"
    return channel_ids, f" AND c.{bound}", f" AND dc.{bound}", False


def query_range(values: dict[str, str]):
    if "date_from" in values or "date_to" in values:
        if not values.get("date_from") or not values.get("date_to"):
            raise HTTPException(400, "date_from and date_to are both required")
        try:
            start = datetime.strptime(values["date_from"], "%Y-%m-%d")
            end = datetime.strptime(values["date_to"], "%Y-%m-%d").replace(hour=23, minute=59, second=59)
        except ValueError as exc:
            raise HTTPException(400, "invalid date range") from exc
        if end < start:
            raise HTTPException(400, "invalid date range")
        return start - timedelta(hours=8), end - timedelta(hours=8)
    if "date" in values:
        try:
            start = datetime.strptime(values["date"], "%Y-%m-%d")
        except ValueError as exc:
            raise HTTPException(400, "invalid date") from exc
        return start - timedelta(hours=8), start.replace(hour=23, minute=59, second=59) - timedelta(hours=8)
    if "month" in values:
        return month_range(values["month"])
    raise HTTPException(400, "month or date is required")


def client():
    config = runpy.run_path("/run/secrets/crm_settings.py")
    return clickhouse_connect.get_client(
        host=config["CLICKHOUSE_HOST"],
        port=int(config["CLICKHOUSE_PORT"]),
        username=config["CLICKHOUSE_USER"],
        password=config["CLICKHOUSE_PASSWORD"],
        database=config["CLICKHOUSE_DATABASE"],
        connect_timeout=5,
        send_receive_timeout=20,
    )


def clickhouse_query(sql: str, parameters: dict | None = None):
    for attempt in range(3):
        try:
            return client().query(sql, parameters=parameters)
        except Exception as exc:
            overloaded = "Code: 745" in str(exc) or "SERVER_OVERLOADED" in str(exc)
            if not overloaded or attempt == 2:
                raise
            sleep(0.4 * (attempt + 1))


def employee_channel_ids(employee_ids: list[int]):
    config = runpy.run_path("/run/secrets/crm_settings.py")
    connection = pymysql.connect(
        host=config["MYSQL_HOST"], port=int(config["MYSQL_PORT"]),
        user=config["MYSQL_USER"], password=config["MYSQL_PASSWORD"],
        database=config["MYSQL_DATABASE"], charset=config.get("MYSQL_CHARSET", "utf8mb4"),
        connect_timeout=5, read_timeout=10,
    )
    try:
        placeholders = ",".join(["%s"] * len(employee_ids))
        with connection.cursor() as cursor:
            cursor.execute(f"""
                SELECT DISTINCT channel_id FROM channel_manager
                WHERE tenant_id = 1 AND del_flag = 0 AND user_id IN ({placeholders})
            """, employee_ids)
            return [int(row[0]) for row in cursor.fetchall()]
    finally:
        connection.close()


def brand_channel_ids(brand: str):
    conditions = {
        "ZHENYAN": "channel_name LIKE '%帧颜%'",
        "YEMEI": "(channel_name LIKE '%野美%' OR channel_name LIKE '%智美星翰%')",
        "ALL": "(channel_name LIKE '%帧颜%' OR channel_name LIKE '%野美%' OR channel_name LIKE '%智美星翰%')",
    }
    rows = clickhouse_query(
        f"SELECT DISTINCT id FROM ods.channel WHERE del_flag = 0 AND {conditions[brand]}"
    ).result_rows
    return [int(row[0]) for row in rows]


def official_channel_summary(start: datetime, end: datetime, channel_ids: list[int]):
    token = environ.get("CRM_REPORT_TOKEN", "")
    url = environ.get("CRM_REPORT_URL", "")
    if not token or not url:
        return None
    local_start, local_end = start + timedelta(hours=8), end + timedelta(hours=8)
    payload = json.dumps({
        "channelIdList": [str(value) for value in channel_ids],
        "startLocalDateTime": local_start.strftime("%Y-%m-%d %H:%M:%S"),
        "endLocalDateTime": local_end.strftime("%Y-%m-%d %H:%M:%S"),
    }).encode()
    request = Request(url, data=payload, method="POST", headers={
        "Authorization": token,
        "Tenantid": "1",
        "Content-Type": "application/json",
        "Accept": "application/json",
        "X-Frontend-Version": '{"webOaVersion":"web_taoxi_1.4.31.6"}',
    })
    with urlopen(request, timeout=20) as response:
        result = json.load(response)
    if result.get("code") != 200 or not isinstance(result.get("data"), dict):
        raise RuntimeError(f"CRM official summary failed: {result.get('code')}")
    return result["data"]


@app.post("/v1/employees")
def employees(body: EmployeeQuery, authorization: str | None = Header(default=None)):
    authorize(authorization)
    if not body.crm_employee_ids or any(not str(value).isdigit() for value in body.crm_employee_ids):
        raise HTTPException(400, "invalid crm employee ids")
    employee_ids = [int(value) for value in body.crm_employee_ids]
    config = runpy.run_path("/run/secrets/crm_settings.py")
    connection = pymysql.connect(
        host=config["MYSQL_HOST"], port=int(config["MYSQL_PORT"]),
        user=config["MYSQL_USER"], password=config["MYSQL_PASSWORD"],
        database=config["MYSQL_DATABASE"], charset=config.get("MYSQL_CHARSET", "utf8mb4"),
        connect_timeout=5, read_timeout=10,
    )
    try:
        placeholders = ",".join(["%s"] * len(employee_ids))
        with connection.cursor() as cursor:
            cursor.execute(f"""
                SELECT id, create_time FROM sys_user
                WHERE id IN ({placeholders}) AND del_flag = 0
            """, employee_ids)
            return {"employees": [{"crm_employee_id": str(row[0]), "created_at": row[1].date().isoformat()} for row in cursor.fetchall()]}
    finally:
        connection.close()


@app.get("/health")
def health():
    return {"status": "ok"}


@app.post("/v1/query")
def query(body: Query, authorization: str | None = Header(default=None)):
    authorize(authorization)
    if body.version != "1.0" or body.dimensions or body.limit != 1:
        raise HTTPException(400, "unsupported query shape")
    if set(body.measures) != ALLOWED_MEASURES:
        raise HTTPException(400, "unsupported measures")
    if any(item.op != "eq" or item.field not in ALLOWED_FILTERS for item in body.filters):
        raise HTTPException(400, "unsupported filters")
    values = {item.field: item.value for item in body.filters}
    start, end = query_range(values)
    employee_value = values.get("crm_employee_ids")
    employee_ids: list[int] = []
    if employee_value:
        parts = employee_value.split(",")
        if not parts or any(not part.isdigit() for part in parts):
            raise HTTPException(400, "invalid crm employee ids")
        employee_ids = [int(part) for part in parts]
    channel_ids = employee_channel_ids(employee_ids) if employee_ids else []
    if employee_ids and not channel_ids:
        return {"rows": [{
            "total_customers": 0, "valid_customers": 0, "dispatch_customers": 0, "new_customer_dispatch_customers": 0,
            "deal_customers": 0, "deal_amount": 0, "deal_orders": 0, "dispatch_deal_customers": 0,
            "warning": "CRM员工ID尚未关联任何渠道",
        }]}
    brand = values.get("brand", "ZHENYAN")
    if brand not in {"ALL", "ZHENYAN", "YEMEI"}:
        raise HTTPException(400, "invalid brand")
    brand_ids = brand_channel_ids(brand)
    scoped_channel_ids = sorted(set(channel_ids).intersection(brand_ids)) if employee_ids else brand_ids
    if not scoped_channel_ids:
        return {"rows": [{
            "total_customers": 0, "valid_customers": 0, "dispatch_customers": 0, "new_customer_dispatch_customers": 0,
            "deal_customers": 0, "deal_amount": 0,
        }]}
    official = official_channel_summary(start, end, scoped_channel_ids)
    params = {"start": start, "end": end, "channel_ids": channel_ids, "brand": brand}
    channel_filter = "channel_id IN {channel_ids:Array(UInt64)} AND channel_id IN (SELECT id FROM brand_channels)" if employee_ids else "channel_id IN (SELECT id FROM brand_channels)"
    customer_channel_filter = "c.channel_id IN {channel_ids:Array(UInt64)} AND c.channel_id IN (SELECT id FROM brand_channels)" if employee_ids else "c.channel_id IN (SELECT id FROM brand_channels)"
    sql = """
    WITH brand_channels AS (
      SELECT id FROM ods.channel
      WHERE del_flag = 0 AND (
        ({brand:String}='ZHENYAN' AND channel_name LIKE '%帧颜%') OR
        ({brand:String}='YEMEI' AND (channel_name LIKE '%野美%' OR channel_name LIKE '%智美星翰%')) OR
        ({brand:String}='ALL' AND (channel_name LIKE '%帧颜%' OR channel_name LIKE '%野美%' OR channel_name LIKE '%智美星翰%'))
      )
    ),
    customer_metrics AS (
      SELECT uniqExact(id) AS total_customers, uniqExactIf(id, customer_type != 6) AS valid_customers
      FROM ods.customer
      WHERE tenant_id = 1 AND del_flag = 0 AND __CHANNEL_FILTER__
        AND create_time >= {start:DateTime} AND create_time <= {end:DateTime}
    ),
    dispatch_metrics AS (
      SELECT countDistinct(d.customer_id) AS dispatch_customers
      FROM ods.customer_dispatch d
      INNER JOIN ods.customer c ON c.id = d.customer_id
      WHERE d.tenant_id = 1 AND d.del_flag = 0 AND c.tenant_id = 1 AND c.del_flag = 0 AND __CUSTOMER_CHANNEL_FILTER__
        AND d.create_time >= {start:DateTime} AND d.create_time <= {end:DateTime}
    ),
    new_customer_dispatch_metrics AS (
      SELECT countDistinct(d.customer_id) AS new_customer_dispatch_customers
      FROM ods.customer_dispatch d
      INNER JOIN ods.customer c ON c.id = d.customer_id
      WHERE d.tenant_id = 1 AND d.del_flag = 0 AND c.tenant_id = 1 AND c.del_flag = 0 AND __CUSTOMER_CHANNEL_FILTER__
        AND c.create_time >= {start:DateTime} AND c.create_time <= {end:DateTime}
        AND d.create_time >= {start:DateTime} AND d.create_time <= {end:DateTime}
    ),
    deal_metrics AS (
      SELECT countDistinct(d.customer_id) AS deal_customers, sum(d.amount) AS deal_amount,
        countDistinct(d.id) AS deal_orders,
        uniqExactIf(d.customer_id, d.customer_id IN (SELECT customer_id FROM ods.customer_dispatch
          WHERE tenant_id=1 AND del_flag=0 AND create_time >= {start:DateTime} AND create_time <= {end:DateTime})) AS dispatch_deal_customers
      FROM ods.customer_deal d
      INNER JOIN ods.customer c ON c.id = d.customer_id
      WHERE d.tenant_id = 1 AND d.del_flag = 0 AND d.deal_status != 2 AND d.transaction_type != 0
        AND c.del_flag = 0 AND c.customer_type != 6 AND __CUSTOMER_CHANNEL_FILTER__
        AND d.create_time >= {start:DateTime} AND d.create_time <= {end:DateTime}
    )
    SELECT total_customers, valid_customers, dispatch_customers, new_customer_dispatch_customers, deal_customers, deal_amount, deal_orders, dispatch_deal_customers
    FROM customer_metrics CROSS JOIN dispatch_metrics CROSS JOIN new_customer_dispatch_metrics CROSS JOIN deal_metrics
    """.replace("__CHANNEL_FILTER__", channel_filter).replace("__CUSTOMER_CHANNEL_FILTER__", customer_channel_filter)
    result = clickhouse_query(sql, parameters=params)
    row = result.first_row or (0, 0, 0, 0, 0, 0, 0, 0)
    return {"rows": [{
        "total_customers": int(official.get("numberOfCustomers") or 0) if official else int(row[0] or 0),
        "valid_customers": int(official.get("numberOfValidCustomers") or 0) if official else int(row[1] or 0),
        "dispatch_customers": int(official.get("numberOfCustomersDispatched") or 0) if official else int(row[2] or 0),
        "new_customer_dispatch_customers": int(row[3] or 0),
        "deal_customers": int(row[4] or 0),
        "deal_amount": float(official.get("amountOfOrdersCreated") or 0) if official else float(row[5] or 0),
        "deal_orders": int(row[6] or 0),
        "dispatch_deal_customers": int(row[7] or 0),
    }]}


@app.post("/v1/deep-dive")
def deep_dive(body: DeepDiveQuery, authorization: str | None = Header(default=None)):
    authorize(authorization)
    start, end = query_range({key: value for key, value in {"month": body.month, "date": body.date, "date_from": body.date_from, "date_to": body.date_to}.items() if value})
    if body.brand not in {"ALL", "ZHENYAN", "YEMEI"}:
        raise HTTPException(400, "invalid brand")
    if any(not str(value).isdigit() for value in body.crm_employee_ids):
        raise HTTPException(400, "invalid crm employee ids")
    employee_ids = [int(value) for value in body.crm_employee_ids]
    channel_ids = employee_channel_ids(employee_ids) if employee_ids else []
    if employee_ids and not channel_ids:
        return {"deal_orders": 0, "deal_customers": 0, "gmv": 0, "average_order_value": 0, "new_customer_dispatch_customers": 0, "dispatch_projects": [], "deal_projects": []}
    params = {"start": start, "end": end, "brand": body.brand, "channel_ids": channel_ids}
    channel_filter = "c.channel_id IN {channel_ids:Array(UInt64)} AND c.channel_id IN (SELECT id FROM brand_channels)" if employee_ids else "c.channel_id IN (SELECT id FROM brand_channels)"
    deal_channel_filter = "dc.channel_id IN {channel_ids:Array(UInt64)} AND dc.channel_id IN (SELECT id FROM brand_channels)" if employee_ids else "dc.channel_id IN (SELECT id FROM brand_channels)"
    common = f"""
    WITH brand_channels AS (
      SELECT id FROM ods.channel WHERE del_flag=0 AND (
        ({{brand:String}}='ZHENYAN' AND channel_name LIKE '%帧颜%') OR
        ({{brand:String}}='YEMEI' AND (channel_name LIKE '%野美%' OR channel_name LIKE '%智美星翰%')) OR
        ({{brand:String}}='ALL' AND (channel_name LIKE '%帧颜%' OR channel_name LIKE '%野美%' OR channel_name LIKE '%智美星翰%'))
      )
    ), scoped_customers AS (
      SELECT c.id AS customer_id,c.create_time AS customer_created_at
      FROM ods.customer c WHERE c.tenant_id=1 AND c.del_flag=0 AND {channel_filter}
    ), dispatch_rows AS (
      SELECT d.customer_id AS customer_id,c.customer_created_at AS customer_created_at,d.id AS dispatch_id, d.create_time AS dispatch_time, di.id AS item_id,
        if(di.data_type=0,p.project_name,if(di.data_type=1,pt.type_name,'未标记项目')) project_name
      FROM ods.customer_dispatch d
      INNER JOIN scoped_customers c ON c.customer_id=d.customer_id
      LEFT JOIN ods.dispatch_item di ON di.dispatch_id=d.id AND di.tenant_id=1 AND di.del_flag=0
      LEFT JOIN ods.project p ON di.data_type=0 AND di.data_id=p.id AND p.tenant_id=1 AND p.del_flag=0
      LEFT JOIN ods.project_type pt ON di.data_type=1 AND di.data_id=pt.id AND pt.tenant_id=1 AND pt.del_flag=0
      WHERE d.tenant_id=1 AND d.del_flag=0
        AND d.create_time >= {{start:DateTime}} AND d.create_time <= {{end:DateTime}}
    ), first_dispatch AS (
      SELECT customer_id,min(customer_created_at) customer_created_at,
        argMin(project_name,tuple(dispatch_time,dispatch_id,item_id)) dispatch_project
      FROM dispatch_rows GROUP BY customer_id
    ), valid_deals AS (
      SELECT de.id AS deal_id,de.customer_id AS customer_id,toFloat64(de.amount) AS amount,
        if(linked.dispatch_id=0 OR de.deal_date IS NULL OR toDate(de.deal_date)<toDate(linked.dispatch_time),
          CAST(NULL AS Nullable(Int64)),dateDiff('day',toDate(linked.dispatch_time),toDate(de.deal_date))) AS cycle_days
      FROM ods.customer_deal de INNER JOIN ods.customer dc ON dc.id=de.customer_id
      LEFT JOIN (SELECT id AS dispatch_id,min(create_time) AS dispatch_time FROM ods.customer_dispatch
        WHERE tenant_id=1 AND del_flag=0 GROUP BY id) linked ON linked.dispatch_id=de.dispatch_id
      WHERE de.tenant_id=1 AND de.del_flag=0 AND de.deal_status!=2 AND de.transaction_type!=0
        AND dc.tenant_id=1 AND dc.del_flag=0 AND dc.customer_type!=6 AND __DEAL_CHANNEL_FILTER__
        AND de.create_time >= {{start:DateTime}} AND de.create_time <= {{end:DateTime}}
    )
    """.replace("__DEAL_CHANNEL_FILTER__", deal_channel_filter)
    overview = clickhouse_query(common + """SELECT uniqExact(deal_id),uniqExact(customer_id),sum(amount),
      avg(cycle_days),count(cycle_days),countIf(cycle_days<=7),countIf(cycle_days>7 AND cycle_days<=30),countIf(cycle_days>30)
      FROM valid_deals""", parameters=params).first_row or (0,0,0,None,0,0,0,0)
    project_rows = clickhouse_query(common + """
      SELECT fd.dispatch_project,uniqExact(fd.customer_id) dispatch_customers,
        uniqExactIf(vd.customer_id,vd.deal_id!=0) deal_customers,uniqExactIf(vd.deal_id,vd.deal_id!=0) deal_orders,sum(vd.amount) gmv,
        avgIf(vd.cycle_days,vd.deal_id!=0),countIf(vd.deal_id!=0 AND vd.cycle_days IS NOT NULL)
      FROM first_dispatch fd LEFT JOIN valid_deals vd ON vd.customer_id=fd.customer_id
      GROUP BY fd.dispatch_project ORDER BY dispatch_customers DESC
    """, parameters=params).result_rows
    total_dispatch = sum(int(row[1] or 0) for row in project_rows)
    new_customer_dispatch = clickhouse_query(common + """
      SELECT uniqExactIf(customer_id,customer_created_at >= {start:DateTime} AND customer_created_at <= {end:DateTime})
      FROM first_dispatch
    """, parameters=params).first_row or (0,)
    dispatch_projects = [{"name":str(row[0] or "未标记项目"),"dispatch_customers":int(row[1] or 0),"share":round(int(row[1] or 0)/total_dispatch*100,2) if total_dispatch else 0,"deal_customers":int(row[2] or 0),"deal_orders":int(row[3] or 0),"gmv":float(row[4] or 0),"cycle_days":round(float(row[5]),1) if row[6] else None,"cycle_samples":int(row[6])} for row in project_rows]
    deal_rows = clickhouse_query(common + """
      , project_orders AS (
      SELECT if(di.data_type=0,p.project_name,if(di.data_type=1,pt.type_name,'未标记项目')) deal_project,
        vd.deal_id AS deal_id,vd.customer_id AS customer_id,any(vd.cycle_days) cycle_days,sum(toFloat64(di.amount)) gmv
      FROM valid_deals vd
      INNER JOIN ods.customer_deal_item di ON di.deal_id=vd.deal_id AND di.tenant_id=1 AND di.del_flag=0
      LEFT JOIN ods.project p ON di.data_type=0 AND di.data_id=p.id AND p.tenant_id=1 AND p.del_flag=0
      LEFT JOIN ods.project_type pt ON di.data_type=1 AND di.data_id=pt.id AND pt.tenant_id=1 AND pt.del_flag=0
      GROUP BY deal_project,vd.deal_id,vd.customer_id
      ) SELECT deal_project,uniqExact(deal_id),uniqExact(customer_id),sum(gmv),avg(cycle_days),count(cycle_days)
      FROM project_orders GROUP BY deal_project ORDER BY uniqExact(deal_id) DESC
    """, parameters=params).result_rows
    orders, customers, gmv = int(overview[0] or 0), int(overview[1] or 0), float(overview[2] or 0)
    return {"deal_orders":orders,"deal_customers":customers,"gmv":gmv,"average_order_value":round(gmv/orders,2) if orders else 0,
      "cycle_days":round(float(overview[3]),1) if overview[4] else None,"cycle_samples":int(overview[4]),
      "cycle_buckets":[int(overview[5]),int(overview[6]),int(overview[7])],
      "new_customer_dispatch_customers":int(new_customer_dispatch[0] or 0),
      "dispatch_projects":dispatch_projects,
      "deal_projects":[{"name":str(row[0] or "未标记项目"),"deal_orders":int(row[1] or 0),"deal_customers":int(row[2] or 0),"gmv":float(row[3] or 0),"cycle_days":round(float(row[4]),1) if row[5] else None,"cycle_samples":int(row[5])} for row in deal_rows]}


@app.post("/v1/recent-deals")
def recent_deals(body: RecentDealsQuery, authorization: str | None = Header(default=None)):
    authorize(authorization)
    start, end = month_range(body.month)
    if any(not str(value).isdigit() for value in body.crm_employee_ids):
        raise HTTPException(400, "invalid crm employee ids")
    employee_ids = [int(value) for value in body.crm_employee_ids]
    channel_ids = employee_channel_ids(employee_ids) if employee_ids else []
    if employee_ids and not channel_ids:
        return {"deals": []}
    limit = min(20, max(1, int(body.limit)))
    params = {"start": start, "end": end, "brand": "%帧颜%", "channel_ids": channel_ids, "limit": limit}
    channel_filter = "c.channel_id IN {channel_ids:Array(UInt64)}" if employee_ids else "c.channel_id IN (SELECT id FROM brand_channels)"
    sql = f"""
    WITH brand_channels AS (
      SELECT id FROM ods.channel WHERE del_flag=0 AND enable_flag=1 AND channel_name LIKE {{brand:String}}
    ), scoped_customers AS (
      SELECT c.id AS customer_id FROM ods.customer c
      WHERE c.tenant_id=1 AND c.del_flag=0 AND {channel_filter}
        AND c.create_time >= {{start:DateTime}} AND c.create_time <= {{end:DateTime}}
    )
    SELECT de.id deal_id,toFloat64(de.amount) amount,de.create_time deal_created_at,de.deal_date deal_date,
      any(ifNull(o.org_name,'未知机构')) organization,
      arrayStringConcat(arraySort(groupUniqArray(if(di.data_type=0,p.project_name,if(di.data_type=1,pt.type_name,'未标记项目')))),'、') projects,
      greatest(0,dateDiff('day',toDate(min(d.create_time)),toDate(de.deal_date))) cycle_days
    FROM ods.customer_deal de
    INNER JOIN scoped_customers sc ON sc.customer_id=de.customer_id
    LEFT JOIN ods.customer_dispatch d ON d.id=de.dispatch_id AND d.tenant_id=1 AND d.del_flag=0
    LEFT JOIN ods.organization o ON o.id=de.org_id AND o.del_flag=0
    LEFT JOIN ods.customer_deal_item di ON di.deal_id=de.id AND di.tenant_id=1 AND di.del_flag=0
    LEFT JOIN ods.project p ON di.data_type=0 AND di.data_id=p.id AND p.tenant_id=1 AND p.del_flag=0
    LEFT JOIN ods.project_type pt ON di.data_type=1 AND di.data_id=pt.id AND pt.tenant_id=1 AND pt.del_flag=0
    WHERE de.tenant_id=1 AND de.del_flag=0 AND de.deal_status!=2 AND de.transaction_type!=0
    GROUP BY de.id,de.amount,de.create_time,de.deal_date
    ORDER BY de.create_time DESC,de.id DESC LIMIT {{limit:UInt32}}
    """
    rows = clickhouse_query(sql, parameters=params).result_rows
    return {"deals": [{"id":str(row[0]),"amount":float(row[1] or 0),"createdAt":row[2].isoformat(),"dealDate":str(row[3]),"organization":str(row[4] or "未知机构"),"projects":str(row[5] or "未标记项目"),"cycleDays":int(row[6] or 0)} for row in rows]}


# ── Sales forecast aggregation ────────────────────────────────────────────────
# Cohort tracking for docs/sales-forecast-v2.md.  Everything below is read-only.
# Brand isolation is enforced by brand_channels inside each query; a request never
# mixes the two brands.  All money figures are expectations built from historical
# cohorts, and every rate/average can be recomputed from the sample sizes returned.

FORECAST_LAGS = (1, 2)
FORECAST_CHANNELS_MAX = 20
# Mirrors the workbench snapshot layer's SAMPLE_THRESHOLDS: a project whose pooled history is
# thinner than this cannot carry its own rate/ticket, and the caller needs to know how many
# projects that affects - otherwise a coverage gap reads as model error.
FORECAST_SAMPLE_MIN_MATURE = 30
FORECAST_SAMPLE_MIN_FIRST = 3
FORECAST_POOL_BANDS = ("0-30", "31-60", "61-90", "91-180", "181-365", "365+")

# Shared queue pipeline, on the attribution validated against production.  A cohort is one
# dispatch month; every (customer x cohort) pair is its own sample, so a customer who was
# dispatched in March and again in July contributes to both queues (spec 3.3: each deal is
# filed under the single queue it belongs to).
# `scoped`/`valid_deals` are brand-scoped; the optional employee filter adds the owning
# channels of the requested CRM employees (never widens the brand scope).
FORECAST_COHORT_COMMON = """
WITH brand_channels AS (
    SELECT id FROM ods.channel WHERE del_flag = 0 AND __BRAND__
),
scoped AS (
    SELECT c.id AS customer_id
    FROM ods.customer c
    WHERE c.tenant_id = 1 AND c.del_flag = 0
      AND c.channel_id IN (SELECT id FROM brand_channels)__SCOPED_FILTER__
),
cohort_dispatch AS (
    SELECT d.customer_id AS customer_id, d.id AS dispatch_id, d.create_time AS dispatch_time,
           toStartOfMonth(d.create_time) AS cohort_month, di.id AS item_id,
           if(di.data_type = 0, p.project_name,
              if(di.data_type = 1, pt.type_name, '未标记项目')) AS project
    FROM ods.customer_dispatch d
    INNER JOIN scoped s ON s.customer_id = d.customer_id
    LEFT JOIN ods.dispatch_item di
           ON di.dispatch_id = d.id AND di.tenant_id = 1 AND di.del_flag = 0
    LEFT JOIN ods.project p
           ON di.data_type = 0 AND di.data_id = p.id AND p.tenant_id = 1 AND p.del_flag = 0
    LEFT JOIN ods.project_type pt
           ON di.data_type = 1 AND di.data_id = pt.id AND pt.tenant_id = 1 AND pt.del_flag = 0
    WHERE d.tenant_id = 1 AND d.del_flag = 0
      AND d.create_time <= {scan_end:DateTime}
),
first_dispatch AS (
    SELECT customer_id, cohort_month,
           min(dispatch_time) AS dispatched_at,
           argMin(project, tuple(dispatch_time, dispatch_id, item_id)) AS project
    FROM cohort_dispatch
    GROUP BY customer_id, cohort_month
),
valid_deals AS (
    SELECT de.customer_id AS customer_id, de.create_time AS dealt_at,
           toFloat64(de.amount) AS amount,
           if(de.deal_type = 1, 1, 0) AS is_repeat
    FROM ods.customer_deal de
    INNER JOIN ods.customer dc ON dc.id = de.customer_id
    WHERE de.tenant_id = 1 AND de.del_flag = 0
      AND de.deal_status != 2 AND de.transaction_type != 0
      AND de.amount > 0
      AND dc.tenant_id = 1 AND dc.del_flag = 0 AND dc.customer_type != 6
      AND dc.channel_id IN (SELECT id FROM brand_channels)__DEAL_FILTER__
      AND de.create_time <= {cutoff_end:DateTime}
),
first_deal AS (
    SELECT f.customer_id AS customer_id, f.cohort_month AS cohort_month, f.project AS project,
           min(v.dealt_at) AS dealt_at,
           argMin(v.amount, v.dealt_at) AS amount,
           argMin(v.is_repeat, v.dealt_at) AS is_repeat
    FROM first_dispatch f
    INNER JOIN valid_deals v ON v.customer_id = f.customer_id AND v.dealt_at > f.dispatched_at
    GROUP BY f.customer_id, f.cohort_month, f.project
)
"""

# 全周期项目产值。与 FORECAST_COHORT_COMMON 的两处关键差异：
#
# 1. first_dispatch 不按 cohort_month 分组：一个客户只有一个「首次派单项目」，
#    客户因此在项目之间互斥，各项目客户数之和等于实际派单客户总数，不重复计数。
# 2. 成交额用客户全部有效成交的合计，不拆 lag、不区分首购复购 —— 这里要回答的是
#    「这个人最终值多少钱」，而不是「第几个月成交」。
#
# 注意不要在这个口径下按「被派到过」分组客户：一个客户被派到多个项目时，
# 其成交额会在多个项目各记一次，实测会让总额虚增约 35%（帧颜 4,335 万被算成 5,860 万）。
FORECAST_LIFETIME_COMMON = """
WITH brand_channels AS (
    SELECT id FROM ods.channel WHERE del_flag = 0 AND __BRAND__
),
scoped AS (
    SELECT c.id AS customer_id
    FROM ods.customer c
    WHERE c.tenant_id = 1 AND c.del_flag = 0
      AND c.channel_id IN (SELECT id FROM brand_channels)__SCOPED_FILTER__
),
cohort_dispatch AS (
    SELECT d.customer_id AS customer_id, d.id AS dispatch_id, d.create_time AS dispatch_time,
           di.id AS item_id,
           if(di.data_type = 0, p.project_name,
              if(di.data_type = 1, pt.type_name, '未标记项目')) AS project
    FROM ods.customer_dispatch d
    INNER JOIN scoped s ON s.customer_id = d.customer_id
    LEFT JOIN ods.dispatch_item di
           ON di.dispatch_id = d.id AND di.tenant_id = 1 AND di.del_flag = 0
    LEFT JOIN ods.project p
           ON di.data_type = 0 AND di.data_id = p.id AND p.tenant_id = 1 AND p.del_flag = 0
    LEFT JOIN ods.project_type pt
           ON di.data_type = 1 AND di.data_id = pt.id AND pt.tenant_id = 1 AND pt.del_flag = 0
    WHERE d.tenant_id = 1 AND d.del_flag = 0
      AND d.create_time <= {cutoff_end:DateTime}
),
first_dispatch AS (
    SELECT customer_id,
           min(dispatch_time) AS dispatched_at,
           argMin(project, tuple(dispatch_time, dispatch_id, item_id)) AS project
    FROM cohort_dispatch
    GROUP BY customer_id
),
valid_deals AS (
    SELECT de.customer_id AS customer_id, toFloat64(de.amount) AS amount
    FROM ods.customer_deal de
    INNER JOIN ods.customer dc ON dc.id = de.customer_id
    WHERE de.tenant_id = 1 AND de.del_flag = 0
      AND de.deal_status != 2 AND de.transaction_type != 0
      AND de.amount > 0
      AND dc.tenant_id = 1 AND dc.del_flag = 0 AND dc.customer_type != 6
      AND dc.channel_id IN (SELECT id FROM brand_channels)__DEAL_FILTER__
      AND de.create_time <= {cutoff_end:DateTime}
),
customer_deal AS (
    SELECT customer_id, sum(amount) AS amount, count() AS orders
    FROM valid_deals
    GROUP BY customer_id
)
"""


def forecast_cohort_sql(brand: str, scoped_filter: str, deal_filter: str):
    return (FORECAST_COHORT_COMMON
            .replace("__BRAND__", brand_condition(brand))
            .replace("__SCOPED_FILTER__", scoped_filter)
            .replace("__DEAL_FILTER__", deal_filter))


def lag_maturity_month(cutoff_month: str, lag: int):
    """Newest cohort that has fully walked through lag N: M + N <= cutoff, as a Date."""
    return local_month_start(month_key(cutoff_month, -lag)).date()


def resolve_cutoff_month(value: str | None):
    """Data cutoff for a forecast read: default the last complete month, or an explicit one.

    Backtesting passes a cutoff aligned with its base month so the parameters cannot see a
    cohort whose lag outcome lands inside the window being predicted.  A later cutoff than
    the server's own is rejected outright rather than trimmed: silently substituting a
    different month would let the caller believe a future cutoff had been honoured.
    """
    default = last_complete_month()
    if not value:
        return default
    normalized = month_key(value, 0)
    if normalized > default:
        raise HTTPException(400, "data_cutoff_month cannot be later than the last complete month")
    return normalized


def money(value):
    """Round a summed amount back to cents.

    ClickHouse sums Float64 in parallel, so the same query can come back as 5019898.29 one
    call and 5019898.290000001 the next.  Amounts are Decimal(14,2) in the CRM, so cents are
    exact and rounding removes that noise - otherwise two identical snapshot runs would look
    different and a cache or a "did this change?" comparison would flap.
    """
    return round(float(value or 0), 2)


def share_breakdown(counts: list[int], digits: int = 4):
    """Shares of a whole that add up to exactly 1, rounded by largest remainder.

    The page reallocates dispatch volume with these shares, so plain rounding is not
    enough: 3 projects at a third each would come back as 0.9999.
    """
    total = sum(counts)
    if not total:
        return [0.0 for _ in counts]
    scale = 10 ** digits
    exact = [count / total * scale for count in counts]
    units = [int(value) for value in exact]
    leftover = scale - sum(units)
    order = sorted(range(len(counts)), key=lambda index: (-(exact[index] - units[index]), index))
    for index in order[:leftover]:
        units[index] += 1
    return [unit / scale for unit in units]


@app.post("/v1/forecast-cohorts")
def forecast_cohorts(body: ForecastCohortsQuery, authorization: str | None = Header(default=None)):
    authorize(authorization)
    brand_condition(body.brand)
    cutoff_month = resolve_cutoff_month(body.data_cutoff_month)
    cutoff_end = month_span(cutoff_month)[1]
    base_month_start = local_month_start(body.base_month).date()
    channel_ids, scoped_filter, deal_filter, unavailable = forecast_scope(body.crm_employee_ids)
    if unavailable:
        return {"base_month": body.base_month, "data_cutoff_month": cutoff_month,
                "base_dispatch": [], "parameters": [],
                "brand_parameters": {f"lag{lag}": {"mature_customers": 0, "first_customers": 0,
                                                   "first_amount": 0.0, "repeat_customers": 0,
                                                   "repeat_amount": 0.0} for lag in FORECAST_LAGS},
                "totals": {"dispatch_customers": 0, "projects_total": 0,
                           "projects_with_usable_lag1": 0, "projects_with_usable_lag2": 0},
                "warning": "CRM员工ID尚未关联任何渠道"}
    # The queue scan has to reach the newest cohort each lag can use, and also the base month
    # itself when the caller asks for a month that is newer than that.
    newest_cohort = max(month_key(cutoff_month, -1), body.base_month)
    params = {
        "base_month_start": base_month_start,
        "scan_end": month_span(newest_cohort)[1],
        "cutoff_end": cutoff_end,
        "channel_ids": channel_ids,
    }
    for lag in FORECAST_LAGS:
        params[f"lag{lag}_max"] = lag_maturity_month(cutoff_month, lag)
    # Every mature queue is pooled per project.  A cohort M counts towards lag N only once it has
    # fully walked through month M+N, so an unfinished recent queue can never be read as "did not
    # convert" - and the pool never looks past data_cutoff_month.
    lag_columns = []
    for lag in FORECAST_LAGS:
        landed = f"toStartOfMonth(d.dealt_at) = addMonths(f.cohort_month, {lag})"
        mature = f"f.cohort_month <= {{lag{lag}_max:Date}}"
        # Keep the five columns of a lag adjacent: the reader below indexes them in fives.
        # first_/repeat_ split that month's first deals into two disjoint buckets by the CRM's
        # own deal_type (0 = new diagnosis, 1 = repurchase), so first + repeat is the whole month
        # and spec 3.6's "首次成交预估 + 复购增加金额" adds up without counting anyone twice.
        lag_columns += [
            f"countIf({mature}) AS lag{lag}_mature_customers",
            f"countIf({mature} AND {landed} AND d.is_repeat = 0) AS lag{lag}_first_customers",
            f"sumIf(d.amount, {mature} AND {landed} AND d.is_repeat = 0) AS lag{lag}_first_amount",
            f"countIf({mature} AND {landed} AND d.is_repeat = 1) AS lag{lag}_repeat_customers",
            f"sumIf(d.amount, {mature} AND {landed} AND d.is_repeat = 1) AS lag{lag}_repeat_amount",
        ]
    sql = forecast_cohort_sql(body.brand, scoped_filter, deal_filter)
    rows = clickhouse_query(sql + f"""
SELECT f.project AS project,
       countIf(f.cohort_month = {{base_month_start:Date}}) AS base_dispatch_customers,
       {", ".join(lag_columns)}
FROM first_dispatch f
LEFT JOIN first_deal d ON d.customer_id = f.customer_id AND d.cohort_month = f.cohort_month
GROUP BY f.project
ORDER BY base_dispatch_customers DESC, project
""", parameters=params).result_rows
    # Brand-wide fallback parameters: the same pooling with the projects merged, so a project
    # whose own history is too thin can fall back to the brand instead of being dropped from the
    # prediction as a missing zero (that gap alone cost early backtest months ~40% of the amount).
    # Every field is additive across projects, so summing the grouped rows is exactly the same
    # number as pooling without GROUP BY.
    brand_parameters = {f"lag{lag}": {"mature_customers": 0, "first_customers": 0, "first_amount": 0.0,
                                      "repeat_customers": 0, "repeat_amount": 0.0}
                        for lag in FORECAST_LAGS}
    usable = {lag: 0 for lag in FORECAST_LAGS}
    for row in rows:
        for index, lag in enumerate(FORECAST_LAGS):
            offset = 2 + index * 5
            block = brand_parameters[f"lag{lag}"]
            block["mature_customers"] += int(row[offset] or 0)
            block["first_customers"] += int(row[offset + 1] or 0)
            block["first_amount"] += float(row[offset + 2] or 0)
            block["repeat_customers"] += int(row[offset + 3] or 0)
            block["repeat_amount"] += float(row[offset + 4] or 0)
        # Coverage is counted over the base month's projects: those are the ones the forecast
        # has to price, so the caller can tell "no samples" apart from "model was wrong".
        if int(row[1] or 0):
            for index, lag in enumerate(FORECAST_LAGS):
                offset = 2 + index * 5
                if (int(row[offset] or 0) >= FORECAST_SAMPLE_MIN_MATURE
                        and int(row[offset + 1] or 0) >= FORECAST_SAMPLE_MIN_FIRST):
                    usable[lag] += 1
    for block in brand_parameters.values():
        block["first_amount"] = money(block["first_amount"])
        block["repeat_amount"] = money(block["repeat_amount"])
    base_dispatch, parameters, total = [], [], 0
    for row in rows:
        project = str(row[0] or "未标记项目")
        dispatched = int(row[1] or 0)
        lag_blocks = {}
        for index, lag in enumerate(FORECAST_LAGS):
            offset = 2 + index * 5
            # An immature lag keeps its shape but reports zero samples, so the caller can tell
            # "no mature queue yet" from a real 0% rate instead of reading a fabricated number.
            lag_blocks[f"lag{lag}"] = {
                "mature_customers": int(row[offset] or 0),
                "first_customers": int(row[offset + 1] or 0),
                "first_amount": money(row[offset + 2]),
                # first_* and repeat_* are the disjoint halves of that month's first deals, split
                # by the CRM's deal_type (a null deal_type reads as new).  Spec 3.6 can therefore
                # add them ("首次成交预估 + 复购增加金额") without double counting, while its closing
                # intent still holds: a customer who already had a purchase history is reported as
                # repeat, not as new dispatch output.  Reading the body sentence "复购是首次成交
                # 之后的有效后续成交" as later deal_type=1 deals would instead make repeat a
                # separate population and break that sum, and it needs two deals inside M+1/M+2,
                # which leaves almost no samples.  /v1/forecast-actual splits the same two buckets.
                "repeat_customers": int(row[offset + 3] or 0),
                "repeat_amount": money(row[offset + 4]),
            }
        if dispatched:
            base_dispatch.append({"project": project, "dispatch_customers": dispatched})
            total += dispatched
        if dispatched or any(block["mature_customers"] for block in lag_blocks.values()):
            parameters.append({"project": project, **lag_blocks})
    return {"base_month": body.base_month, "data_cutoff_month": cutoff_month,
            "base_dispatch": base_dispatch, "parameters": parameters,
            "brand_parameters": brand_parameters,
            "totals": {"dispatch_customers": total,
                       "projects_total": len(base_dispatch),
                       "projects_with_usable_lag1": usable[1],
                       "projects_with_usable_lag2": usable[2]}}


@app.post("/v1/forecast-lifetime")
def forecast_lifetime(body: ForecastLifetimeQuery, authorization: str | None = Header(default=None)):
    authorize(authorization)
    brand_condition(body.brand)
    cutoff_month = resolve_cutoff_month(body.data_cutoff_month)
    cutoff_end = month_span(cutoff_month)[1]
    channel_ids, scoped_filter, deal_filter, unavailable = forecast_scope(body.crm_employee_ids)
    empty_totals = {"dispatch_customers": 0, "converted_customers": 0, "amount": 0.0}
    if unavailable:
        return {"data_cutoff_month": cutoff_month, "projects": [], "totals": empty_totals,
                "warning": "CRM员工ID尚未关联任何渠道"}
    sql = (FORECAST_LIFETIME_COMMON
           .replace("__BRAND__", brand_condition(body.brand))
           .replace("__SCOPED_FILTER__", scoped_filter)
           .replace("__DEAL_FILTER__", deal_filter))
    rows = clickhouse_query(sql + """
SELECT f.project AS project,
       count() AS dispatch_customers,
       countIf(coalesce(d.amount, 0) > 0) AS converted_customers,
       sum(coalesce(d.amount, 0)) AS amount
FROM first_dispatch f
LEFT JOIN customer_deal d ON d.customer_id = f.customer_id
GROUP BY f.project
ORDER BY amount DESC
""", parameters={"cutoff_end": cutoff_end, "channel_ids": channel_ids}).result_rows
    projects = []
    for project, customers, converted, amount in rows:
        customers, converted = int(customers or 0), int(converted or 0)
        total = money(amount)
        projects.append({
            "project": str(project),
            "dispatch_customers": customers,
            "converted_customers": converted,
            "conversion_rate": round(converted / customers, 6) if customers else None,
            "amount": total,
            # 人均产值是本端点的核心输出：把全周期成交额摊到每个派单客户头上。
            # 分母为 0 时给 None 而不是 0，避免页面把「没有样本」读成「一分钱不值」。
            "per_capita": round(total / customers, 2) if customers else None,
        })
    return {"data_cutoff_month": cutoff_month, "projects": projects,
            "totals": {"dispatch_customers": sum(item["dispatch_customers"] for item in projects),
                       "converted_customers": sum(item["converted_customers"] for item in projects),
                       "amount": money(sum(item["amount"] for item in projects))}}


@app.post("/v1/forecast-pool")
def forecast_pool(body: ForecastPoolQuery, authorization: str | None = Header(default=None)):
    authorize(authorization)
    brand_condition(body.brand)
    as_of_start, as_of_end = month_span(body.as_of_month)
    cutoff_month = resolve_cutoff_month(body.data_cutoff_month)
    cutoff_end = month_span(cutoff_month)[1]
    channel_ids, scoped_filter, deal_filter, unavailable = forecast_scope(body.crm_employee_ids)
    if unavailable:
        return {"as_of_month": body.as_of_month, "data_cutoff_month": cutoff_month,
                "bands": [{"band": band, "dispatch_customers": 0, "unconverted_customers": 0,
                           "first_customers": 0, "first_amount": 0, "mature_customers": 0}
                          for band in FORECAST_POOL_BANDS],
                "totals": {"dispatch_customers": 0, "unconverted_customers": 0, "mature_customers": 0},
                "warning": "CRM员工ID尚未关联任何渠道"}
    # Pool = every brand customer whose most recent dispatch predates the as-of month and who
    # has not converted since.  A customer re-dispatched inside the as-of month belongs to the
    # new queue, so they are excluded both by last_dispatch_time and by an explicit anti-join.
    # A customer counts as converted once they have a valid deal after ANY of their dispatches
    # (which is the same as after their first one), so someone who bought long ago never sits in
    # the pending pool just because a later dispatch did not convert them.
    # Band age runs to the START of the as-of month, not its end: customers dispatched inside
    # that month have already moved into the new queue and are excluded here, so ageing to the
    # month end would leave the 0-30 band holding only the last few days of the previous month.
    sql = f"""
WITH brand_channels AS (
    SELECT id FROM ods.channel WHERE del_flag = 0 AND {brand_condition(body.brand)}
),
scoped AS (
    SELECT c.id AS customer_id, e.last_dispatch_time AS dispatched_at,
           coalesce(e.first_dispatch_time, e.last_dispatch_time) AS first_dispatched_at,
           dateDiff('day', toDate(e.last_dispatch_time), toDate({{as_of_start:DateTime}})) AS days
    FROM ods.customer c
    INNER JOIN ods.customer_ext e ON e.id = c.id AND e.tenant_id = 1 AND e.del_flag = 0
    WHERE c.tenant_id = 1 AND c.del_flag = 0
      AND c.channel_id IN (SELECT id FROM brand_channels)__SCOPED_FILTER__
      AND e.last_dispatch_time IS NOT NULL
      AND e.last_dispatch_time < {{as_of_start:DateTime}}
      AND c.id NOT IN (
          SELECT customer_id FROM ods.customer_dispatch
          WHERE tenant_id = 1 AND del_flag = 0
            AND create_time >= {{as_of_start:DateTime}} AND create_time <= {{as_of_end:DateTime}}
      )
),
conversion AS (
    SELECT p.customer_id AS customer_id,
           countIf(de.create_time <= {{as_of_end:DateTime}}) AS converted_as_of,
           countIf(de.create_time <= {{cutoff_end:DateTime}}) AS converted_by_cutoff,
           argMinIf(toFloat64(de.amount), de.create_time, de.create_time <= {{cutoff_end:DateTime}}) AS amount
    FROM scoped p
    INNER JOIN ods.customer_deal de ON de.customer_id = p.customer_id
    INNER JOIN ods.customer dc ON dc.id = de.customer_id
    WHERE de.tenant_id = 1 AND de.del_flag = 0
      AND de.deal_status != 2 AND de.transaction_type != 0
      AND de.amount > 0
      AND dc.tenant_id = 1 AND dc.del_flag = 0 AND dc.customer_type != 6
      AND dc.channel_id IN (SELECT id FROM brand_channels)__DEAL_FILTER__
      AND de.create_time > p.first_dispatched_at
      AND de.create_time <= {{deal_scan_end:DateTime}}
    GROUP BY p.customer_id
)
SELECT multiIf(days <= 30, '0-30', days <= 60, '31-60', days <= 90, '61-90',
               days <= 180, '91-180', days <= 365, '181-365', '365+') AS band,
       count() AS dispatch_customers,
       countIf(c.converted_as_of = 0) AS unconverted_customers,
       countIf(c.converted_by_cutoff > 0 AND p.dispatched_at < {{mature_before:DateTime}}) AS first_customers,
       sumIf(c.amount, c.converted_by_cutoff > 0 AND p.dispatched_at < {{mature_before:DateTime}}) AS first_amount,
       countIf(p.dispatched_at < {{mature_before:DateTime}}) AS mature_customers
FROM scoped p
LEFT JOIN conversion c ON c.customer_id = p.customer_id
GROUP BY band
""".replace("__SCOPED_FILTER__", scoped_filter).replace("__DEAL_FILTER__", deal_filter)
    # The band rate keeps the parameters' discipline: only queues that have been observable for
    # the model's two-month window feed the denominator, and the deals stop at the cutoff month.
    rows = clickhouse_query(sql, parameters={
        "as_of_start": as_of_start, "as_of_end": as_of_end, "cutoff_end": cutoff_end,
        "deal_scan_end": max(as_of_end, cutoff_end),
        "mature_before": month_span(month_key(cutoff_month, -1))[0],
        "channel_ids": channel_ids,
    }).result_rows
    found = {str(row[0]): row for row in rows}
    bands, totals = [], {"dispatch_customers": 0, "unconverted_customers": 0, "mature_customers": 0}
    for band in FORECAST_POOL_BANDS:
        row = found.get(band, (band, 0, 0, 0, 0, 0))
        customers, unconverted = int(row[1] or 0), int(row[2] or 0)
        # unconverted_customers is the money base; first_customers/first_amount describe the
        # mature subset only, so the band rate stays a real ratio.
        bands.append({"band": band, "dispatch_customers": customers, "unconverted_customers": unconverted,
                      "first_customers": int(row[3] or 0),
                      "first_amount": money(row[4]), "mature_customers": int(row[5] or 0)})
        totals["dispatch_customers"] += customers
        totals["unconverted_customers"] += unconverted
        totals["mature_customers"] += int(row[5] or 0)
    return {"as_of_month": body.as_of_month, "data_cutoff_month": cutoff_month,
            "bands": bands, "totals": totals}


@app.post("/v1/forecast-channels")
def forecast_channels(body: ForecastChannelsQuery, authorization: str | None = Header(default=None)):
    authorize(authorization)
    brand_condition(body.brand)
    base_start, base_end = month_span(body.base_month)
    limit = min(FORECAST_CHANNELS_MAX, max(1, int(body.limit)))
    # Channels are ranked directly: they are disjoint business entities, so nothing overlaps,
    # nothing aggregates and there is no co-manager split to make (a per-employee ranking needed
    # one because 318 channels are managed by two people, one by 23).
    # Ranking is the cumulative amount through the end of base_month - never beyond it, so a
    # backtest of an earlier base_month cannot see deals that had not happened yet.
    # A renamed channel can leave two live rows on the same id in ods.channel, so names are read
    # through a de-duplicated lookup instead of a join: joining would multiply that channel's
    # deals (it did, by 121,312) and break the sum back to the brand total.
    channel_names = {int(row[0]): str(row[1] or "") for row in clickhouse_query(f"""
SELECT id, argMax(channel_name, version) AS latest_name
FROM ods.channel WHERE del_flag = 0 AND {brand_condition(body.brand)}
GROUP BY id
""").result_rows}
    deal_rows = clickhouse_query(f"""
WITH brand_channels AS (
    SELECT id FROM ods.channel WHERE del_flag = 0 AND {brand_condition(body.brand)}
)
SELECT cu.channel_id AS channel_id, sum(de.amount) AS amount,
       sumIf(de.amount, de.create_time >= {{base_start:DateTime}}) AS period_amount
FROM ods.customer_deal de
INNER JOIN ods.customer cu ON cu.id = de.customer_id
WHERE de.tenant_id = 1 AND de.del_flag = 0
  AND de.deal_status != 2 AND de.transaction_type != 0 AND de.amount > 0
  AND cu.tenant_id = 1 AND cu.del_flag = 0 AND cu.customer_type != 6
  AND cu.channel_id IN (SELECT id FROM brand_channels)
  AND de.create_time <= {{base_end:DateTime}}
GROUP BY cu.channel_id
""", parameters={"base_start": base_start, "base_end": base_end}).result_rows
    # Dispatch structure per channel, on exactly the cohorts attribution: one row per base-month
    # dispatched customer, filed under the project of their earliest dispatch (stable tie-break).
    dispatch_rows = clickhouse_query(forecast_cohort_sql(body.brand, "", "") + """
SELECT cu.channel_id AS channel_id, f.project AS project, uniqExact(f.customer_id) AS customers
FROM first_dispatch f
INNER JOIN ods.customer cu ON cu.id = f.customer_id
WHERE f.cohort_month = {base_month_start:Date}
GROUP BY channel_id, project
""", parameters={"base_month_start": base_start.date(), "scan_end": base_end,
                 "cutoff_end": month_span(last_complete_month())[1]}).result_rows
    channels = {}

    def entry(channel_id: int):
        return channels.setdefault(channel_id, {"amount": 0.0, "period_amount": 0.0, "projects": {}})

    for channel_id, amount, period_amount in deal_rows:
        row = entry(int(channel_id))
        row["amount"], row["period_amount"] = float(amount or 0), float(period_amount or 0)
    for channel_id, project, customers in dispatch_rows:
        row = entry(int(channel_id))
        project = str(project or "未标记项目")
        row["projects"][project] = row["projects"].get(project, 0) + int(customers)
    ranked = sorted(channels.items(), key=lambda item: (-item[1]["amount"], item[0]))
    listed = []
    for rank, (channel_id, row) in enumerate(ranked[:limit], 1):
        projects = sorted(row["projects"].items(), key=lambda item: (-item[1], item[0]))
        shares = share_breakdown([count for _, count in projects])
        listed.append({
            "channel_id": str(channel_id),
            "channel_name": channel_names.get(channel_id, ""),
            "rank": rank,
            "deal_amount": money(row["amount"]),
            "period_deal_amount": money(row["period_amount"]),
            "dispatch_customers": sum(row["projects"].values()),
            "projects": [{"project": project, "dispatch_customers": count, "share": share}
                         for (project, count), share in zip(projects, shares)],
        })
    return {"base_month": body.base_month, "channels": listed,
            "totals": {"distinct_dispatch_customers": sum(sum(row["projects"].values())
                                                          for _, row in ranked),
                       "channel_deal_total": round(sum(row["amount"] for _, row in ranked), 2)}}


@app.post("/v1/forecast-cities")
def forecast_cities(body: ForecastCitiesQuery, authorization: str | None = Header(default=None)):
    authorize(authorization)
    brand_condition(body.brand)
    base_start, base_end = month_span(body.base_month)
    limit = min(50, max(1, int(body.limit)))
    # City comes from the receiving organisation only.  region.level = 2 is the city level,
    # a level 1 MUNICIPALITY is itself a city, and only Hong Kong / Macau are usable among the
    # level 1 SPECIAL_REGION rows.  Provinces, "全国"/"国外"/"外太空" and rows that do not resolve
    # all fall into 城市待确认 - never guessed from the customer's or the deal's own location.
    sql = f"""
WITH brand_channels AS (
    SELECT id FROM ods.channel WHERE del_flag = 0 AND {brand_condition(body.brand)}
),
scoped AS (
    SELECT c.id AS customer_id FROM ods.customer c
    WHERE c.tenant_id = 1 AND c.del_flag = 0
      AND c.channel_id IN (SELECT id FROM brand_channels)
),
base_dispatch AS (
    SELECT d.customer_id AS customer_id, d.org_id AS org_id
    FROM ods.customer_dispatch d
    INNER JOIN scoped s ON s.customer_id = d.customer_id
    WHERE d.tenant_id = 1 AND d.del_flag = 0
      AND d.create_time >= {{base_start:DateTime}} AND d.create_time <= {{base_end:DateTime}}
),
org_region AS (
    SELECT o.id AS org_id, r.area_name AS area_name, r.level AS level, r.region_type AS region_type
    FROM ods.organization o
    LEFT JOIN ods.region r ON r.area_code = o.area_code
    WHERE o.del_flag = 0
)
SELECT multiIf(
           reg.level = 2 AND reg.area_name != '', reg.area_name,
           reg.level = 1 AND reg.region_type = 'MUNICIPALITY' AND reg.area_name != '', reg.area_name,
           reg.level = 1 AND reg.region_type = 'SPECIAL_REGION'
               AND reg.area_name IN ('香港特别行政区', '澳门特别行政区'), reg.area_name,
           '城市待确认') AS city,
       uniqExact(b.customer_id) AS dispatch_customers,
       count() AS dispatches
FROM base_dispatch b
LEFT JOIN org_region reg ON reg.org_id = b.org_id
GROUP BY city
ORDER BY dispatch_customers DESC
"""
    rows = clickhouse_query(sql, parameters={"base_start": base_start, "base_end": base_end}).result_rows
    total = clickhouse_query(f"""
WITH brand_channels AS (SELECT id FROM ods.channel WHERE del_flag = 0 AND {brand_condition(body.brand)})
SELECT uniqExact(d.customer_id) FROM ods.customer_dispatch d
INNER JOIN ods.customer c ON c.id = d.customer_id
WHERE d.tenant_id = 1 AND d.del_flag = 0 AND c.tenant_id = 1 AND c.del_flag = 0
  AND c.channel_id IN (SELECT id FROM brand_channels)
  AND d.create_time >= {{base_start:DateTime}} AND d.create_time <= {{base_end:DateTime}}
""", parameters={"base_start": base_start, "base_end": base_end}).first_row or (0,)
    dispatch_customers = int(total[0] or 0)
    # share is a 0-1 fraction, matching every other share this gateway returns.
    ranked = [{"city": str(row[0] or "城市待确认"), "dispatch_customers": int(row[1] or 0),
               "dispatches": int(row[2] or 0),
               "share": round(int(row[1] or 0) / dispatch_customers, 4) if dispatch_customers else 0}
              for row in rows]
    unresolved = next((item["dispatch_customers"] for item in ranked if item["city"] == "城市待确认"), 0)
    return {"base_month": body.base_month, "cities": ranked[:limit],
            "totals": {"dispatch_customers": dispatch_customers, "cities": len(ranked),
                       "unresolved_customers": unresolved}}


@app.post("/v1/forecast-actual")
def forecast_actual(body: ForecastActualQuery, authorization: str | None = Header(default=None)):
    """What the base month's own queue actually did, for backtesting against a prediction.

    This is the counterpart to /v1/forecast-cohorts: cohorts pool every mature queue to build
    parameters, this reports the single base-month queue's own outcome.  It is deliberately NOT
    bounded by data_cutoff_month - it looks back at what really happened - but it reports how
    far the data actually reaches, and an unfinished lag comes back as all zeros with its
    maturity flag false, so nobody can read a partial month as "actual was zero".
    """
    authorize(authorization)
    brand_condition(body.brand)
    observed_through = last_complete_month()
    base_month_start = local_month_start(body.base_month).date()
    base_start, base_end = month_span(body.base_month)
    channel_ids, scoped_filter, deal_filter, unavailable = forecast_scope(body.crm_employee_ids)
    maturity = {f"lag{lag}": month_key(body.base_month, lag) <= observed_through for lag in FORECAST_LAGS}
    empty = {"first_customers": 0, "first_amount": 0.0, "repeat_customers": 0, "repeat_amount": 0.0}
    if unavailable:
        return {"base_month": body.base_month, "observed_through": observed_through,
                "maturity": maturity, "by_project": [],
                "totals": {"dispatch_customers": 0,
                           **{f"lag{lag}": {"first_customers": 0, "first_amount": 0} for lag in FORECAST_LAGS}},
                "warning": "CRM员工ID尚未关联任何渠道"}
    lag_columns = []
    for lag in FORECAST_LAGS:
        landed = f"toStartOfMonth(d.dealt_at) = addMonths(f.cohort_month, {lag})"
        # first_* and repeat_* are the disjoint halves of that month's first deals, split by the
        # CRM's deal_type (0 = new diagnosis, 1 = repurchase; a null deal_type reads as new).
        # So first + repeat is exactly the month's first deals and spec 3.6's
        # "首次成交预估 + 复购增加金额" adds up without counting anyone twice, while its closing
        # intent still holds - a customer who already had a purchase history is reported as
        # repeat, not as new dispatch output.  Reading the body sentence "复购是首次成交之后的
        # 有效后续成交" as later deal_type=1 deals would make repeat a separate population (that
        # sum would double count) and needs two deals inside M+1/M+2, leaving almost no samples.
        # /v1/forecast-cohorts pools the same two buckets, so predictions and actuals match.
        lag_columns += [
            f"countIf({landed} AND d.is_repeat = 0) AS lag{lag}_first_customers",
            f"sumIf(d.amount, {landed} AND d.is_repeat = 0) AS lag{lag}_first_amount",
            f"countIf({landed} AND d.is_repeat = 1) AS lag{lag}_repeat_customers",
            f"sumIf(d.amount, {landed} AND d.is_repeat = 1) AS lag{lag}_repeat_amount",
        ]
    rows = clickhouse_query(forecast_cohort_sql(body.brand, scoped_filter, deal_filter) + f"""
SELECT f.project AS project, count() AS dispatch_customers,
       {", ".join(lag_columns)}
FROM first_dispatch f
LEFT JOIN first_deal d ON d.customer_id = f.customer_id AND d.cohort_month = f.cohort_month
WHERE f.cohort_month = {{base_month_start:Date}}
GROUP BY f.project
ORDER BY dispatch_customers DESC, project
""", parameters={"base_month_start": base_month_start, "scan_end": base_end,
                 "cutoff_end": month_span(observed_through)[1], "channel_ids": channel_ids}).result_rows
    by_project, total = [], 0
    totals = {"dispatch_customers": 0,
              **{f"lag{lag}": {"first_customers": 0, "first_amount": 0.0} for lag in FORECAST_LAGS}}
    for row in rows:
        project = str(row[0] or "未标记项目")
        dispatched = int(row[1] or 0)
        total += dispatched
        entry = {"project": project, "dispatch_customers": dispatched}
        for index, lag in enumerate(FORECAST_LAGS):
            offset = 2 + index * 4
            entry[f"lag{lag}"] = {
                "first_customers": int(row[offset] or 0),
                "first_amount": money(row[offset + 1]),
                "repeat_customers": int(row[offset + 2] or 0),
                "repeat_amount": money(row[offset + 3]),
            } if maturity[f"lag{lag}"] else dict(empty)
        by_project.append(entry)
        for lag in FORECAST_LAGS:
            totals[f"lag{lag}"]["first_customers"] += entry[f"lag{lag}"]["first_customers"]
            totals[f"lag{lag}"]["first_amount"] += entry[f"lag{lag}"]["first_amount"]
    totals["dispatch_customers"] = total
    for lag in FORECAST_LAGS:
        totals[f"lag{lag}"]["first_amount"] = money(totals[f"lag{lag}"]["first_amount"])
    return {"base_month": body.base_month, "observed_through": observed_through,
            "maturity": maturity, "by_project": by_project, "totals": totals}
