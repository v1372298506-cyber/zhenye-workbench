from datetime import date
from threading import Event
import unittest

from open_platform import OpenPlatformError

from customer_quality_query import QUALITY_STARS, QUALITY_TOTAL
from search_query import SearchQueries
from test_analytics_addons import AddonProvider
from test_analytics_query import metric


class QualityProvider(AddonProvider):
    def __init__(self, total=4):
        super().__init__()
        self.total = total
        for row, rating, day, first_id in zip(self.datasets["customers"],
                [4, 2, 1, 5], ["2026-10-13", "2026-10-13", "2026-10-12", "2026-10-13"], [201, 202, 200, 203]):
            row.update(quality_rating=rating, first_dispatch_id=first_id, first_dispatch_time=day + " 09:00:00")

    def response(self, body):
        result = super().response(body)
        result["rows"][0]["metrics"]["first_dispatched_customers"] = metric(self.total)
        return result


class CustomerQualityTest(unittest.TestCase):
    def read(self, provider):
        reader = SearchQueries(provider, analytics_enabled=True)
        scope = reader.scope("2026-10-13", "2026-10-13", "ZHENYAN", ["1"])
        return reader.projected_summaries([scope], "customer_quality")[0]

    def test_uses_native_first_dispatch_total_and_filters_rated_customers_once(self):
        provider = QualityProvider()
        result = self.read(provider)["rows"][0]
        self.assertEqual(result[QUALITY_TOTAL], 4)
        self.assertEqual([result[field] for field in QUALITY_STARS], [0, 1, 0, 1])
        queries = [body for _, path, body in provider.calls if path.endswith("/query")]
        self.assertEqual(queries[0]["metrics"], ["first_dispatched_customers"])
        customer_reads = [body for _, path, body in provider.calls if path.endswith("/customers/search")]
        self.assertEqual(len(customer_reads), 1)
        self.assertEqual(customer_reads[0]["quality_rating"], [1, 2, 3, 4])
        self.assertEqual(customer_reads[0]["channel_id"], ["10"])
        self.assertFalse(any("/dispatches/search" in path for _, path, _ in provider.calls))

    def test_confirmed_zero_needs_no_customer_search_and_inconsistent_totals_are_unknown(self):
        zero = QualityProvider(0)
        self.assertEqual(self.read(zero)["rows"][0][QUALITY_TOTAL], 0)
        self.assertFalse(any("/customers/search" in path for _, path, _ in zero.calls))
        self.assertEqual(self.read(QualityProvider(1))["error"]["detail"], "OPEN_PLATFORM_QUERY_STATS_CONFLICT")


    def test_recovers_combined_month_with_complete_disjoint_channel_and_time_slices(self):
        class WindowedProvider(QualityProvider):
            reject_second_week = False

            def response(self, body):
                start, end = (date.fromisoformat(body["period"][key][:10]) for key in ("start", "end"))
                if (end - start).days > 7 or len(body["filters"]["channel_ids"]) > 1:
                    raise OpenPlatformError(503, "OPEN_PLATFORM_DATA_UNAVAILABLE")
                if self.reject_second_week and start.day == 8:
                    raise OpenPlatformError(503, "OPEN_PLATFORM_DATA_UNAVAILABLE")
                return super().response(body)

            def request(self, method, path, payload):
                response = super().request(method, path, payload)
                if path.endswith("/query/batch"):
                    for item in response["results"]:
                        item["meta"].pop("resolved_channel_count", None)
                return response

        for reject in (False, True):
            with self.subTest(reject=reject):
                provider = WindowedProvider()
                provider.reject_second_week = reject
                reader = SearchQueries(provider, analytics_enabled=True)
                scope = reader.scope("2026-10-01", "2026-10-14", "ALL", [])
                result = reader.projected_summaries([scope], "customer_quality")[0]
                if reject:
                    self.assertIn("error", result)
                    self.assertFalse(any(path.endswith("/customers/search") for _, path, _ in provider.calls))
                else:
                    self.assertEqual(result["rows"][0][QUALITY_TOTAL], 16)
                    singles = [body for _, path, body in provider.calls if path.endswith("/query")]
                    batches = [body for _, path, body in provider.calls if path.endswith("/query/batch")]
                    self.assertEqual(len(singles), 1)
                    self.assertEqual(len(batches), 1)
                    valid_parts = [part["query"] for part in batches[0]["queries"]]
                    self.assertEqual([(part["filters"]["channel_ids"], part["period"]["start"][:10],
                                       part["period"]["end"][:10]) for part in valid_parts], [
                        (["10"], "2026-10-01", "2026-10-08"), (["10"], "2026-10-08", "2026-10-15"),
                        (["20"], "2026-10-01", "2026-10-08"), (["20"], "2026-10-08", "2026-10-15"),
                    ])


    def test_monthly_rating_fetch_overlaps_later_batches_without_publishing_partial_totals(self):
        class OverlapProvider(QualityProvider):
            def __init__(self, fail_later):
                super().__init__()
                self.fail_later = fail_later
                self.batches = 0
                self.ratings_started = Event()
                self.overlapped = False

            def request(self, method, path, payload):
                if path.endswith("/customers/search"):
                    self.ratings_started.set()
                if path.endswith("/query/batch"):
                    self.batches += 1
                    if self.batches == 2:
                        self.overlapped = self.ratings_started.wait(1)
                return super().request(method, path, payload)

            def response(self, body):
                start, end = (date.fromisoformat(body["period"][key][:10]) for key in ("start", "end"))
                if (end - start).days > 7 or (self.fail_later and start.day == 29):
                    raise OpenPlatformError(503, "OPEN_PLATFORM_DATA_UNAVAILABLE")
                return super().response(body)

        for fail_later in (False, True):
            with self.subTest(fail_later=fail_later):
                provider = OverlapProvider(fail_later)
                reader = SearchQueries(provider, analytics_enabled=True)
                scope = reader.scope("2026-10-01", "2026-10-31", "ALL", [])
                result = reader.projected_summaries([scope], "customer_quality")[0]
                self.assertTrue(provider.overlapped)
                if fail_later:
                    self.assertNotIn("rows", result)
                    self.assertEqual(result["error"]["detail"], "OPEN_PLATFORM_DATA_UNAVAILABLE")
                else:
                    self.assertEqual(result["rows"][0][QUALITY_TOTAL], 40)
                    self.assertEqual(sum(path.endswith("/customers/search") for _, path, _ in provider.calls), 1)
