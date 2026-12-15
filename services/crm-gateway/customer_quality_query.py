"""First-dispatch star distribution and scoped total recovery."""
from __future__ import annotations
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from contextvars import copy_context
from datetime import datetime, timedelta
from open_platform import OpenPlatformError
import dispatch_rate
import analytics_addons
from search_source import SearchSource


QUALITY_PROFILE = "customer_quality"
QUALITY_STARS = tuple(f"first_dispatch_quality_{star}_customers" for star in range(1, 5))
QUALITY_TOTAL = "first_dispatch_quality_total_customers"
QUALITY_FIELDS = (*QUALITY_STARS, QUALITY_TOTAL)

def quality_with_prefetch(queries, scopes, owners, plans, totals, channels, metrics, source, results, deadline):
    # The caller has already verified the one exact authorization scope.
    # Borrow only an idle lane and discard the rated data if any partition
    # fails. The reader keeps its own page state and the original deadline.
    cancelled = threading.Event()
    with ThreadPoolExecutor(max_workers=1, thread_name_prefix="crm-quality") as pool:
        candidate_read = None

        def prefetch():
            nonlocal candidate_read
            if candidate_read is not None:
                return
            remaining = max(0, source.page_limit - source.pages)
            reader = SearchSource(queries, scopes, max(0, deadline-time.monotonic()), remaining,
                                  include_details=False)
            reader.deadline, reader._cancelled = deadline, cancelled
            candidate_read = pool.submit(copy_context().run, rated_quality, reader, channels[0])

        try:
            recover_quality_totals(queries, plans, totals, channels, metrics, deadline, on_positive=prefetch)
            total = totals[0].get("first_dispatch_customers")
            if candidate_read is not None and type(total) is int and total > 0:
                candidates = candidate_read.result()
            else:
                cancelled.set()
                candidates = None
            return quality_distributions(scopes, owners, totals, source, results, candidates)
        finally:
            cancelled.set()

def recover_quality_totals(queries, plans, totals, all_brand_channels, metrics, deadline, *, on_positive=None):
    recoverable = {"OPEN_PLATFORM_DATA_UNAVAILABLE", "OPEN_PLATFORM_QUERY_STATS_SOURCE_UNAVAILABLE",
                   "OPEN_PLATFORM_QUERY_TIMEOUT"}
    for index, (body, channel_count) in enumerate(plans):
        if totals[index].get("error", {}).get("detail") not in recoverable or time.monotonic() >= deadline:
            continue
        start = datetime.fromisoformat(body["period"]["start"]).date()
        end = datetime.fromisoformat(body["period"]["end"]).date()
        parts = [(body["filters"], channel_count)]
        if index in all_brand_channels:
            channels = all_brand_channels[index]
            first_brand, _ = metrics.channel_scope("ZHENYAN", [])
            first = channels & first_brand
            second = channels - first
            if first and second:
                # CRM assigns one current channel per customer. Disjoint
                # channel sets partition the original scope, even when
                # both workbench brand labels match a channel.
                parts = [(queries._analytics_channel_filter(metrics, part), len(part))
                         for part in (first, second)]
        if (end - start).days <= 7 and len(parts) == 1:
            continue
        count = read_quality_total_windows(queries, body["metrics"], parts, start, end, deadline, on_positive=on_positive)
        if count is not None:
            totals[index] = {"first_dispatch_customers": count}

