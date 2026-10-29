"""Dispatch RATE numerator only: filed AND first dispatched in the window.

All state belongs to the enclosing HTTP request. Never use an in-window
repeat dispatch as a substitute for the customer's lifetime first dispatch.
"""
from datetime import datetime

from open_platform import BEIJING, OpenPlatformError

BASIS = "filed-and-first-dispatched-v1"


def timestamp(value):
    try:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        return parsed.replace(tzinfo=BEIJING) if parsed.tzinfo is None else parsed.astimezone(BEIJING)
    except (ValueError, TypeError):
        raise OpenPlatformError(502, "OPEN_PLATFORM_DISPATCH_FIRST_TIME_INVALID") from None


def customers(source, channels, start, end):
    low = timestamp(start + " 00:00:00")
    high = timestamp(end + " 23:59:59")
    selected = {}
    for identity, row in source.customer_index_in_range(channels, start, end).items():
        if "first_dispatch_time" not in row or "first_dispatch_id" not in row:
            raise OpenPlatformError(503, "OPEN_PLATFORM_DISPATCH_FIRST_FIELDS_REQUIRED")
        first_id, first_time = row["first_dispatch_id"], row["first_dispatch_time"]
        if first_id is None and first_time is None:
            continue
        if first_id is None or first_time is None or not str(first_id).isdigit() or int(first_id) <= 0:
            raise OpenPlatformError(502, "OPEN_PLATFORM_DISPATCH_FIRST_RELATION_INVALID")
        first = timestamp(first_time)
        if first < timestamp(row["create_time"]):
            raise OpenPlatformError(502, "OPEN_PLATFORM_DISPATCH_FIRST_BEFORE_FILING")
        if low <= first <= high:
            selected[identity] = row
    return selected


def rate_facts(source, channels, start, end):
    # A missing new capability must not erase unrelated old dispatch counts,
    # projects, GMV or history. Only the rate becomes unavailable.
    try:
        selected = customers(source, channels, start, end)
        return {"filed_first_dispatch_customers": len(selected), "dispatch_rate_basis": BASIS}
    except OpenPlatformError as error:
        return {"filed_first_dispatch_customers": None, "dispatch_rate_basis": BASIS,
                "dispatch_rate_warning": "派单率暂不可用：" + error.detail}
