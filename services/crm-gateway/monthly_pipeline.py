"""Two independent object lanes; no concurrent paging of the same object.

Call only while holding one extra EXISTING scheduler slot. Children have
isolated CRM maps. Nothing is published until every lane and the staged
cross-source merge succeeds. All data dies with the outer HTTP request.
"""
from concurrent.futures import FIRST_EXCEPTION, ThreadPoolExecutor, wait
from contextvars import copy_context
import threading
import time

from open_platform import OpenPlatformError


def prefetch_summary(source):
    channels = source.query_channels()  # Resolve authorization before forking.
    source.check_budget()
    if not channels:
        return
    cancelled = threading.Event()
    lock = threading.Lock()
    claimed = 0
    remaining_pages = max(0, source.page_limit - source.pages)

    def claim_page():
        nonlocal claimed
        with lock:
            if cancelled.is_set():
                raise OpenPlatformError(503, 'OPEN_PLATFORM_QUERY_CANCELLED')
            if time.monotonic() >= source.deadline or claimed >= remaining_pages:
                raise OpenPlatformError(503, 'OPEN_PLATFORM_SEARCH_QUERY_BUDGET')
            claimed += 1

    def child_for(kinds):
        # Top-level copy only: existing row values are treated as immutable.
        # Each child replaces entries in its own dictionaries, never a sibling's.
        state = {
            'period_rows': {kind: dict(source.request_state.get('period_rows', {}).get(kind, {})) for kind in kinds},
            'covered': {kind: list(source.request_state.get('covered', {}).get(kind, [])) for kind in kinds},
        }
        child = type(source)(source.client, source.scopes, max(0, source.deadline - time.monotonic()),
                             remaining_pages, include_details=False, request_state=state)
        child.deadline = source.deadline
        child.start, child.end = source.start, source.end
        child._query_channels = set(channels)
        child._cancelled = cancelled
        child._page_reservation = claim_page
        return child

    children = [(child_for(('customers',)), ('customers',)),
                (child_for(('dispatches', 'deals')), ('dispatches', 'deals'))]

    def read(child, kinds):
        for kind in kinds:
            child.check_budget()
            child.period_rows(kind)

    try:
        with ThreadPoolExecutor(max_workers=2, thread_name_prefix='crm-summary') as pool:
            futures = [pool.submit(copy_context().run, read, child, kinds) for child, kinds in children]
            done, _ = wait(futures, return_when=FIRST_EXCEPTION)
            failures = [future.exception() for future in futures if future in done and future.exception() is not None]
            if failures:
                cancelled.set()  # In-flight HTTP may finish; no more pages start.
                wait(futures)
                failure = failures[0]
                if isinstance(failure, OpenPlatformError):
                    raise failure
                raise OpenPlatformError(503, 'OPEN_PLATFORM_QUERY_ITEM_UNAVAILABLE')
        source.check_budget()
        # Validate ALL versions against prior successful windows before commit.
        known = {kind: dict(rows) for kind, rows in source._known.items()}
        for child, _ in children:
            for kind, rows in child._known.items():
                source._merge(known.setdefault(kind, {}), kind, list(rows.values()))
        periods = source.request_state.setdefault('period_rows', {})
        covered = source.request_state.setdefault('covered', {})
        for child, kinds in children:
            for kind in kinds:
                periods[kind] = child.request_state['period_rows'][kind]
                covered[kind] = child.request_state['covered'][kind]
        source._known.clear()
        source._known.update(known)
        stamps = [value for value in [source.data_as_of, *(child.data_as_of for child, _ in children)] if value]
        source.data_as_of = min(stamps) if stamps else None
    finally:
        cancelled.set()
        # Failed attempts also consume the shared logical page budget.
        source.pages += claimed
