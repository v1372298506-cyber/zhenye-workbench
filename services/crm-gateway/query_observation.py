"""Request-local numeric timings only. Never retains provider data or secrets."""
from contextlib import contextmanager
from contextvars import ContextVar
import re
import threading
import time

_current = ContextVar('source_query_observation', default=None)
_objects = frozenset({'customers','dispatches','dispatch-items','deals','deal-items','employees','channels','projects','project-types','organizations','channel-types','organization-types','departments'})
_stages = frozenset({'statisticsSlotWaitMs','capabilityWaitMs','capabilityReadMs','responseParseMs','scopePlanningMs','directoryReadMs'})

def _key(path):
    statistics = {'aggregates/performance','aggregates/performance/batch','aggregates/performance/search','aggregates/performance-series','analytics/people/search','analytics/details','aggregates/acquisition-funnel','analytics/catalog','analytics/query','analytics/query/batch','aggregates/channel-performance','aggregates/channel-performance/series','aggregates/channel-performance/search'}
    if path in {'/api/open/crm/v1/' + item for item in statistics}:
        return path.removeprefix('/api/open/crm/v1/')
    match = re.fullmatch(r'/api/open/crm/v1/([a-z-]+)/(search|tree)', path)
    return f'{match[1]}/{match[2]}' if match and match[1] in _objects else 'other'

@contextmanager
def observe_source():
    # copy_context() propagates this request-local holder to child lanes.
    # It contains only numeric timings, never CRM data or credentials.
    token = _current.set({'rows': {}, 'stages': {}, 'lock': threading.RLock()})
    try:
        yield
    finally:
        _current.reset(token)

def record_source(path, throttle_ms, transport_ms, status, sent=True):
    current = _current.get()
    if current is None:
        return
    with current['lock']:
        row = current['rows'].setdefault(_key(path), {'calls':0,'throttleMs':0,'transportMs':0,'statuses':{},'coalesced':0,'coalescedWaitMs':0})
        row['calls'] += int(sent)
        row['throttleMs'] += max(0, throttle_ms)
        row['transportMs'] += max(0, transport_ms)
        code = str(status) if isinstance(status,int) and 100 <= status <= 599 else 'TRANSPORT_ERROR'
        if not sent:
            code = 'LOCAL_'+code
        row['statuses'][code] = row['statuses'].get(code,0)+1

def record_source_wait(path, elapsed_ms):
    current = _current.get()
    if current is None:
        return
    with current['lock']:
        row = current['rows'].setdefault(_key(path), {'calls':0,'throttleMs':0,'transportMs':0,'statuses':{},'coalesced':0,'coalescedWaitMs':0})
        row['coalesced'] += 1
        row['coalescedWaitMs'] += max(0,elapsed_ms)

def source_timings():
    current = _current.get()
    if current is None:
        return {}
    with current['lock']:
        return {key:{**row,'throttleMs':round(row['throttleMs'],1),'transportMs':round(row['transportMs'],1),'coalescedWaitMs':round(row['coalescedWaitMs'],1),'statuses':dict(row['statuses'])} for key,row in current['rows'].items()}


def record_stage(name, elapsed_ms):
    current = _current.get()
    if current is None or name not in _stages:
        return
    with current['lock']:
        row = current['stages'].setdefault(name, {'calls':0, 'totalMs':0, 'maxMs':0})
        row['calls'] += 1
        row['totalMs'] += max(0, elapsed_ms)
        row['maxMs'] = max(row['maxMs'], elapsed_ms)


@contextmanager
def observe_stage(name):
    started = time.monotonic()
    try:
        yield
    finally:
        record_stage(name, (time.monotonic()-started)*1000)


def stage_timings():
    current = _current.get()
    if current is None:
        return {}
    with current['lock']:
        return {name:{'calls':row['calls'],'totalMs':round(row['totalMs'],1),'maxMs':round(row['maxMs'],1)} for name,row in current['stages'].items()}
