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
    # 全历史扫描类端点漏登记尤其危险。
    if request.url.path not in {
        "/v1/query", "/v1/deep-dive", "/v1/recent-deals", "/v1/employees",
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
