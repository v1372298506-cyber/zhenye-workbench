"""Staged real-interface check. No service restart or business-data writes."""
import json
import sys
import time
from datetime import datetime, timedelta, timezone

sys.path.insert(0, sys.argv[1])
from open_platform import OpenPlatformError
from search_query import SearchQueries

context = json.load(sys.stdin)
query = SearchQueries.configured()
if len(sys.argv) > 3 and sys.argv[3]:
    query.budget_seconds = min(90, float(sys.argv[3]))
    query.max_wait_seconds = query.budget_seconds + 6
request = query.client.request
stages = {}
seen_rows = {}
seen_customers = {}
def measured_request(method, path, payload):
    fields = [item["field"] for item in payload["filters"]] if "filters" in payload else [field for field in payload if field not in {"limit", "after"}]
    key = path.split("/")[-2] + ":" + ",".join(sorted(fields))
    started = time.monotonic()
    try:
        response = request(method, path, payload)
        rows = response.get("results", [])
        stat = stages.setdefault(key, {"calls": 0, "ms": 0, "rows": 0, "deleted": 0})
        stat["rows"] += len(rows)
        stat["deleted"] += sum(isinstance(row, dict) and row.get("del_flag") == 1 for row in rows)
        identity = {"customers": "customer_id", "dispatches": "dispatch_id", "deals": "deal_id"}.get(path.split("/")[-2])
        if identity:
            known = seen_rows.setdefault(key, set())
            customers = seen_customers.setdefault(key, set())
            known.update(str(row[identity]) for row in rows if identity in row)
            customers.update(str(row["customer_id"]) for row in rows if "customer_id" in row)
            stat["distinct_record_ids"] = len(known)
            stat["distinct_customer_ids"] = len(customers)
        return response
    finally:
        row = stages.setdefault(key, {"calls": 0, "ms": 0, "rows": 0, "deleted": 0})
        row["calls"] += 1
        row["ms"] += round((time.monotonic() - started) * 1000)
query.client.request = measured_request
today = datetime.now(timezone(timedelta(hours=8))).date()
yesterday = (today - timedelta(days=1)).isoformat()
cases = [
    ("member_yesterday", yesterday, yesterday, context["brand"], context["employee_ids"][:1]),
    ("team_yesterday", yesterday, yesterday, context["brand"], context["employee_ids"]),
    ("brand_month", today.replace(day=1).isoformat(), yesterday, context["brand"], []),
    ("member_projects_month", today.replace(day=1).isoformat(), yesterday, context["brand"], context["employee_ids"][:1]),
    ("member_history", "2000-01-01", (today.replace(day=1)-timedelta(days=1)).isoformat(), context["brand"], context["employee_ids"][:1]),
]
if len(sys.argv) > 2 and sys.argv[2]:
    cases = [case for case in cases if case[0] == sys.argv[2]]
for label, start, end, brand, ids in cases:
    stages.clear()
    seen_rows.clear()
    seen_customers.clear()
    started = time.monotonic()
    try:
        if label == "member_projects_month":
            row = query.deep_dive(start, end, brand, ids)
            metrics = {key: row[key] for key in ("gmv", "deal_customers", "deal_orders")}
            metrics.update({"dispatch_project_groups": len(row["dispatch_projects"]), "deal_project_groups": len(row["deal_projects"]), "dispatch_project_customers": sum(item["dispatch_customers"] for item in row["dispatch_projects"])})
        else:
            row = query.historical_summary(start, end, brand, ids) if label == "member_history" else query.summary(start, end, brand, ids)
            fields = ("dispatch_customers", "deal_customers", "deal_amount") if label == "member_history" else ("total_customers", "valid_customers", "dispatch_customers", "deal_customers", "deal_amount")
            metrics = {key: row[key] for key in fields}
        print(json.dumps({"check": label, "ok": True, "ms": round((time.monotonic()-started)*1000), "members": len(ids), "metrics": metrics}), flush=True)
    except OpenPlatformError as error:
        print(json.dumps({"check": label, "ok": False, "ms": round((time.monotonic()-started)*1000), "status": error.status, "code": error.detail}), flush=True)
    except Exception as error:
        print(json.dumps({"check": label, "ok": False, "ms": round((time.monotonic()-started)*1000), "code": type(error).__name__}), flush=True)
    print(json.dumps({"check": label, "shared_interval_seconds": query.client.settings.request_interval_seconds, "stages": stages}), flush=True)
