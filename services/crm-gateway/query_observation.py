"""Request-local numeric timings only. Never retains provider data or secrets."""
from contextlib import contextmanager
from contextvars import ContextVar
import re
import threading

_current = ContextVar('source_query_observation', default=None)
_objects = frozenset({'customers','dispatches','dispatch-items','deals','deal-items','employees','channels','projects','project-types','organizations','channel-types','organization-types','departments'})

def _key(path):
    statistics = {'aggregates/performance','aggregates/performance/batch','aggregates/performance/search','aggregates/performance-series','analytics/people/search','analytics/details','aggregates/acquisition-funnel'}
    if path in {'/api/open/crm/v1/' + item for item in statistics}:
        return path.removeprefix('/api/open/crm/v1/')
    match = re.fullmatch(r'/api/open/crm/v1/([a-z-]+)/(search|tree)', path)
    return f'{match[1]}/{match[2]}' if match and match[1] in _objects else 'other'

@contextmanager
def observe_source():
    # copy_context() propagates this request-local holder to child lanes.
    # It contains only numeric timings, never CRM data or credentials.
    token = _current.set({'rows': {}, 'lock': threading.RLock()})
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
