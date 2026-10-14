import unittest
import time
import threading
from unittest.mock import patch

import app
from direct_query import DirectQueries, SUMMARY_COUNTS
from open_platform import OpenPlatformClient, OpenPlatformError, OpenPlatformSettings


AS_OF = "2026-10-14T11:25:30+08:00"


def summary(number=2):
    return {**{field: number for field in SUMMARY_COUNTS}, "deal_amount": 1000.0}


class FakeProvider:
    def __init__(self, payload):
        self.payload = payload
        self.calls = []

    def request(self, method, path, body):
        self.calls.append((method, path, body))
        return {"data": self.payload, "data_as_of": AS_OF}


class DirectQueryTest(unittest.TestCase):
    def test_default_does_not_create_a_mirror_or_sync_worker(self):
        with patch.dict("os.environ", {"OPEN_PLATFORM_READ_MODE": "direct"}), patch("app.threading.Thread") as thread, patch("app.CrmMirror") as mirror:
            app.start_sync_worker()
            thread.assert_not_called()
            with self.assertRaises(OpenPlatformError) as error:
                app.mirror()
            self.assertEqual(error.exception.detail, "OPEN_PLATFORM_QUERY_REQUIRED")
            mirror.assert_not_called()

    def test_manual_sync_is_disabled_in_direct_mode_too(self):
        import sync_open_platform
        with patch.dict("os.environ", {"OPEN_PLATFORM_READ_MODE": "direct"}), patch("sys.argv", ["sync_open_platform.py", "--incremental"]), patch("sync_open_platform.CrmMirror") as mirror:
            with self.assertRaises(OpenPlatformError) as error:
                sync_open_platform.main()
            self.assertEqual(error.exception.detail, "OPEN_PLATFORM_QUERY_REQUIRED")
            mirror.assert_not_called()

    def test_missing_provider_query_is_explicit_and_never_opens_sqlite(self):
        with patch.dict("os.environ", {"OPEN_PLATFORM_READ_MODE": "direct", "OPEN_PLATFORM_DIRECT_QUERY_PATH": ""}), patch("app.mirror", side_effect=AssertionError("must not read mirror")):
            app.direct_queries.cache_clear()
            self.assertEqual(app.health(), {"status": "unconfigured"})
            with self.assertRaises(OpenPlatformError) as error:
                DirectQueries.configured()
            self.assertEqual(error.exception.detail, "OPEN_PLATFORM_QUERY_NOT_CONFIGURED")

    def test_scope_keeps_ids_exact_and_validates_brand(self):
        scope = DirectQueries.scope("2026-10-01", "2026-10-13", "YEMEI", ["1836329200961851392", "1836329200961851392"])
        self.assertEqual(scope["crm_employee_ids"], ["1836329200961851392"])
        self.assertEqual(scope["timezone"], "Asia/Shanghai")
        with self.assertRaises(OpenPlatformError):
            DirectQueries.scope("2026-10-01", "2026-10-13", "UNKNOWN", [])

    def test_reads_are_on_demand_and_only_whitelisted_aggregates_escape(self):
        provider = FakeProvider({**summary(), "private_provider_field": "not for browsers"})
        query = DirectQueries(provider, "/api/open/workbench/v1/query")
        first = query.summary("2026-10-01", "2026-10-13", "ZHENYAN", ["10001"])
        second = query.summary("2026-10-01", "2026-10-13", "ZHENYAN", ["10001"])
        self.assertEqual(first, second)
        self.assertEqual(len(provider.calls), 2)
        self.assertNotIn("private_provider_field", first)
        self.assertEqual(first["data_as_of"], AS_OF)
        self.assertEqual(provider.calls[0][2]["scope"]["brand"], "ZHENYAN")

    def test_missing_numbers_never_become_zero(self):
        for payload in ({}, {**summary(), "deal_amount": None}, {**summary(), "valid_customers": 1.5}, {**summary(), "deal_amount": float("nan")}):
            with self.subTest(payload=list(payload)):
                query = DirectQueries(FakeProvider(payload), "/api/open/workbench/v1/query")
                with self.assertRaises(OpenPlatformError) as error:
                    query.summary("2026-10-01", "2026-10-13", "ALL", [])
                self.assertEqual(error.exception.detail, "OPEN_PLATFORM_QUERY_INVALID_RESPONSE")

    def test_batch_reorders_keys_and_isolates_safe_item_failures(self):
        provider = FakeProvider({"results": [{"key": "1", "error": {"code": "HISTORY_NOT_AVAILABLE", "detail": "private"}}, {"key": "0", "data": summary(3)}]})
        query = DirectQueries(provider, "/api/open/workbench/v1/query")
        scopes = [query.scope("2026-10-13", "2026-10-13", "ZHENYAN", [str(index)]) for index in range(2)]
        result = query.summaries(scopes)
        self.assertEqual(result[0]["rows"][0]["valid_customers"], 3)
        self.assertEqual(result[1]["error"]["detail"], "OPEN_PLATFORM_QUERY_HISTORY_NOT_AVAILABLE")
        self.assertEqual(len(provider.calls), 1)
        self.assertNotIn("private", str(result))

    def test_batch_duplicate_or_missing_keys_are_protocol_errors(self):
        scope = DirectQueries.scope("2026-10-13", "2026-10-13", "ALL", [])
        for rows in ([], [{"key": "0", "data": summary()}], [{"key": "0", "data": summary()}, {"key": "0", "data": summary()}]):
            with self.subTest(rows=len(rows)):
                query = DirectQueries(FakeProvider({"results": rows}), "/api/open/workbench/v1/query")
                with self.assertRaises(OpenPlatformError):
                    query.summaries([scope, scope])

    def test_invalid_item_fields_do_not_hide_other_members(self):
        query = DirectQueries(FakeProvider({"results": [{"key": "0", "data": {}}, {"key": "1", "data": summary()}]}), "/api/open/workbench/v1/query")
        scope = query.scope("2026-10-13", "2026-10-13", "ALL", [])
        results = query.summaries([scope, scope])
        self.assertEqual(results[0]["error"]["detail"], "OPEN_PLATFORM_QUERY_INVALID_RESPONSE")
        self.assertEqual(results[1]["rows"][0]["valid_customers"], 2)

    def test_historical_read_uses_provider_history_without_local_coverage(self):
        provider = FakeProvider({"dispatch_customers": 100, "deal_customers": 20, "deal_orders": 25, "dispatch_deal_customers": 20, "deal_amount": 50000})
        query = DirectQueries(provider, "/api/open/workbench/v1/query")
        value = query.historical_summary("2009-01-01", "2026-09-30", "ZHENYAN", ["10001"])
        self.assertEqual(value["deal_amount"], 50000)
        self.assertEqual(provider.calls[0][2]["scope"]["date_from"], "2009-01-01")
        self.assertEqual(provider.calls[0][2]["operation"], "historical_summary")

    def test_gateway_48_item_batch_does_not_read_mirror(self):
        provider = FakeProvider({"results": [{"key": str(index), "data": summary()} for index in range(48)]})
        direct = DirectQueries(provider, "/api/open/workbench/v1/query")
        body = app.BatchQuery(queries=[app.Query(version="1.0", measures=list(app.ALLOWED_MEASURES), filters=[app.Filter(field="date", op="eq", value="2026-10-13"), app.Filter(field="crm_employee_ids", op="eq", value=str(10001 + index))]) for index in range(48)])
        with patch("app.authorize"), patch("app.direct_queries_enabled", return_value=True), patch("app.direct_queries", return_value=direct), patch("app.mirror", side_effect=AssertionError("must not read mirror")):
            value = app.query_batch(body)
        self.assertEqual(len(value["results"]), 48)
        self.assertEqual(len(provider.calls), 1)

    def test_employee_query_cannot_return_unrequested_employee(self):
        query = DirectQueries(FakeProvider({"employees": [{"crm_employee_id": "2", "created_at": "2026-10-01"}]}), "/api/open/workbench/v1/query")
        with self.assertRaises(OpenPlatformError):
            query.employees(["1"])

    def test_project_and_recent_deal_reads_strip_unneeded_raw_fields(self):
        project = {"name": "Project", "deal_customers": 1, "deal_orders": 1, "gmv": 1000, "cycle_days": 7, "cycle_samples": 1, "dispatch_customers": 4, "share": 100, "focus": "MAJOR", "private_field": "discard"}
        project["children"] = [{key: value for key, value in project.items() if key != "children"}]
        provider = FakeProvider({"deal_orders": 1, "deal_customers": 1, "deal_organizations": 1, "dispatch_organizations": 2, "gmv": 1000, "average_order_value": 1000, "new_customer_dispatch_customers": 3, "cycle_days": 7, "cycle_samples": 1, "cycle_buckets": [1, 0, 0], "dispatch_projects": [project], "deal_projects": [project], "organization_types": []})
        query = DirectQueries(provider, "/api/open/workbench/v1/query")
        result = query.deep_dive("2026-10-01", "2026-10-13", "YEMEI", ["1"])
        self.assertEqual(result["dispatch_projects"][0]["children"][0]["dispatch_customers"], 4)
        self.assertEqual(result["dispatch_projects"][0]["focus"], "MAJOR")
        self.assertNotIn("private_field", str(result))
        provider.payload = {"deals": [{"id": "1836329200961851392", "amount": 1000, "createdAt": "2026-10-13T11:00:00+08:00", "dealDate": "2026-10-13", "organization": "Org", "projects": "Project", "cycleDays": 7, "private_field": "discard"}]}
        deals = query.recent_deals("2026-10-01", "2026-10-13", "YEMEI", ["1"], 1)
        self.assertEqual(deals["deals"][0]["id"], "1836329200961851392")
        self.assertNotIn("private_field", str(deals))

    def test_historical_batch_reads_provider_aggregates_with_each_members_range(self):
        provider = FakeProvider({"results": [{"key": "0", "data": {"dispatch_customers": 100, "deal_customers": 20, "deal_orders": 25, "dispatch_deal_customers": 20, "deal_amount": 50000}}]})
        query = DirectQueries(provider, "/api/open/workbench/v1/query")
        values = query.summaries([query.scope("2009-01-01", "2026-09-30", "ZHENYAN", ["1"])], True)
        self.assertEqual(provider.calls[0][2]["operation"], "historical_summary_batch")
        self.assertEqual(values[0]["rows"][0]["dispatch_customers"], 100)

    def test_throttle_does_not_wait_beyond_direct_deadline(self):
        settings = OpenPlatformSettings("https://example.test", "test", "test", "Workbench-Test/1.0", "2024-01-01", request_interval_seconds=1, retry_max_attempts=0, request_deadline_seconds=.01)
        calls = []
        client = OpenPlatformClient(settings, lambda request, timeout: calls.append(request))
        client._last_request_at = time.monotonic()
        with self.assertRaises(OpenPlatformError) as error:
            client.request("POST", "/api/open/workbench/v1/query", {"operation": "summary"})
        self.assertEqual(error.exception.detail, "OPEN_PLATFORM_QUERY_BUSY")
        self.assertEqual(calls, [])

    def test_identical_active_queries_share_one_provider_call_only(self):
        entered, release, joined = threading.Event(), threading.Event(), threading.Event()
        class BlockingProvider(FakeProvider):
            def request(self, method, path, body):
                entered.set()
                release.wait(2)
                return super().request(method, path, body)
        class JoinedEvent:
            def __init__(self, original):
                self.original = original
            def wait(self, timeout):
                joined.set()
                return self.original.wait(timeout)
            def set(self):
                self.original.set()
        provider = BlockingProvider(summary())
        query = DirectQueries(provider, "/api/open/workbench/v1/query")
        values = []
        read = lambda: values.append(query.summary("2026-10-13", "2026-10-13", "ALL", []))
        owner = threading.Thread(target=read)
        owner.start()
        self.assertTrue(entered.wait(1))
        with query._flight_lock:
            flight = next(iter(query._flights.values()))
            flight["event"] = JoinedEvent(flight["event"])
        follower = threading.Thread(target=read)
        follower.start()
        try:
            self.assertTrue(joined.wait(1))
        finally:
            release.set()
            owner.join(2)
            follower.join(2)
        self.assertEqual(len(values), 2)
        self.assertEqual(len(provider.calls), 1)
        self.assertEqual(query._flights, {})


if __name__ == "__main__":
    unittest.main()
