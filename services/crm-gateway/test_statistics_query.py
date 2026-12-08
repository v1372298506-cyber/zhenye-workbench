"""Offline tests for shared analytics transport and historical search compatibility."""
import json
import unittest
from unittest.mock import patch

from open_platform import OpenPlatformClient, OpenPlatformError, OpenPlatformSettings
from query_observation import observe_source, source_timings
from search_query import SearchQueries
from test_analytics_query import AnalyticsProvider


class HistoricalStatisticsTest(unittest.TestCase):
    def test_missing_catalog_permission_uses_scoped_history_without_retired_aggregates(self):
        provider = AnalyticsProvider()
        provider.catalog_status = 403
        reader = SearchQueries(provider, analytics_enabled=True)
        result = reader.historical_summary("2024-01-01", "2026-10-13", "ZHENYAN", ["1"])
        self.assertEqual(result["dispatch_customers"], 2)
        self.assertEqual(result["deal_amount"], .3)
        self.assertEqual(result["dispatch_deal_customers"], 1)
        dispatches = [body for _, path, body in provider.calls if path.endswith("/dispatches/search")]
        self.assertTrue(dispatches)
        self.assertTrue(all(body["channel_id"] == ["10"] for body in dispatches))
        self.assertFalse(any("/aggregates/" in path for _, path, _ in provider.calls))
        self.assertNotIn("data_as_of", result)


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
            client.request("POST", "/api/open/crm/v1/analytics/query", {})
            client.request("POST", "/api/open/crm/v1/analytics/query", {}, deadline=102)
        self.assertEqual(timeouts, [10, 2])

    def test_stats_busy_does_not_impose_global_five_minute_cooldown_or_retry(self):
        calls = []
        def transport(request, timeout):
            calls.append(request)
            if "/analytics/" in request.full_url:
                return 429, json.dumps({"detail": "统计查询繁忙（排队已满/等待超时）"}).encode(), 'application/json', {'Retry-After': '2'}
            return 200, b'{}', 'application/json'
        client = OpenPlatformClient(self.settings(), transport)
        with patch("open_platform.time.monotonic", return_value=100), patch("open_platform.time.sleep") as sleep:
            with self.assertRaises(OpenPlatformError) as error:
                client.request("POST", "/api/open/crm/v1/analytics/query", {})
            self.assertEqual(error.exception.detail, "OPEN_PLATFORM_QUERY_STATS_BUSY")
            self.assertEqual(client._rate_limited_until, 0); self.assertEqual(client._statistics_limited_until, 102)
            with self.assertRaises(OpenPlatformError): client.request("POST", "/api/open/crm/v1/analytics/query", {})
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
            with self.assertRaises(OpenPlatformError): client.request("POST", "/api/open/crm/v1/analytics/query", {})
            self.assertEqual(client._rate_limited_until, 400)

    def test_statistics_paths_have_independent_safe_timing_keys(self):
        client = OpenPlatformClient(self.settings(), lambda *args: (200, b'{}', 'application/json'))
        with observe_source():
            client.request("POST", "/api/open/crm/v1/analytics/query/batch", {})
            observed = source_timings()
            self.assertEqual(observed["analytics/query/batch"]["calls"], 1)
            self.assertNotIn("fake-secret", json.dumps(observed))
