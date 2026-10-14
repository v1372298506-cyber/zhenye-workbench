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
request = query.client.request
stages = {}
def measured_request(method, path, payload):
    key = path.split("/")[-2] + ":" + ",".join(sorted(item["field"] for item in payload.get("filters", [])))
    started = time.monotonic()
    try:
        return request(method, path, payload)
    finally:
        row = stages.setdefault(key, {"calls": 0, "ms": 0})
        row["calls"] += 1
        row["ms"] += round((time.monotonic() - started) * 1000)
query.client.request = measured_request
today = datetime.now(timezone(timedelta(hours=8))).date()
yesterday = (today - timedelta(days=1)).isoformat()
cases = [
    ("member_yesterday", yesterday, yesterday, context["brand"], context["employee_ids"][:1]),
    ("team_yesterday", yesterday, yesterday, context["brand"], context["employee_ids"]),
    ("brand_month", today.replace(day=1).isoformat(), yesterday, context["brand"], []),
]
if len(sys.argv) > 2 and sys.argv[2]:
    cases = [case for case in cases if case[0] == sys.argv[2]]
for label, start, end, brand, ids in cases:
    stages.clear()
    started = time.monotonic()
    try:
        row = query.summary(start, end, brand, ids)
        print(json.dumps({"check": label, "ok": True, "ms": round((time.monotonic()-started)*1000), "members": len(ids), "metrics": {key: row[key] for key in ("total_customers", "valid_customers", "dispatch_customers", "deal_customers", "deal_amount")}}), flush=True)
    except OpenPlatformError as error:
        print(json.dumps({"check": label, "ok": False, "ms": round((time.monotonic()-started)*1000), "status": error.status, "code": error.detail}), flush=True)
    except Exception as error:
        print(json.dumps({"check": label, "ok": False, "ms": round((time.monotonic()-started)*1000), "code": type(error).__name__}), flush=True)
    print(json.dumps({"check": label, "shared_interval_seconds": query.client.settings.request_interval_seconds, "stages": stages}), flush=True)
