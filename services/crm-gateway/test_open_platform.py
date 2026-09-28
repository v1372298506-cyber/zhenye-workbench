import hashlib
import tempfile
import unittest
from pathlib import Path

from app import Metrics
from open_platform import CrmMirror, OpenPlatformClient, OpenPlatformError, OpenPlatformSettings, canonical_query, canonical_request, day_windows


class FakeClient:
    def __init__(self, rows):
        self.rows = rows


class CapturingMirrorClient:
    def __init__(self):
        self.settings = OpenPlatformSettings("https://example.test", "ak_test", "test-secret", "Workbench-Test/1.0", "2024-01-01")
        self.calls = []
        self.last_server_time = "2026-09-27 12:00:00"

    def search(self, object_name, filters=None, properties=None):
        self.calls.append({"object": object_name, "filters": filters, "properties": properties})
        return []

    def search_page(self, object_name, after="0", filters=None, properties=None):
        self.calls.append({"object": object_name, "after": after, "filters": filters, "properties": properties})
        return [], None


class ResumeClient:
    def __init__(self):
        self.settings = OpenPlatformSettings("https://example.test", "ak_test", "test-secret", "Workbench-Test/1.0", "2026-09-01")
        self.last_server_time = "2026-09-27 12:00:00"
        self.fail_second_page = True
        self.calls = []

    def search_page(self, object_name, after="0", filters=None, properties=None):
        self.calls.append(after)
        if after == "0":
            return [{"customer_id": 1, "channel_id": 10, "update_time": "2026-09-01 09:00:00"}], "next-page"
        if self.fail_second_page:
            raise OpenPlatformError(429, "OPEN_PLATFORM_RATE_LIMITED")
        return [{"customer_id": 2, "channel_id": 10, "update_time": "2026-09-01 09:00:00"}], None


class OpenPlatformProtocolTest(unittest.TestCase):
    def test_documented_signature_vector(self):
        canonical = canonical_request("GET", "/api/open/ping", "b=2&a=1", b"", "1758000000000", "abc12345")
        self.assertEqual(canonical.split("\n")[2], "a=1&b=2")
        import hmac
        signature = hmac.new(b"open-platform-test-secret-do-not-use", canonical.encode(), hashlib.sha256).hexdigest()
        self.assertEqual(signature, "f6de5dcd1ca7e78c5a378b6fc6a86eb2b34af12c8a813f0ebd43054e9342f7cd")

    def test_query_order_is_byte_stable(self):
        self.assertEqual(canonical_query("b=2&a=1&a=2&&%61=3"), "%61=3&a=1&a=2&b=2")

    def test_client_signs_exact_json_bytes(self):
        captured = {}

        def transport(request, timeout):
            captured["body"] = request.data
            captured["headers"] = dict(request.headers)
            return 200, b'{"appKey":"test","serverTime":1}', "application/json"

        settings = OpenPlatformSettings("https://example.test", "ak_test", "test-secret", "Workbench-Test/1.0", "2024-01-01")
        client = OpenPlatformClient(settings, transport)
        self.assertEqual(client.request("POST", "/api/open/crm/v1/customers/search", {"limit": 1}), {"appKey": "test", "serverTime": 1})
        self.assertEqual(captured["body"], b'{"limit":1}')
        self.assertIn("X-open-sign", captured["headers"])

    def test_client_retries_rate_limit_with_new_request(self):
        attempts = []
        def transport(request, timeout):
            attempts.append(request)
            return (429, b'{"detail":"too many requests"}', "application/json") if len(attempts) == 1 else (200, b'{"server_time":"2026-09-27 12:00:00"}', "application/json")
        settings = OpenPlatformSettings("https://example.test", "ak_test", "test-secret", "Workbench-Test/1.0", "2024-01-01", 0, 1, 0)
        client = OpenPlatformClient(settings, transport)
        self.assertEqual(client.ping()["server_time"], "2026-09-27 12:00:00")
        self.assertEqual(len(attempts), 2)

    def test_maximum_thirty_day_windows(self):
        self.assertEqual(day_windows("2026-09-01", "2026-10-01"), [("2026-09-01", "2026-09-30"), ("2026-10-01", "2026-10-01")])


