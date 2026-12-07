"""Offline v17 contracts; no credentials, external network, or data storage."""
import copy
import json
import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch

from open_platform import OpenPlatformClient, OpenPlatformError, OpenPlatformSettings
from query_observation import observe_source, source_timings
from search_query import SearchQueries
from statistics_query import CONTRACT, StatisticsQueries, count_query, period
from test_search_query import Provider


def metric(value="2", reason=None):
    return {"status": "unavailable" if reason else "ok", "value": None if reason else value, "reason": reason}


def meta(window=None):
    value = {"contract_version": CONTRACT, "request_id": "offline-test"}
    if window:
        value.update(effective_period=copy.deepcopy(window), consistency="source_snapshot",
                     watermark_status="unknown", data_complete_through=None)
    return value


def response_for(payload):
    if "queries" in payload:
        return {"results": [{"key": item["key"], "metrics": {key: metric() for key in item["query"]["metrics"]},
                             **{key: value for key, value in meta(item["query"]["period"]).items() if key in {"effective_period", "watermark_status", "data_complete_through"}}}
                            for item in reversed(payload["queries"])], "meta": meta()}
    return {"results": [{"metrics": {key: metric() for key in payload["metrics"]}}], "meta": meta(payload["period"])}


class StatisticsContractTest(unittest.TestCase):
    def query(self):
        return count_query("2024-01-01", "2026-09-30", ["9007199254740993123"], ["dispatch_customer_count"])

    def test_time_is_beijing_exclusive_next_day_and_ids_remain_strings(self):
        query = self.query()
        self.assertEqual(query["period"], {"start": "2024-01-01T00:00:00+08:00", "end": "2026-10-01T00:00:00+08:00"})
        self.assertEqual(period("2024-02-29", "2024-02-29")["end"], "2024-03-01T00:00:00+08:00")
        self.assertEqual(query["scope"], {"employee_ids": ["9007199254740993123"]})

    def test_empty_scope_unsupported_metrics_and_bad_dates_never_reach_platform(self):
        for ids in ([], [1], ["0"], ["-1"], [True], ["1"] * 1001):
            with self.subTest(ids=str(ids)[:20]), self.assertRaises(OpenPlatformError):
                count_query("2026-01-01", "2026-02-01", ids, ["lead_count"])
        for metrics in ([], ["deal_gmv"], ["valid_customers"], ["dispatch_projects"]):
            with self.assertRaises(OpenPlatformError):
                count_query("2026-01-01", "2026-02-01", ["1"], metrics)
        for start, end in (("1999-01-01", "2026-01-01"), ("2026-02-30", "2026-03-01"), ("2026-02-02", "2026-01-01")):
            with self.assertRaises(OpenPlatformError): period(start, end)

    def test_single_summary_accepts_unknown_watermark_without_claiming_freshness(self):
        seen = []
        def request(method, path, payload, **kwargs):
            seen.append(path)
            return response_for(payload)
        result = StatisticsQueries(request, threading.BoundedSemaphore(2)).counts([self.query()], time.monotonic() + 5)
        self.assertEqual(result, [{"dispatch_customer_count": 2}])
        self.assertTrue(seen[0].endswith("/aggregates/performance"))

    def test_twenty_item_chunks_and_reordered_keys_keep_original_results(self):
        batches = []
        def request(method, path, payload, **kwargs):
            batches.append(len(payload["queries"]))
            result = response_for(payload)
            for row in result["results"]:
                row["metrics"]["dispatch_customer_count"] = metric(str(int(row["key"]) + 1))
            return result
        result = StatisticsQueries(request, threading.BoundedSemaphore(2)).counts([self.query()] * 44, time.monotonic() + 5)
        self.assertEqual(batches, [20, 20, 4])
        self.assertEqual([row["dispatch_customer_count"] for row in result], list(range(1, 45)))

    def test_body_size_limit_can_split_before_twenty_large_scopes(self):
        query = count_query("2024-01-01", "2026-09-30", [str(9007199254740993000 + index) for index in range(1000)], ["dispatch_customer_count"])
        sizes = []
        def request(method, path, payload, **kwargs):
            sizes.append(len(json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode()))
            return response_for(payload)
        results = StatisticsQueries(request, threading.BoundedSemaphore(2)).counts([query] * 20, time.monotonic() + 5)
        self.assertGreater(len(sizes), 1); self.assertTrue(all(size <= 256 * 1024 for size in sizes))
        self.assertEqual(len(results), 20); self.assertTrue(all(row["dispatch_customer_count"] == 2 for row in results))

    def test_bad_response_is_never_zero_or_partial_success(self):
        changes = [
            lambda row: row["meta"].update(contract_version="unknown"),
            lambda row: row["meta"]["effective_period"].update(end="2026-09-30T00:00:00+08:00"),
            lambda row: row["meta"].update(data_complete_through="2026-01-01"),
            lambda row: row.update(results=[]),
            lambda row: row["results"][0]["metrics"].clear(),
        ]
        for value in (2, "2.0", "NaN", "-1", None, True, "02", "9007199254740992"):
            changes.append(lambda row, value=value: row["results"][0]["metrics"].update(dispatch_customer_count=metric(value)))
        for change in changes:
            def request(method, path, payload, **kwargs):
                response = response_for(payload); change(response); return response
            result = StatisticsQueries(request, threading.BoundedSemaphore(2)).counts([self.query()], time.monotonic() + 5)
            self.assertEqual(result[0]["error"]["detail"], "OPEN_PLATFORM_QUERY_STATS_INVALID_RESPONSE")

    def test_unknown_or_duplicate_batch_key_is_rejected(self):
        for broken in ("duplicate", "foreign"):
            def request(method, path, payload, **kwargs):
                response = response_for(payload)
                response["results"][0]["key"] = response["results"][1]["key"] if broken == "duplicate" else "private-id"
                return response
            result = StatisticsQueries(request, threading.BoundedSemaphore(2)).counts([self.query()] * 2, time.monotonic() + 5)
            self.assertTrue(all(row["error"]["detail"] == "OPEN_PLATFORM_QUERY_STATS_INVALID_RESPONSE" for row in result))

    def test_unavailable_item_does_not_contaminate_another_batch_item(self):
        def request(method, path, payload, **kwargs):
            result = response_for(payload)
            result["results"][0]["metrics"]["dispatch_customer_count"] = metric(reason="source_conflict")
            return result
        result = StatisticsQueries(request, threading.BoundedSemaphore(2)).counts([self.query()] * 2, time.monotonic() + 5)
        self.assertEqual(result[0], {"dispatch_customer_count": 2})
        self.assertEqual(result[1]["dispatch_customer_count"]["error"]["detail"], "OPEN_PLATFORM_QUERY_STATS_SOURCE_CONFLICT")

    def test_completed_chunks_survive_later_failure_and_slots_release(self):
        slots = threading.BoundedSemaphore(2)
        def request(method, path, payload, **kwargs):
            if len(payload.get("queries", [])) != 20:
                raise OpenPlatformError(503, "OPEN_PLATFORM_QUERY_STATS_BUSY")
            return response_for(payload)
        results = StatisticsQueries(request, slots).counts([self.query()] * 21, time.monotonic() + 5)
        self.assertTrue(all("dispatch_customer_count" in row for row in results[:20]))
        self.assertIn("error", results[20])
        self.assertTrue(slots.acquire(False)); self.assertTrue(slots.acquire(False)); slots.release(); slots.release()

    def test_maximum_two_statistics_requests_even_from_four_outer_queries(self):
        lock = threading.Lock(); active = 0; peak = 0
        def request(method, path, payload, **kwargs):
            nonlocal active, peak
            with lock: active += 1; peak = max(peak, active)
            time.sleep(.01)
            with lock: active -= 1
            return response_for(payload)
        reader = StatisticsQueries(request, threading.BoundedSemaphore(2))
        with ThreadPoolExecutor(max_workers=4) as executor:
            results = list(executor.map(lambda _: reader.counts([self.query()], time.monotonic() + 5), range(4)))
        self.assertEqual(peak, 2); self.assertTrue(all(row[0]["dispatch_customer_count"] == 2 for row in results))


