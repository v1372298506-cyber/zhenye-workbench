import json
import threading
import unittest
from unittest.mock import patch

from open_platform import OpenPlatformClient, OpenPlatformError, OpenPlatformSettings
from query_observation import observe_source, source_timings
from source_pacing import PacingStopped, SourcePacer


CUSTOMERS = "/api/open/crm/v1/customers/search"
DEALS = "/api/open/crm/v1/deals/search"
STATS = "/api/open/crm/v1/analytics/query"
BATCH = STATS + "/batch"


class Clock:
    def __init__(self):
        self.now = 100.0

    def __call__(self):
        return self.now


class ObservedCondition(threading.Condition):
    def __init__(self, lock=None):
        super().__init__(lock)
        self.waiting = threading.Event()
        self.waits = []

    def wait(self, timeout=None):
        self.waits.append(timeout)
        self.waiting.set()
        return super().wait(timeout)


class SourcePacingTest(unittest.TestCase):
    def setUp(self):
        self.clock = Clock()
        self.condition = ObservedCondition()
        self.cooldowns = [0.0, 0.0]
        self.pacer = SourcePacer(.3, clock=self.clock, condition=self.condition, cooldowns=lambda: self.cooldowns)

    def advance(self, seconds):
        with self.condition:
            self.clock.now += seconds
            self.condition.notify_all()

    def worker(self, path, *, independent=True, statistics=False, deadline=None):
        result = []
        completed = threading.Event()

        def read():
            try:
                result.append(self.pacer.acquire(path, independent=independent, statistics=statistics, deadline=deadline))
            except PacingStopped as error:
                result.append(str(error))
            finally:
                completed.set()

        self.condition.waiting.clear()
        thread = threading.Thread(target=read, daemon=True)
        thread.start()
        self.assertTrue(self.condition.waiting.wait(1))
        self.assertFalse(completed.is_set())
        return thread, completed, result

    def test_different_documented_paths_avoid_original_application_spacing(self):
        starts = [self.pacer.acquire(path, independent=True) for path in (CUSTOMERS, DEALS, STATS)]
        self.assertEqual(starts, [100.0, 100.0, 100.0])
        self.assertEqual(len(self.pacer._starts), 3)
        # The old global .3s spacing required starts at 100,100.3,100.6.
        # This is a deterministic pacing improvement, not a network benchmark.

    def test_waiting_page_does_not_hold_lock_or_block_ready_other_path(self):
        self.pacer.acquire(CUSTOMERS, independent=True)
        thread, done, result = self.worker(CUSTOMERS)
        self.assertEqual(self.pacer.acquire(DEALS, independent=True), 100)
        self.assertFalse(done.is_set())
        self.advance(.3)
        self.assertTrue(done.wait(1))
        thread.join(1)
        self.assertEqual(result, [100.3])

    def test_same_path_cannot_start_inside_original_interval(self):
        self.pacer.acquire(CUSTOMERS, independent=True)
        with self.assertRaisesRegex(PacingStopped, "DEADLINE"):
            self.pacer.acquire(CUSTOMERS, independent=True, deadline=100.29)
        self.assertEqual(len(self.pacer._starts), 1)
        self.advance(.3)
        self.assertEqual(self.pacer.acquire(CUSTOMERS, independent=True), 100.3)

    def test_per_path_starts_stay_below_documented_fifty_per_ten_seconds(self):
        starts = []
        for _ in range(100):
            starts.append(self.pacer.acquire(CUSTOMERS, independent=True))
            self.advance(.300001)
        self.assertTrue(all(sum(now - 10 < start <= now for start in starts) <= 50 for now in starts))
        self.assertEqual(self.pacer.application_limit, 200)

    def test_cursor_pages_can_burst_but_keep_a_conservative_rolling_path_limit(self):
        pacer = SourcePacer(.3, clock=self.clock, condition=self.condition, paged_paths=(DEALS,))
        pacer.acquire(DEALS, independent=True)
        self.advance(.125)
        with self.assertRaisesRegex(PacingStopped, "DEADLINE"):
            pacer.acquire(DEALS, independent=True, deadline=100.2)
        for _ in range(32):
            pacer.acquire(DEALS, independent=True, continuation=True)
            self.advance(.125)
        pacer.acquire(CUSTOMERS, independent=True)
        with self.assertRaisesRegex(PacingStopped, "DEADLINE"):
            pacer.acquire(DEALS, independent=True, continuation=True, deadline=109.999)
        self.clock.now = 110
        self.assertEqual(pacer.acquire(DEALS, independent=True, continuation=True), 110)
        self.assertEqual(len(pacer._starts), 35)

    def test_slower_override_still_spaces_continuations(self):
        pacer = SourcePacer(.6, clock=self.clock, condition=self.condition, paged_paths=(DEALS,))
        pacer.acquire(DEALS, independent=True)
        with self.assertRaisesRegex(PacingStopped, "DEADLINE"):
            pacer.acquire(DEALS, independent=True, continuation=True, deadline=100.3)

    def test_all_paths_share_original_conservative_rolling_minute_total(self):
        for index in range(200):
            self.pacer.acquire("known-path-" + str(index % 24), independent=True)
            if index % 24 == 23:
                self.advance(.300001)
        self.assertEqual(len(self.pacer._starts), 200)
        with self.assertRaisesRegex(PacingStopped, "DEADLINE"):
            self.pacer.acquire("known-path-extra", independent=True, deadline=self.clock.now + 1)
        with self.assertRaisesRegex(PacingStopped, "DEADLINE"):
            self.pacer.acquire("unknown-path", independent=False, deadline=self.clock.now + 1)
        self.assertEqual(len(self.pacer._starts), 200)
        self.advance(60)
        self.pacer.acquire("known-path-extra", independent=True)
        self.assertEqual(len(self.pacer._starts), 1)

    def test_rolling_budget_does_not_reset_at_a_fixed_minute_boundary(self):
        self.pacer._starts.extend([100.0] * 200)
        self.clock.now = 159.999
        with self.assertRaisesRegex(PacingStopped, "DEADLINE"):
            self.pacer.acquire(CUSTOMERS, independent=True, deadline=159.9999)
        self.assertEqual(len(self.pacer._starts), 200)
        self.clock.now = 160.0
        self.pacer.acquire(CUSTOMERS, independent=True)
        self.assertEqual(list(self.pacer._starts), [160.0])

    def test_same_path_waiters_are_fifo_without_blocking_other_paths(self):
        self.pacer.acquire(CUSTOMERS, independent=True)
        first, first_done, first_result = self.worker(CUSTOMERS)
        second, second_done, second_result = self.worker(CUSTOMERS)
        self.assertEqual(self.pacer.acquire(DEALS, independent=True), 100)
        self.advance(.3)
        self.assertTrue(first_done.wait(1))
        self.assertFalse(second_done.is_set())
        self.advance(.3)
        self.assertTrue(second_done.wait(1))
        first.join(1); second.join(1)
        self.assertEqual(first_result, [100.3])
        self.assertAlmostEqual(second_result[0], 100.6)

    def test_slower_config_keeps_an_equally_slow_application_total(self):
        for interval, expected in ((1.1, 54), (2, 30), (60, 1), (90, 1), (.1, 200), (float("nan"), 54), (float("inf"), 54)):
            pacer = SourcePacer(interval)
            self.assertEqual(pacer.application_limit, expected)
            self.assertGreaterEqual(pacer.interval, .3)

    def test_interval_over_one_minute_preserves_global_gap_across_known_paths(self):
        pacer = SourcePacer(90, clock=self.clock, condition=self.condition)
        self.assertEqual(pacer.acquire(CUSTOMERS, independent=True), 100)
        self.clock.now = 160
        with self.assertRaisesRegex(PacingStopped, "DEADLINE"):
            pacer.acquire(DEALS, independent=True, deadline=160.1)
        self.assertEqual(pacer._tickets, {})
        self.assertEqual(list(pacer._starts), [])
        self.assertEqual(pacer._last_any, 100)
        self.clock.now = 190
        self.assertEqual(pacer.acquire(DEALS, independent=True, deadline=191), 190)
        self.assertEqual(list(pacer._starts), [190])
        self.assertEqual(pacer._last_by_path, {})

    def test_unknown_paths_use_same_total_and_original_global_spacing(self):
        self.pacer.acquire(CUSTOMERS, independent=True)
        with self.assertRaisesRegex(PacingStopped, "DEADLINE"):
            self.pacer.acquire("not-a-documented-path", independent=False, deadline=100.29)
        self.advance(.3)
        self.pacer.acquire("not-a-documented-path", independent=False)
        with self.assertRaisesRegex(PacingStopped, "DEADLINE"):
            self.pacer.acquire(DEALS, independent=True, deadline=100.59)
        self.assertEqual(len(self.pacer._starts), 2)
        self.assertNotIn("not-a-documented-path", self.pacer._last_by_path)

    def test_unknown_waiter_is_not_starved_by_new_ready_paths(self):
        self.pacer.acquire(CUSTOMERS, independent=True)
        legacy, legacy_done, legacy_result = self.worker("unknown", independent=False)
        later, later_done, later_result = self.worker(DEALS)
        self.assertFalse(legacy_done.is_set())
        self.assertFalse(later_done.is_set())
        self.advance(.3)
        self.assertTrue(legacy_done.wait(1))
        self.assertFalse(later_done.is_set())
        self.advance(.3)
        self.assertTrue(later_done.wait(1))
        legacy.join(1); later.join(1)
        self.assertEqual(legacy_result, [100.3])
        self.assertAlmostEqual(later_result[0], 100.6)

    def test_global_cooldown_wakes_existing_waiters_without_transport(self):
        self.pacer.acquire(CUSTOMERS, independent=True)
        thread, done, result = self.worker(CUSTOMERS)
        with self.condition:
            self.cooldowns[0] = 400
            self.condition.notify_all()
        self.assertTrue(done.wait(1))
        thread.join(1)
        self.assertEqual(result, ["GLOBAL_COOLDOWN"])
        self.assertEqual(len(self.pacer._starts), 1)

    def test_statistics_cooldown_is_separate_from_ordinary_paths(self):
        self.pacer.acquire(STATS, independent=True, statistics=True)
        thread, done, result = self.worker(STATS, statistics=True)
        with self.condition:
            self.cooldowns[1] = 102
            self.condition.notify_all()
        self.assertTrue(done.wait(1))
        self.assertEqual(result, ["STATISTICS_COOLDOWN"])
        self.assertEqual(self.pacer.acquire(CUSTOMERS, independent=True), 100)
        thread.join(1)

    def test_waiting_is_not_a_zero_timeout_busy_poll(self):
        self.pacer.acquire(CUSTOMERS, independent=True)
        thread, done, _result = self.worker(CUSTOMERS)
        self.assertTrue(self.condition.waits)
        self.assertTrue(all(timeout is None or timeout > 0 for timeout in self.condition.waits))
        self.advance(.3)
        self.assertTrue(done.wait(1))
        thread.join(1)

    def test_deadline_removes_ticket_and_does_not_consume_budget(self):
        self.pacer.acquire(CUSTOMERS, independent=True)
        with self.assertRaisesRegex(PacingStopped, "DEADLINE"):
            self.pacer.acquire(CUSTOMERS, independent=True, deadline=100.01)
        self.assertEqual(self.pacer._tickets, {})
        self.assertEqual(len(self.pacer._starts), 1)