def read_quality_total_windows(queries, fields, parts, start, end, deadline, *, on_positive=None):
    plans = []
    # Lifetime-first customers can occur in exactly one time window and
    # one current channel. Require every non-overlapping part to succeed.
    for filters, channel_count in parts:
        low = start
        while low < end:
            high = min(low + timedelta(days=7), end)
            window = analytics_addons.request(low.isoformat(), (high - timedelta(days=1)).isoformat(), filters, fields)
            plans.append((window, channel_count))
            low = high
    total = 0
    for offset in range(0, len(plans), 4):
        if time.monotonic() >= deadline:
            return None
        chunk = plans[offset:offset + 4]
        values = analytics_addons.summary(queries.analytics, chunk, deadline, explicit_batch_scope=True)
        if len(values) != len(chunk):
            return None
        for plan, part in zip(chunk, values):
            count = part.get("first_dispatch_customers")
            if type(count) is not int or count < 0:
                detail = part.get("error", {}).get("detail")
                if len(chunk) == 1 or detail not in {
                    "OPEN_PLATFORM_DATA_UNAVAILABLE", "OPEN_PLATFORM_QUERY_STATS_SOURCE_UNAVAILABLE",
                    "OPEN_PLATFORM_QUERY_STATS_INVALID_RESPONSE", "OPEN_PLATFORM_QUERY_STATS_SCOPE_CHANGED",
                    "OPEN_PLATFORM_QUERY_TIMEOUT",
                } or time.monotonic() >= deadline:
                    return None
                single = analytics_addons.summary(queries.analytics, [plan], deadline)[0]
                count = single.get("first_dispatch_customers")
                if type(count) is not int or count < 0:
                    return None
            total += count
        if on_positive is not None and total > 0 and offset + len(chunk) < len(plans):
            on_positive()
    return total

def rated_quality(source, channels):
    rated_by_channel = {}
    try:
        for customer in source.rated_dispatch_candidates(channels):
            day = customer.get("first_dispatch_time")
            first_id = customer.get("first_dispatch_id")
            if "first_dispatch_time" not in customer or "first_dispatch_id" not in customer:
                raise OpenPlatformError(502, "OPEN_PLATFORM_DISPATCH_FIRST_FIELDS_REQUIRED")
            if day is None and first_id is None:
                continue
            if day is None:
                raise OpenPlatformError(502, "OPEN_PLATFORM_DISPATCH_FIRST_RELATION_INVALID")
            dispatch_day = dispatch_rate.timestamp(day).date().isoformat()
            # Customer search cannot filter lifetime-first dates, so its
            # rated candidates include unrelated history (including legacy
            # id=0 / epoch-time placeholders). The native denominator has
            # already validated the requested cohort. Check membership before
            # validating its ID; never let an out-of-period record poison it.
            if not any(scope["date_from"] <= dispatch_day <= scope["date_to"] for scope in source.scopes):
                continue
            if not str(first_id).isdigit() or int(first_id) <= 0:
                raise OpenPlatformError(502, "OPEN_PLATFORM_DISPATCH_FIRST_RELATION_INVALID")
            rated_by_channel.setdefault(str(customer["channel_id"]), []).append((dispatch_day, customer["quality_rating"]))
    except OpenPlatformError as error:
        return {}, {"error": {"status": error.status, "detail": error.detail}}
    return rated_by_channel, None

def quality_distributions(scopes, owners, totals, source, results, candidates=None):
    # The provider validates lifetime-first data across the whole scope.
    # Only fetch customers rated 1–4, once for the union of this batch.
    channels = set().union(*(channels for _, plan, channels, _ in owners
                             if type(total := totals[plan].get("first_dispatch_customers")) is int and total > 0))
    rated_by_channel, candidate_error = candidates if candidates is not None else (
        rated_quality(source, channels) if channels else ({}, None))
    for index, plan, channels, _ in owners:
        value = totals[plan]
        total = value.get("first_dispatch_customers")
        if "error" in value:
            results[index] = value
        elif type(total) is not int or total < 0:
            results[index] = {"error": {"status": 503, "detail": "OPEN_PLATFORM_QUERY_FIRST_DISPATCH_UNAVAILABLE"}}
        elif total and candidate_error:
            results[index] = candidate_error
        else:
            counts = dict.fromkeys(QUALITY_STARS, 0)
            if total:
                start, end = scopes[index]["date_from"], scopes[index]["date_to"]
                for channel in channels:
                    for day, rating in rated_by_channel.get(channel, []):
                        if start <= day <= end:
                            counts[QUALITY_STARS[rating - 1]] += 1
            if sum(counts.values()) > total:
                results[index] = {"error": {"status": 502, "detail": "OPEN_PLATFORM_QUERY_STATS_CONFLICT"}}
            else:
                results[index] = {"rows": [{**counts, QUALITY_TOTAL: total, "metric_source": "WORKBENCH_DERIVED"}]}
    return results