class StatisticsProvider(Provider):
    def __init__(self):
        super().__init__()
        for row in self.datasets["channels"]: row["enable_flag"] = 1
        self.stats_error = None
        self.stat_value = "2"
        self.stat_reason = None

    def request(self, method, path, payload):
        if "/aggregates/" not in path:
            return super().request(method, path, payload)
        self.calls.append((method, path, copy.deepcopy(payload)))
        if self.stats_error:
            raise OpenPlatformError(self.stats_error, "OPEN_PLATFORM_ACCESS_DENIED" if self.stats_error == 403 else "OPEN_PLATFORM_QUERY_STATS_BUSY")
        response = response_for(payload)
        for row in response["results"]:
            row["metrics"]["dispatch_customer_count"] = metric(self.stat_value, self.stat_reason)
        return response


class HistoricalStatisticsTest(unittest.TestCase):
    def test_uses_statistics_but_keeps_current_customer_deal_basis_and_narrow_intersection(self):
        provider = StatisticsProvider(); reader = SearchQueries(provider)
        row = reader.historical_summary("2024-01-01", "2026-09-30", "ZHENYAN", ["1"])
        # No October deals: don't fetch a single dispatch record just to count history.
        self.assertEqual(row["dispatch_customers"], 2); self.assertEqual(row["deal_amount"], 0)
        self.assertFalse(any(path.endswith("/dispatches/search") for _, path, _ in provider.calls))
        provider.calls.clear()
        row = reader.historical_summary("2024-01-01", "2026-10-13", "ZHENYAN", ["1"])
        self.assertEqual(row["deal_amount"], .3); self.assertEqual(row["deal_orders"], 2)
        self.assertEqual(row["dispatch_deal_customers"], 1)
        self.assertEqual(row["dispatch_count_source"], "OPEN_PLATFORM_STATISTICS")
        dispatch_queries = [body for _, path, body in provider.calls if path.endswith("/dispatches/search")]
        self.assertEqual(len(dispatch_queries), 1)
        self.assertEqual(dispatch_queries[0]["customer_id"], ["103"])
        self.assertEqual(dispatch_queries[0]["channel_id"], ["10"])
        self.assertEqual(dispatch_queries[0]["create_time"], ["2024-01-01 00:00:00", "2026-10-13 23:59:59"])
        self.assertNotIn("data_as_of", row); self.assertEqual(reader._flights, {})

    def test_no_completed_result_cache_and_no_change_to_normal_summary(self):
        provider = StatisticsProvider(); reader = SearchQueries(provider)
        reader.historical_summary("2024-01-01", "2026-10-13", "ZHENYAN", ["1"])
        first = len(provider.calls)
        reader.historical_summary("2024-01-01", "2026-10-13", "ZHENYAN", ["1"])
        self.assertEqual(len(provider.calls), first * 2)
        provider.calls.clear()
        row = reader.summary("2026-10-13", "2026-10-13", "ZHENYAN", ["1"])
        self.assertEqual(row["valid_customers"], 1)  # Null type remains valid.
        self.assertFalse(any("/aggregates/" in path for _, path, _ in provider.calls))

    def test_follower_deadline_does_not_cancel_owner_or_wait_full_query_budget(self):
        reader = SearchQueries(StatisticsProvider())
        entered, release = threading.Event(), threading.Event()
        def read():
            entered.set(); release.wait(1); return {"ok": True}
        with ThreadPoolExecutor(max_workers=1) as pool:
            owner = pool.submit(reader._coalesce, "deadline-test", read)
            self.assertTrue(entered.wait(1))
            try:
                with self.assertRaises(OpenPlatformError):
                    reader._coalesce("deadline-test", lambda: self.fail("must coalesce"), wait_timeout=0)
                self.assertIn("deadline-test", reader._flights)
            finally:
                release.set()
            self.assertEqual(owner.result(1), {"ok": True})
        self.assertEqual(reader._flights, {})

    def test_disabled_unknown_cross_brand_and_global_scopes_use_original_records(self):
        for case in ("disabled", "unknown", "cross-brand", "global"):
            with self.subTest(case=case):
                provider = StatisticsProvider(); ids = ["1"]; brand = "ZHENYAN"
                if case == "disabled": provider.datasets["channels"][0]["enable_flag"] = 0
                if case == "unknown": provider.datasets["channels"][0].pop("enable_flag")
                if case == "cross-brand": provider.datasets["employees"][0]["managed_channels"].append({"channel_id": 20})
                if case == "global": ids = []; brand = "ALL"
                row = SearchQueries(provider).historical_summary("2024-01-01", "2026-10-13", brand, ids)
                self.assertEqual(row["dispatch_customers"], 2)
                self.assertFalse(any("/aggregates/" in path for _, path, _ in provider.calls))

    def test_permission_failure_falls_back_but_busy_or_invalid_metrics_do_not_fan_out(self):
        for status in (403, 429, 503):
            provider = StatisticsProvider(); provider.stats_error = status
            reader = SearchQueries(provider)
            scope = reader.scope("2024-01-01", "2026-10-13", "ZHENYAN", ["1"])
            results = reader.summaries([scope], historical=True)
            if status == 403:
                self.assertEqual(results[0]["rows"][0]["dispatch_customers"], 2)
            else:
                self.assertIn("error", results[0])
                self.assertFalse(any(path.endswith(("/dispatches/search", "/deals/search")) for _, path, _ in provider.calls))
        for reason in ("source_conflict", "source_unavailable"):
            provider = StatisticsProvider(); provider.stat_reason = reason; reader = SearchQueries(provider)
            result = reader.summaries([reader.scope("2024-01-01", "2026-10-13", "ZHENYAN", ["1"])], True)
            self.assertEqual(result[0]["error"]["detail"], "OPEN_PLATFORM_QUERY_STATS_" + reason.upper())

    def test_team_count_is_one_union_query_not_sum_of_person_counts(self):
        provider = StatisticsProvider(); reader = SearchQueries(provider)
        provider.datasets["employees"][1]["managed_channels"] = [{"channel_id": 10}]
        provider.stat_value = "1"
        row = reader.historical_summary("2024-01-01", "2026-09-30", "ZHENYAN", ["1", "2"])
        self.assertEqual(row["dispatch_customers"], 1)
        stats = [body for _, path, body in provider.calls if "/aggregates/" in path]
        self.assertEqual(len(stats), 1); self.assertEqual(stats[0]["scope"], {"employee_ids": ["1", "2"]})

    def test_employee_reassignment_during_statistics_never_uses_changed_brand_count(self):
        for reason in ("SCOPE_CHANGED", "SCOPE_UNVERIFIED"):
            with self.subTest(reason=reason):
                provider = StatisticsProvider(); original = provider.request
                def request(method, path, payload):
                    response = original(method, path, payload)
                    if "/aggregates/" in path:
                        if reason == "SCOPE_CHANGED":
                            provider.datasets["employees"][0]["managed_channels"].append({"channel_id": 20})
                        else:
                            provider.fail_kind = "employees"
                    return response
                provider.request = request; reader = SearchQueries(provider)
                scope = reader.scope("2024-01-01", "2026-09-30", "ZHENYAN", ["1"])
                result = reader.summaries([scope], True)
                self.assertEqual(result[0]["error"]["detail"], "OPEN_PLATFORM_QUERY_STATS_" + reason)
                self.assertFalse(any(path.endswith(("/dispatches/search", "/deals/search")) for _, path, _ in provider.calls))

    def test_unavailable_member_does_not_erase_successful_history_in_same_batch(self):
        provider = StatisticsProvider(); original = provider.request
        def request(method, path, payload):
            result = original(method, path, payload)
            if path.endswith("/aggregates/performance/batch"):
                result["results"][0]["metrics"]["dispatch_customer_count"] = metric(reason="source_conflict")
            return result
        provider.request = request; reader = SearchQueries(provider)
        scopes = [reader.scope("2024-01-01", "2026-09-30", "ZHENYAN", ["1"]), reader.scope("2024-01-01", "2026-09-30", "YEMEI", ["2"])]
        result = reader.summaries(scopes, True)
        self.assertIn("rows", result[0]); self.assertIn("error", result[1])


