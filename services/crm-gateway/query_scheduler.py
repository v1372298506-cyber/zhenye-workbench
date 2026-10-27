"""Bounded request admission. Never caches data or expands provider quotas."""
from contextlib import contextmanager
from contextvars import ContextVar
import threading
import time

from open_platform import OpenPlatformError

query_priority = ContextVar('crm_query_priority', default='interactive')
query_request_id = ContextVar('crm_query_request_id', default=None)
PRIORITIES = {'interactive': 0, 'reference': 1, 'background': 2}


class QueryScheduler:
    def __init__(self, capacity=4, max_pending=24):
        self.capacity = capacity
        self.max_pending = max_pending
        self.condition = threading.Condition()
        self.waiters = []
        self.active = 0
        self.references = 0
        self.background = 0
        self.sequence = 0

    def _eligible(self, ticket):
        rank, _ = ticket
        if self.active >= self.capacity:
            return False
        # Keep at least two slots for the visible page, at most one background
        # inspection. Query completion does not populate any result cache.
        if rank > 0 and self.references >= max(1, self.capacity - 2):
            return False
        if rank == 2 and self.background:
            return False
        eligible = [other for other in self.waiters if not (other[0] > 0 and self.references >= max(1, self.capacity - 2)) and not (other[0] == 2 and self.background)]
        return bool(eligible) and ticket == min(eligible)

    @contextmanager
    def try_admit(self, priority='interactive'):
        """Borrow an idle lane, never queue ahead of existing user reads."""
        rank = PRIORITIES.get(priority, 0)
        admitted = False
        with self.condition:
            if len(self.waiters) < self.max_pending:
                self.sequence += 1
                ticket = (rank, self.sequence)
                self.waiters.append(ticket)
                admitted = self._eligible(ticket)
                self.waiters.remove(ticket)
                if admitted:
                    self.active += 1
                    self.references += int(rank > 0)
                    self.background += int(rank == 2)
                self.condition.notify_all()
        try:
            yield admitted
        finally:
            if admitted:
                with self.condition:
                    self.active -= 1
                    self.references -= int(rank > 0)
                    self.background -= int(rank == 2)
                    self.condition.notify_all()

    @contextmanager
    def admit(self, priority='interactive', timeout=8):
        from query_lifecycle import check_cancelled,current_work
        check_cancelled()
        rank = PRIORITIES.get(priority, 0)
        deadline = time.monotonic() + timeout
        with self.condition:
            # Do not fill FastAPI's entire sync thread pool with queued work.
            if len(self.waiters) >= self.max_pending or rank > 0 and sum(item[0] > 0 for item in self.waiters) >= 8:
                raise OpenPlatformError(503, 'OPEN_PLATFORM_QUERY_QUEUE_FULL')
            self.sequence += 1
            ticket = (rank, self.sequence)
            self.waiters.append(ticket)
            self.condition.notify_all()
            try:
                while not self._eligible(ticket):
                    check_cancelled()
                    remaining = deadline - time.monotonic()
                    if remaining <= 0:
                        raise OpenPlatformError(503, 'OPEN_PLATFORM_QUERY_QUEUE_TIMEOUT')
                    self.condition.wait(min(.05,remaining) if current_work.get() is not None else remaining)
                check_cancelled()
                self.active += 1
                self.references += int(rank > 0)
                self.background += int(rank == 2)
            finally:
                self.waiters.remove(ticket)
                self.condition.notify_all()
        try:
            yield
        finally:
            with self.condition:
                self.active -= 1
                self.references -= int(rank > 0)
                self.background -= int(rank == 2)
                self.condition.notify_all()
