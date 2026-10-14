"""Read-only capability probe; never emits IDs, payloads or credentials."""
import json
import sys
import time
from dataclasses import replace
from datetime import datetime, timedelta, timezone
from urllib.request import urlopen

sys.path.insert(0, "/app")
from open_platform import OpenPlatformClient, OpenPlatformError, OpenPlatformSettings

def transport(request, timeout):
    with urlopen(request, timeout=min(10, timeout)) as response:
        quotas = {key: int(value) for key, value in response.headers.items() if key.lower().startswith("x-ratelimit-") and value.isdigit() and 0 <= int(value) <= 100000}
        print(json.dumps({"probe": "rate_metadata", "configured_interval_seconds": settings.request_interval_seconds, "numeric_quota_headers": quotas}), flush=True)
        return response.status, response.read(), response.headers.get("Content-Type", "")

settings = replace(OpenPlatformSettings.from_env(), retry_max_attempts=0)
client = OpenPlatformClient(settings, transport)
today = datetime.now(timezone(timedelta(hours=8))).date().isoformat()
window = {"field": "create_time", "op": "between", "value": f"{today[:8]}01 00:00:00", "high_value": f"{today} 23:59:59"}
check_filters = "--filters-only" in sys.argv
if check_filters:
    yesterday = (datetime.now(timezone(timedelta(hours=8))).date() - timedelta(days=1)).isoformat()
    window = {"field": "create_time", "op": "between", "value": f"{yesterday} 00:00:00", "high_value": f"{yesterday} 23:59:59"}
start = time.monotonic()
try:
    rows, _ = client.search_page("dispatches" if check_filters else "customers", filters=[window], properties=["dispatch_id", "customer_id", "create_time", "del_flag"] if check_filters else ["customer_id", "channel_id", "create_time", "customer_type", "del_flag"])
    print(json.dumps({"probe": "dispatch_period_filters" if check_filters else "customers_period_first_page", "ok": True, "rows": len(rows), "out_of_window_rows": sum(not window["value"] <= str(row.get("create_time", ""))[:19] <= window["high_value"] for row in rows), "ms": round((time.monotonic()-start)*1000)}), flush=True)
except OpenPlatformError as error:
    print(json.dumps({"probe": "customers_period_first_page", "ok": False, "status": error.status, "code": error.detail}), flush=True)
    raise SystemExit(1)
if rows and "--metadata-only" not in sys.argv and not check_filters:
    for name, filters in [("customer_id_without_window", [{"field": "customer_id", "op": "in", "values": [int(rows[0]["customer_id"])]}]), ("dispatch_channel_filter", [window, {"field": "channel_id", "op": "in", "values": [int(rows[0]["channel_id"])]}])]:
        started = time.monotonic()
        try:
            result, _ = client.search_page("customers" if name.startswith("customer") else "dispatches", filters=filters)
            print(json.dumps({"probe": name, "ok": True, "rows": len(result), "ms": round((time.monotonic()-started)*1000)}), flush=True)
        except OpenPlatformError as error:
            print(json.dumps({"probe": name, "ok": False, "status": error.status, "code": error.detail, "ms": round((time.monotonic()-started)*1000)}), flush=True)
