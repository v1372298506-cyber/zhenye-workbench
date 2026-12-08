"""Metadata-only source admission. No credentials, payloads or CRM results.

Known read paths may have independent spacing, but every start consumes the
same conservative rolling application budget. Waiting releases the condition
lock, so a delayed page cannot hold unrelated paths or a new 429 cooldown.
"""
from collections import deque
import math
import threading
import time


class PacingStopped(RuntimeError):
    pass


class SourcePacer:
    WINDOW_SECONDS = 60.0
    PATH_WINDOW_SECONDS = 10.0
    PAGE_INTERVAL_SECONDS = .125
    LEGACY = "legacy"

    def __init__(self, interval, *, condition=None, clock=None, cooldowns=None, paged_paths=()):
        # Per-path use is explicitly enabled by the caller only for its known
        # credential contract. Unknown/invalid pacing never creates an unlimited
        # bucket; it falls back to a slower conservative interval.
        interval = float(interval)
        self.interval = max(.3, interval) if math.isfinite(interval) and interval > 0 else 1.1
        self.application_limit = max(1, min(200, math.floor(self.WINDOW_SECONDS / self.interval)))
        self.condition = condition or threading.Condition()
        self.clock = clock or time.monotonic
        self.cooldowns = cooldowns or (lambda: (0.0, 0.0))
        self._starts = deque()
        self._last_by_path = {}
        # Cursor reads may use a shorter gap at the default setting, while
        # staying at the previous sustained per-path rate and app-wide quota.
        self._paged_starts = {path: deque() for path in paged_paths} if self.interval == .3 else {}
        self._paged_limit = math.floor(self.PATH_WINDOW_SECONDS / self.interval)
        self._last_any = float("-inf")
        self._last_legacy = float("-inf")
        self._tickets = {}
        self._sequence = 0

    def _ready_at(self, ticket):
        path, continuation = self._tickets[ticket]
        if path == self.LEGACY:
            return self._last_any + self.interval
        interval = self.PAGE_INTERVAL_SECONDS if continuation else self.interval
        ready = max(self._last_by_path.get(path, float("-inf")) + interval, self._last_legacy + self.interval)
        starts = self._paged_starts.get(path)
        if starts and len(starts) >= self._paged_limit:
            ready = max(ready, starts[0] + self.PATH_WINDOW_SECONDS)
        return ready

    def _head(self, ticket):
        path = self._tickets[ticket][0]
        return not any(sequence < ticket and value[0] == path for sequence, value in self._tickets.items())

    def _legacy_before(self, ticket):
        return any(sequence < ticket and value[0] == self.LEGACY for sequence, value in self._tickets.items())

    def _eligible(self, ticket, now):
        return self._head(ticket) and not self._legacy_before(ticket) and self._ready_at(ticket) <= now

    def acquire(self, path, *, independent, statistics=False, deadline=None, cancel_check=None, continuation=False):
        # A one-per-minute budget alone is not conservative when the original
        # interval exceeds a minute (e.g. 90s). Preserve that full global gap,
        # even between different documented paths, rather than rounding it down.
        key = path if independent and self.interval <= self.WINDOW_SECONDS else self.LEGACY
        with self.condition:
            ticket = self._sequence
            self._sequence += 1
            self._tickets[ticket] = (key, continuation and key in self._paged_starts)
            self.condition.notify_all()
            try:
                while True:
                    if cancel_check is not None:cancel_check()
                    now = self.clock()
                    global_until, statistics_until = self.cooldowns()
                    if now < global_until:
                        raise PacingStopped("GLOBAL_COOLDOWN")
                    if statistics and now < statistics_until:
                        raise PacingStopped("STATISTICS_COOLDOWN")
                    if deadline is not None and now >= deadline:
                        raise PacingStopped("DEADLINE")
                    while self._starts and self._starts[0] <= now - self.WINDOW_SECONDS:
                        self._starts.popleft()
                    for starts in self._paged_starts.values():
                        while starts and starts[0] <= now - self.PATH_WINDOW_SECONDS:
                            starts.popleft()
                    capacity = len(self._starts) < self.application_limit
                    eligible = [sequence for sequence in self._tickets if self._eligible(sequence, now)] if capacity else []
                    if eligible and ticket == min(eligible):
                        self._starts.append(now)
                        self._last_any = now
                        if key == self.LEGACY:
                            self._last_legacy = now
                        else:
                            self._last_by_path[key] = now
                            if key in self._paged_starts:
                                self._paged_starts[key].append(now)
                        return now

                    # Each blocked path has one timer-bearing head. Followers
                    # wait for notifications, not repeated zero-delay polling.
                    # An unknown-path waiter is a serial barrier for newer
                    # arrivals, so conservative fallback cannot starve forever.
                    timeout = None
                    if self._head(ticket) and not self._legacy_before(ticket):
                        ready = self._ready_at(ticket)
                        if not capacity:
                            ready = max(ready, self._starts[0] + self.WINDOW_SECONDS)
                        if ready > now:
                            timeout = ready - now
                    if deadline is not None:
                        remaining = deadline - now
                        if timeout is not None and timeout > remaining:
                            raise PacingStopped("DEADLINE")
                        timeout = min(timeout, remaining) if timeout is not None else remaining
                    self.condition.wait(timeout=min(.05,timeout) if cancel_check is not None and timeout is not None else .05 if cancel_check is not None else timeout)
            finally:
                self._tickets.pop(ticket, None)
                self.condition.notify_all()