class MirrorTest(unittest.TestCase):
    def test_mirror_preserves_64_bit_record_ids_and_newer_updates(self):
        with tempfile.TemporaryDirectory() as directory:
            mirror = CrmMirror(FakeClient({}), Path(directory) / "mirror.sqlite3")
            customer_id = 100000000000000001
            mirror._upsert("customers", [{"customer_id": customer_id, "channel_id": 10, "update_time": "2026-09-01 09:00:00"}])
            mirror._upsert("customers", [{"customer_id": customer_id, "channel_id": 20, "update_time": "2026-09-01 10:00:00"}])
            rows = mirror.records("customers")
            self.assertEqual(len(rows), 1)
            self.assertEqual(rows[0]["customer_id"], customer_id)
            self.assertEqual(rows[0]["channel_id"], 20)

    def test_incremental_search_requests_update_time_and_whitelisted_fields(self):
        with tempfile.TemporaryDirectory() as directory:
            client = CapturingMirrorClient()
            mirror = CrmMirror(client, Path(directory) / "mirror.sqlite3")
            mirror.sync_object("dispatches", "2026-09-01", "2026-09-01", update=True)
            self.assertEqual(client.calls[0]["object"], "dispatches")
            self.assertEqual(client.calls[0]["filters"][0]["field"], "update_time")
            self.assertIn("dispatch_id", client.calls[0]["properties"])
            self.assertIn("update_time", client.calls[0]["properties"])

    def test_deal_bootstrap_uses_record_creation_time(self):
        with tempfile.TemporaryDirectory() as directory:
            client = CapturingMirrorClient()
            mirror = CrmMirror(client, Path(directory) / "mirror.sqlite3")
            mirror.sync_object("deals", "2026-09-01", "2026-09-01")
            self.assertEqual(client.calls[0]["filters"][0]["field"], "create_time")
        self.assertIn("deal_type", client.calls[0]["properties"])

    def test_rate_limited_page_resumes_without_replaying_completed_page(self):
        with tempfile.TemporaryDirectory() as directory:
            client = ResumeClient()
            mirror = CrmMirror(client, Path(directory) / "mirror.sqlite3")
            with self.assertRaises(OpenPlatformError):
                mirror.sync_object("customers", "2026-09-01", "2026-09-01", checkpoint_namespace="priority:business")
            self.assertEqual([row["customer_id"] for row in mirror.records("customers")], [1])
            client.fail_second_page = False
            mirror.sync_object("customers", "2026-09-01", "2026-09-01", checkpoint_namespace="priority:business")
            self.assertEqual(client.calls, ["0", "next-page", "next-page"])
            self.assertEqual({row["customer_id"] for row in mirror.records("customers")}, {1, 2})

    def test_bootstrap_makes_recent_window_ready_before_history(self):
        with tempfile.TemporaryDirectory() as directory:
            client = CapturingMirrorClient()
            mirror = CrmMirror(client, Path(directory) / "mirror.sqlite3")
            mirror.bootstrap("2026-09-27")
            self.assertEqual(mirror.meta("bootstrap_status"), "COMPLETE")
            self.assertEqual(mirror.meta("coverage_start"), "2026-08-29")
            self.assertEqual(mirror.meta("history_status"), "NOT_STARTED")
            customer_call = next(call for call in client.calls if call["object"] == "customers")
            self.assertEqual(customer_call["filters"][0]["value"], "2026-08-29 00:00:00")


class MetricsTest(unittest.TestCase):
    def make_metrics(self):
        with tempfile.TemporaryDirectory() as directory:
            mirror = CrmMirror(FakeClient({}), Path(directory) / "mirror.sqlite3")
            mirror.set_meta("bootstrap_status", "COMPLETE")
            mirror._upsert("channels", [{"channel_id": 10, "channel_name": "帧颜渠道"}, {"channel_id": 20, "channel_name": "野美渠道"}])
            mirror._upsert("employees", [{"crm_employee_id": 900, "create_time": "2025-01-01 00:00:00", "managed_channel_ids": [10]}])
            mirror._upsert("customers", [
                {"customer_id": 100000000000000001, "channel_id": 10, "create_time": "2026-09-01 10:00:00", "customer_type": None},
                {"customer_id": 100000000000000002, "channel_id": 10, "create_time": "2026-08-20 10:00:00", "customer_type": 6},
            ])
            mirror._upsert("dispatches", [
                {"dispatch_id": 200000000000000001, "customer_id": 100000000000000001, "create_time": "2026-09-02 10:00:00"},
                {"dispatch_id": 200000000000000002, "customer_id": 100000000000000002, "create_time": "2026-09-03 10:00:00"},
            ])
            mirror._upsert("projects", [{"project_id": 1, "project_name": "微整注射"}])
            mirror._upsert("dispatch_items", [{"item_id": 1, "dispatch_id": 200000000000000001, "customer_id": 100000000000000001, "data_id": 1, "data_type": 0, "create_time": "2026-09-02 10:00:01"}])
            mirror._upsert("deals", [
                {"deal_id": 300000000000000001, "customer_id": 100000000000000001, "dispatch_id": 200000000000000001, "amount": 1000, "deal_status": 1, "transaction_type": 2, "deal_date": "2026-09-05", "create_time": "2026-09-05 10:00:00"},
                {"deal_id": 300000000000000002, "customer_id": 100000000000000001, "amount": 500, "deal_status": 2, "transaction_type": 2, "deal_date": "2026-09-06", "create_time": "2026-09-06 10:00:00"},
            ])
            mirror._upsert("deal_items", [{"item_id": 11, "deal_id": 300000000000000001, "customer_id": 100000000000000001, "data_id": 1, "data_type": 0, "amount": 1000, "deal_date": "2026-09-05"}])
            yield Metrics(mirror)

    def test_summary_preserves_customer_dedup_and_new_customer_dispatch(self):
        metrics = next(self.make_metrics())
        result = metrics.summary("2026-09-01", "2026-09-30", "ZHENYAN", ["900"])
        self.assertEqual(result["total_customers"], 1)
        self.assertEqual(result["valid_customers"], 1)
        self.assertEqual(result["dispatch_customers"], 2)
        self.assertEqual(result["new_customer_dispatch_customers"], 1)
        self.assertEqual(result["deal_amount"], 1000)

    def test_deep_dive_uses_first_dispatch_item_and_deal_cycle(self):
        metrics = next(self.make_metrics())
        result = metrics.deep_dive("2026-09-01", "2026-09-30", "ZHENYAN", ["900"])
        self.assertEqual(result["dispatch_projects"][0]["name"], "微整注射")
        self.assertEqual(result["dispatch_projects"][0]["dispatch_customers"], 1)
        self.assertEqual(result["cycle_days"], 3)


if __name__ == "__main__":
    unittest.main()