class SourcePacingClientTest(unittest.TestCase):
    def settings(self, enabled=True):
        return OpenPlatformSettings("https://example.test", "fake-key", "fake-secret", "offline", "2024-01-01",
                                    request_interval_seconds=.3, retry_max_attempts=0,
                                    request_timeout_seconds=5, request_deadline_seconds=6, per_path_pacing=enabled)

    def test_legacy_default_is_not_enabled_or_changed(self):
        self.assertFalse(OpenPlatformSettings("https://example.test", "fake", "fake", "offline", "2024-01-01").per_path_pacing)
        client = OpenPlatformClient(self.settings(False), lambda *_args: (200, b'{}', 'application/json'))
        with patch("open_platform.time.monotonic", return_value=100):
            client.request("POST", CUSTOMERS, {})
            with self.assertRaises(OpenPlatformError):
                client.request("POST", DEALS, {}, deadline=100.1)

    def test_verified_search_configuration_enables_pacing_without_new_io_or_capacity(self):
        from search_query import SearchQueries
        for raw, interval, total in ((".3", .3, 200), (".1", .3, 200), ("2", 2, 30)):
            with self.subTest(interval=raw), patch.dict("os.environ", {"OPEN_PLATFORM_DIRECT_SEARCH_INTERVAL_SECONDS":raw}, clear=True), patch("search_query.OpenPlatformSettings.from_env", return_value=self.settings(False)), patch("legacy_mirror.CrmMirror") as mirror, patch.object(OpenPlatformClient, "_urlopen") as transport:
                reader = SearchQueries.configured()
                self.assertTrue(reader.client.settings.per_path_pacing)
                self.assertEqual(reader.client.settings.request_interval_seconds, interval)
                self.assertEqual(reader.client.settings.retry_max_attempts, 0)
                self.assertEqual(reader.client.settings.request_timeout_seconds, 5)
                self.assertEqual(reader.client.settings.request_deadline_seconds, 6)
                self.assertEqual(reader.client._source_pacer.application_limit, total)
                self.assertEqual(reader.scheduler.capacity, 4)
                self.assertEqual(reader.budget_seconds, 40)
                self.assertEqual(reader.statistics.slots.capacity, 2)
                with reader.statistics.slots.admit(), reader.statistics.slots.admit():
                    with reader.statistics.slots.try_admit() as extra:
                        self.assertFalse(extra)
                self.assertEqual(reader.statistics.slots.active, 0)
                mirror.assert_not_called(); transport.assert_not_called()

    def test_known_paths_start_without_unrelated_spacing_and_failures_stay_private(self):
        calls = []
        client = OpenPlatformClient(self.settings(), lambda request, timeout: (calls.append(request.full_url) or (200, b'{}', 'application/json')))
        with patch("open_platform.time.monotonic", return_value=100), observe_source():
            client.request("POST", CUSTOMERS, {"customer_id": ["private-id"]})
            client.request("POST", DEALS, {})
            self.assertEqual(len(calls), 2)
            with self.assertRaises(OpenPlatformError) as caught:
                client.request("POST", CUSTOMERS, {}, deadline=100.1)
            self.assertEqual(caught.exception.detail, "OPEN_PLATFORM_QUERY_BUSY")
            value = json.dumps(source_timings())
            for forbidden in ("fake-key", "fake-secret", "private-id"):
                self.assertNotIn(forbidden, value)
            self.assertEqual(source_timings()["customers/search"]["statuses"], {"200": 1, "LOCAL_503": 1})

    def test_global_429_notifies_waiting_request_and_no_extra_transport_is_sent(self):
        clock = Clock(); calls = []
        def transport(request, timeout):
            calls.append(request.full_url)
            return (429, b'private body', 'application/json', {'retry-after': '7'}) if request.full_url.endswith(DEALS) else (200, b'{}', 'application/json')
        client = OpenPlatformClient(self.settings(), transport)
        condition = ObservedCondition(client._rate_lock)
        client._rate_condition = condition
        client._source_pacer = SourcePacer(.3, condition=condition, clock=clock,
                                         cooldowns=lambda: (client._rate_limited_until, client._statistics_limited_until))
        result = []; completed = threading.Event()
        def read():
            try: client.request("POST", CUSTOMERS, {})
            except OpenPlatformError as error: result.append(error.detail)
            finally: completed.set()
        with patch("open_platform.time.monotonic", side_effect=clock):
            client.request("POST", CUSTOMERS, {})
            worker = threading.Thread(target=read, daemon=True); worker.start()
            self.assertTrue(condition.waiting.wait(1))
            with self.assertRaises(OpenPlatformError): client.request("POST", DEALS, {})
            self.assertTrue(completed.wait(1)); worker.join(1)
        self.assertEqual(len(calls), 2)
        self.assertEqual(result, ["OPEN_PLATFORM_RATE_LIMITED"])
        self.assertEqual(client._rate_limited_until, 107)

    def test_statistics_busy_429_does_not_cool_down_ordinary_requests(self):
        def transport(request, timeout):
            if request.full_url.endswith(STATS):
                return 429, json.dumps({'detail':'统计查询繁忙（排队已满/等待超时）'}).encode(), 'application/json', {'Retry-After':'2'}
            return 200, b'{}', 'application/json'
        client = OpenPlatformClient(self.settings(), transport)
        with patch("open_platform.time.monotonic", return_value=100):
            with self.assertRaises(OpenPlatformError) as error: client.request("POST", STATS, {})
            self.assertEqual(error.exception.detail, "OPEN_PLATFORM_QUERY_STATS_BUSY")
            self.assertEqual(client._rate_limited_until, 0)
            with self.assertRaises(OpenPlatformError): client.request("POST", BATCH, {})
            self.assertEqual(client.request("POST", CUSTOMERS, {}), {})


if __name__ == "__main__":
    unittest.main()
