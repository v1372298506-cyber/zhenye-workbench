"""Dispatch RATE numerator only: first dispatched in the window, including older customers.

All state belongs to the enclosing HTTP request. Never use an in-window
repeat dispatch as a substitute for the customer's lifetime first dispatch.
"""
from datetime import datetime

from open_platform import BEIJING, OpenPlatformError

BASIS = "first-dispatched-v2"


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
    dispatches = source.records_in_range_for_channels("dispatches", start, end, channels)
    by_id = {str(row["dispatch_id"]): row for row in dispatches}
    people = source.customer_index_by_ids({str(row["customer_id"]) for row in dispatches})
    for identity, row in people.items():
        if "first_dispatch_time" not in row or "first_dispatch_id" not in row:
            raise OpenPlatformError(503, "OPEN_PLATFORM_DISPATCH_FIRST_FIELDS_REQUIRED")
        first_id, first_time = row["first_dispatch_id"], row["first_dispatch_time"]
        # There is a live dispatch, so missing lifetime-first metadata is an
        # unknown rate, not proof that the customer has no first dispatch.
        if first_id is None or first_time is None or not str(first_id).isdigit() or int(first_id) <= 0:
            raise OpenPlatformError(503, "OPEN_PLATFORM_DISPATCH_FIRST_RELATION_INVALID")
        first = timestamp(first_time)
        if low <= first <= high:
            dispatch = by_id.get(str(first_id))
            if (dispatch is None or str(dispatch["customer_id"]) != identity
                    or timestamp(dispatch["create_time"]) != first):
                raise OpenPlatformError(503, "OPEN_PLATFORM_DISPATCH_FIRST_RELATION_UNAVAILABLE")
            selected[identity] = row
    return selected


def rate_facts(source, channels, start, end):
    # A missing new capability must not erase unrelated old dispatch counts,
    # projects, GMV or history. Only the rate becomes unavailable.
    try:
        selected = customers(source, channels, start, end)
        return {"first_dispatch_customers": len(selected), "dispatch_rate_basis": BASIS}
    except OpenPlatformError as error:
        return {"first_dispatch_customers": None, "dispatch_rate_basis": BASIS,
                "dispatch_rate_warning": "派单率暂不可用：" + error.detail}
