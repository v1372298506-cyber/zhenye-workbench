"""Shared transport for bounded Open Platform analytics requests."""
from datetime import date, timedelta
import json
import time
from contextlib import contextmanager

from open_platform import OpenPlatformError
from query_scheduler import query_priority
from query_observation import record_stage

PREFIX = "/api/open/crm/v1"
MAX_BODY_BYTES = 256 * 1024
REASONS = frozenset({"classification_unknown", "source_conflict", "source_not_ready",
                     "source_unavailable", "contract_not_verified", "dependency_unavailable",
                     "zero_denominator", "attribution_incomplete"})


def period(start, end):
    """Internal inclusive Beijing dates -> provider exclusive next midnight."""
    try:
        first, last = date.fromisoformat(start), date.fromisoformat(end)
        if first < date(2000, 1, 1) or first > last:
            raise ValueError()
        return {"start": f"{first.isoformat()}T00:00:00+08:00",
                "end": f"{(last + timedelta(days=1)).isoformat()}T00:00:00+08:00"}
    except (ValueError, TypeError, OverflowError):
        raise OpenPlatformError(400, "OPEN_PLATFORM_QUERY_INVALID_SCOPE")


class StatisticsQueries:
    def __init__(self, request, slots, coalesce=None):
        self.request, self.slots, self.coalesce = request, slots, coalesce

    @contextmanager
    def _admitted(self, deadline):
        started = time.monotonic()
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise OpenPlatformError(503, "OPEN_PLATFORM_QUERY_STATS_BUSY")
        if hasattr(self.slots, 'admit'):
            entered = False
            try:
                with self.slots.admit(query_priority.get(), timeout=min(8,remaining)):
                    entered = True
                    record_stage('statisticsSlotWaitMs',(time.monotonic()-started)*1000)
                    yield
            except OpenPlatformError as error:
                if not entered:
                    record_stage('statisticsSlotWaitMs',(time.monotonic()-started)*1000)
                    raise OpenPlatformError(503, "OPEN_PLATFORM_QUERY_STATS_BUSY") from None
                raise
            return
        acquired = self.slots.acquire(timeout=max(0,min(8,remaining)))
        record_stage('statisticsSlotWaitMs',(time.monotonic()-started)*1000)
        if not acquired:
            raise OpenPlatformError(503, "OPEN_PLATFORM_QUERY_STATS_BUSY")
        try:
            yield
        finally:
            self.slots.release()

    def _request(self, path, payload, deadline):
        if len(json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode()) > MAX_BODY_BYTES:
            raise OpenPlatformError(400, "OPEN_PLATFORM_QUERY_INVALID_SCOPE")
        def read():
            with self._admitted(deadline):
                if time.monotonic() >= deadline:
                    raise OpenPlatformError(503, "OPEN_PLATFORM_SEARCH_QUERY_BUDGET")
                return self.request("POST", PREFIX + path, payload, deadline=deadline)

        if self.coalesce is None:
            return read()
        # Queue once per identical wire query. Distinct consumers still
        # validate their own scope and may detach without cancelling others.
        key = json.dumps(["statistics", query_priority.get(), path, payload], sort_keys=True)
        return self.coalesce(key, read, wait_timeout=max(0, deadline - time.monotonic()))