class StatisticsTransportTest(unittest.TestCase):
    def settings(self):
        return OpenPlatformSettings("https://example.test", "fake-key", "fake-secret", "offline", "2024-01-01", 0, 0, 0,
                                    request_timeout_seconds=5, request_deadline_seconds=6)

    def test_stats_budget_is_ten_seconds_but_never_exceeds_outer_deadline(self):
        timeouts = []
        def transport(request, timeout):
            timeouts.append(timeout); return 200, b'{}', 'application/json'
        client = OpenPlatformClient(self.settings(), transport)
        with patch("open_platform.time.monotonic", return_value=100):
            client.request("POST", "/api/open/crm/v1/aggregates/performance", {})
            client.request("POST", "/api/open/crm/v1/aggregates/performance", {}, deadline=102)
        self.assertEqual(timeouts, [10, 2])

    def test_stats_busy_does_not_impose_global_five_minute_cooldown_or_retry(self):
        calls = []
        def transport(request, timeout):
            calls.append(request)
            if "/aggregates/" in request.full_url:
                return 429, json.dumps({"detail": "统计查询繁忙（排队已满/等待超时）"}).encode(), 'application/json', {'Retry-After': '2'}
            return 200, b'{}', 'application/json'
        client = OpenPlatformClient(self.settings(), transport)
        with patch("open_platform.time.monotonic", return_value=100), patch("open_platform.time.sleep") as sleep:
            with self.assertRaises(OpenPlatformError) as error:
                client.request("POST", "/api/open/crm/v1/aggregates/performance", {})
            self.assertEqual(error.exception.detail, "OPEN_PLATFORM_QUERY_STATS_BUSY")
            self.assertEqual(client._rate_limited_until, 0); self.assertEqual(client._statistics_limited_until, 102)
            with self.assertRaises(OpenPlatformError): client.request("POST", "/api/open/crm/v1/aggregates/performance", {})
            client.request("POST", "/api/open/crm/v1/customers/search", {})
            self.assertEqual(len(calls), 2); sleep.assert_not_called()

    def test_stats_admission_header_with_quota_metadata_only_pauses_statistics(self):
        calls = []
        def transport(request, _timeout):
            calls.append(request)
            if "/analytics/" in request.full_url:
                return 429, b'{}', 'application/json', {
                    'X-RateLimit-Dimension': 'stats_admission', 'X-RateLimit-Limit': '300',
                    'X-RateLimit-Remaining': '270', 'Retry-After': '30',
                }
            return 200, b'{}', 'application/json'
        client = OpenPlatformClient(self.settings(), transport)
        with patch("open_platform.time.monotonic", return_value=100):
            with self.assertRaises(OpenPlatformError) as error:
                client.request("POST", "/api/open/crm/v1/analytics/query/batch", {})
            self.assertEqual(error.exception.detail, "OPEN_PLATFORM_QUERY_STATS_BUSY")
            self.assertEqual(client._rate_limited_until, 0)
            self.assertEqual(client._statistics_limited_until, 130)
            client.request("POST", "/api/open/crm/v1/customers/search", {})
            self.assertEqual(len(calls), 2)

    def test_stats_quota_429_still_uses_shared_cooldown(self):
        client = OpenPlatformClient(self.settings(), lambda *args: (429, b'{"detail":"too many requests"}', 'application/json', {'retry-after': '300', 'x-ratelimit-dimension': 'app_qps'}))
        with patch("open_platform.time.monotonic", return_value=100):
            with self.assertRaises(OpenPlatformError): client.request("POST", "/api/open/crm/v1/aggregates/performance", {})
            self.assertEqual(client._rate_limited_until, 400)

    def test_statistics_paths_have_independent_safe_timing_keys(self):
        client = OpenPlatformClient(self.settings(), lambda *args: (200, b'{}', 'application/json'))
        with observe_source():
            client.request("POST", "/api/open/crm/v1/aggregates/performance/batch", {})
            observed = source_timings()
            self.assertEqual(observed["aggregates/performance/batch"]["calls"], 1)
            self.assertNotIn("fake-secret", json.dumps(observed))
