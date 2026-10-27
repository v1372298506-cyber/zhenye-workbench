"""Request-local scope dictionaries, using one borrowed existing query lane."""
from concurrent.futures import FIRST_EXCEPTION, ThreadPoolExecutor, wait
from contextvars import copy_context
import threading
import time

from open_platform import OpenPlatformError


def prefetch_scope_dictionaries(source):
    # Employees are already validated before borrowing. Channels depend on
    # those IDs; the classification tree is independent and can overlap them.
    cancelled=threading.Event();lock=threading.Lock();claimed=0
    remaining=max(0,source.page_limit-source.pages)
    def claim_page():
        nonlocal claimed
        with lock:
            if cancelled.is_set():raise OpenPlatformError(503,'OPEN_PLATFORM_QUERY_CANCELLED')
            if time.monotonic()>=source.deadline or claimed>=remaining:raise OpenPlatformError(503,'OPEN_PLATFORM_SEARCH_QUERY_BUDGET')
            claimed+=1
    def child():
        state={'dictionaries':dict(source._dictionaries)}
        value=type(source)(source.client,source.scopes,max(0,source.deadline-time.monotonic()),remaining,include_details=False,request_state=state)
        value.deadline=source.deadline;value._cancelled=cancelled;value._page_reservation=claim_page
        return value
    children=[(child(),'channels'),(child(),'channel_types')]
    try:
        with ThreadPoolExecutor(max_workers=2,thread_name_prefix='crm-scope') as pool:
            futures=[pool.submit(copy_context().run,lane.records,kind) for lane,kind in children]
            done,_=wait(futures,return_when=FIRST_EXCEPTION)
            failures=[future.exception() for future in futures if future in done and future.exception() is not None]
            if failures:
                cancelled.set();wait(futures)
                if isinstance(failures[0],OpenPlatformError):raise failures[0]
                raise OpenPlatformError(503,'OPEN_PLATFORM_QUERY_ITEM_UNAVAILABLE')
        # Publish only after BOTH complete. A failed tree cannot leave a
        # half-populated scope behind for a later query to trust.
        for lane,kind in children:source._dictionaries[f'dictionary:{kind}']=lane._dictionaries[f'dictionary:{kind}']
        stamps=[stamp for stamp in [source.data_as_of,*(lane.data_as_of for lane,_ in children)] if stamp]
        source.data_as_of=min(stamps) if stamps else None
    finally:
        cancelled.set();source.pages+=claimed
