import hashlib
import json
import tempfile
import threading
import time
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from unittest.mock import patch

from app import data
from metric_aggregation import Metrics
from legacy_mirror import CrmMirror
from open_platform import BEIJING, OBJECT_PROPERTIES, OBJECTS, OpenPlatformClient, OpenPlatformError, OpenPlatformSettings, beijing_now, canonical_query, canonical_request, day_windows, safe_sync_error_code
from uvicorn.config import LOGGING_CONFIG


class FakeClient:
    def __init__(self, rows):
        self.rows = rows
        # Fixtures intentionally exercise September 2026 records even when
        # this suite is run later; keep that window explicit instead of making
        # assertions depend on the machine date.
        self.settings = OpenPlatformSettings("https://example.test", "ak_test", "test-secret", "Workbench-Test/1.0", "2024-01-01", priority_days=90)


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


class OaSummaryClient(FakeClient):
    def __init__(self):
        super().__init__({})
        self.settings = OpenPlatformSettings(
            "https://example.test", "ak_test", "test-secret", "Workbench-Test/1.0", "2024-01-01",
            oa_summary_path="/api/open/crm/v1/channel-overview",
            oa_summary_cache_seconds=300,
        )
        self.calls = []

    def oa_channel_summary(self, start_date, end_date, channel_ids):
        self.calls.append((start_date, end_date, channel_ids))
        return {
            "total_customers": 21,
            "valid_customers": 20,
            "dispatch_customers": 15,
            "deal_amount": 12345.6,
            "data_as_of": "2026-10-09T22:18:39+08:00",
        }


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
    def test_timing_logger_uses_uvicorn_info_logger(self):
        self.assertEqual(LOGGING_CONFIG["loggers"]["uvicorn.error"]["level"], "INFO")

    def test_sync_error_code_keeps_only_safe_diagnostics(self):
        self.assertEqual(safe_sync_error_code(OpenPlatformError(503, "OPEN_PLATFORM_DATA_UNAVAILABLE")), "OPEN_PLATFORM_DATA_UNAVAILABLE")
        self.assertEqual(safe_sync_error_code(OpenPlatformError(403, "OPEN_PLATFORM_ACCESS_DENIED")), "OPEN_PLATFORM_ACCESS_DENIED")
        self.assertEqual(safe_sync_error_code(OpenPlatformError(401, "untrusted provider text")), "OPEN_PLATFORM_HTTP_401")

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
            return (429, b'{"detail":"too many requests"}', "application/json", {'retry-after':'0'}) if len(attempts) == 1 else (200, b'{"server_time":"2026-09-27 12:00:00"}', "application/json")
        settings = OpenPlatformSettings("https://example.test", "ak_test", "test-secret", "Workbench-Test/1.0", "2024-01-01", 0, 1, 0)
        client = OpenPlatformClient(settings, transport)
        self.assertEqual(client.ping()["server_time"], "2026-09-27 12:00:00")
        self.assertEqual(len(attempts), 2)

    def test_retry_after_cools_down_all_paths_without_sleep_or_repeated_transport(self):
        calls=[]
        def transport(request,timeout):
            calls.append(request)
            return 429,b'private provider body','application/json',{'retry-after':'7'}
        settings=OpenPlatformSettings('https://example.test','fake','fake','test','2024-01-01',0,5,8)
        client=OpenPlatformClient(settings,transport)
        with patch('open_platform.time.monotonic',return_value=100),patch('open_platform.time.sleep') as sleep:
            with self.assertRaises(OpenPlatformError):client.ping()
            with self.assertRaises(OpenPlatformError):client.request('POST','/api/open/crm/v1/deals/search',{})
            self.assertEqual(len(calls),1);self.assertEqual(client._rate_limited_until,107);sleep.assert_not_called()
        client.transport=lambda request,timeout:(200,b'{"results":[]}','application/json')
        with patch('open_platform.time.monotonic',return_value=108):
            self.assertEqual(client.ping(),{'results':[]})

    def test_malformed_retry_after_uses_safe_penalty_instead_of_bypassing_it(self):
        settings=OpenPlatformSettings('https://example.test','fake','fake','test','2024-01-01',0,0,0)
        for value in ('not-a-number','NaN','-1',None):
            client=OpenPlatformClient(settings,lambda request,timeout:(429,b'{}','application/json',{'retry-after':value}))
            with patch('open_platform.time.monotonic',return_value=100):
                with self.assertRaises(OpenPlatformError):client.ping()
                self.assertEqual(client._rate_limited_until,400)

    def test_client_keeps_forbidden_response_private(self):
        def transport(request, timeout):
            return 403, b'{"detail":"forbidden","required_permission":"crm.deals.read"}', "application/json"

        settings = OpenPlatformSettings("https://example.test", "ak_test", "test-secret", "Workbench-Test/1.0", "2024-01-01", 0, 0, 0)
        client = OpenPlatformClient(settings, transport)
        with self.assertRaises(OpenPlatformError) as context:
            client.ping()
        self.assertEqual(context.exception.detail, "OPEN_PLATFORM_ACCESS_DENIED")

    def test_oa_summary_requires_all_authoritative_metrics(self):
        captured = {}

        def transport(request, timeout):
            captured["path"] = request.full_url
            captured["body"] = json.loads(request.data.decode("utf-8"))
            return 200, b'{"data":{"total_customer_count":21,"valid_customer_count":20,"dispatch_customer_count":15,"deal_amount":12345.6,"data_as_of":"2026-10-09T22:18:39+08:00"}}', "application/json"

        settings = OpenPlatformSettings(
            "https://example.test", "ak_test", "test-secret", "Workbench-Test/1.0", "2024-01-01",
            oa_summary_path="/api/open/crm/v1/channel-overview",
        )
        result = OpenPlatformClient(settings, transport).oa_channel_summary("2026-10-01", "2026-10-09", ["10", "20"])
        self.assertEqual(captured["path"], "https://example.test/api/open/crm/v1/channel-overview")
        self.assertEqual(captured["body"], {"start_date":"2026-10-01","end_date":"2026-10-09","channel_ids":["10","20"],"timezone":"Asia/Shanghai"})
        self.assertEqual(result, {"total_customers":21,"valid_customers":20,"dispatch_customers":15,"deal_amount":12345.6,"data_as_of":"2026-10-09T22:18:39+08:00"})

    def test_maximum_thirty_day_windows(self):
        self.assertEqual(day_windows("2026-09-01", "2026-10-01"), [("2026-09-01", "2026-09-30"), ("2026-10-01", "2026-10-01")])


class AppSyncIsolationTest(unittest.TestCase):
    def test_metric_read_does_not_start_an_upstream_incremental_sync(self):
        class ReadyMirror:
            def __init__(self):
                self.sync_calls = 0
                self.ready_calls = []

            def require_ready(self, start_date=None):
                self.ready_calls.append(start_date)

            def sync_incremental(self):
                self.sync_calls += 1

        source = ReadyMirror()
        with patch("app.mirror", return_value=source), patch("app.Metrics", return_value="local-metrics"):
            self.assertEqual(data("2026-10-01"), "local-metrics")
        self.assertEqual(source.ready_calls, ["2026-10-01"])
        self.assertEqual(source.sync_calls, 0)


class MirrorTest(unittest.TestCase):
    def test_oa_summary_cache_reads_do_not_wait_for_object_sync_lock(self):
        with tempfile.TemporaryDirectory() as directory:
            mirror = CrmMirror(OaSummaryClient(), Path(directory) / "mirror.sqlite3")
            expected = mirror.oa_metric_summary({"10"}, "2026-10-01", "2026-10-09")
            sync_locked = threading.Event()
            release_sync = threading.Event()
            result = []

            def hold_sync_lock():
                with mirror._sync_lock:
                    sync_locked.set()
                    release_sync.wait(2)

            holder = threading.Thread(target=hold_sync_lock)
            holder.start()
            self.assertTrue(sync_locked.wait(1))
            reader = threading.Thread(target=lambda: result.append(mirror.oa_metric_summary({"10"}, "2026-10-01", "2026-10-09")))
            reader.start()
            reader.join(0.5)
            completed_before_sync_release = not reader.is_alive()
            release_sync.set()
            holder.join(2)
            reader.join(2)

        self.assertTrue(completed_before_sync_release)
        self.assertFalse(holder.is_alive())
        self.assertFalse(reader.is_alive())
        self.assertEqual(result, [expected])

    def test_concurrent_oa_summary_requests_share_one_upstream_call(self):
        class BlockingOaClient(OaSummaryClient):
            def __init__(self):
                super().__init__()
                self.started = threading.Event()
                self.release = threading.Event()

            def oa_channel_summary(self, start_date, end_date, channel_ids):
                self.calls.append((start_date, end_date, channel_ids))
                self.started.set()
                self.release.wait(2)
                return {
                    "total_customers": 21,
                    "valid_customers": 20,
                    "dispatch_customers": 15,
                    "deal_amount": 12345.6,
                    "data_as_of": "2026-10-09T22:18:39+08:00",
                }

        with tempfile.TemporaryDirectory() as directory:
            client = BlockingOaClient()
            mirror = CrmMirror(client, Path(directory) / "mirror.sqlite3")
            results = []
            with self.assertLogs("uvicorn.error", level="INFO") as captured:
                first = threading.Thread(target=lambda: results.append(mirror.oa_metric_summary({"10"}, "2026-10-01", "2026-10-09", "00000000-0000-4000-8000-000000000001")))
                second = threading.Thread(target=lambda: results.append(mirror.oa_metric_summary({"10"}, "2026-10-01", "2026-10-09", "00000000-0000-4000-8000-000000000002")))
                first.start()
                self.assertTrue(client.started.wait(1))
                second.start()
                time.sleep(0.03)
                client.release.set()
                first.join(2)
                second.join(2)

        self.assertFalse(first.is_alive())
        self.assertFalse(second.is_alive())
        self.assertEqual(len(client.calls), 1)
        self.assertEqual(len(results), 2)
        self.assertEqual(results[0]["dispatch_customers"], 15)
        self.assertEqual(results[1]["dispatch_customers"], 15)
        events = [json.loads(record.getMessage()) for record in captured.records if "crm_gateway_oa_summary_timing" in record.getMessage()]
        self.assertEqual(len(events), 2)
        self.assertEqual({event["cacheState"] for event in events}, {"miss", "joined"})
        self.assertTrue(all(event["channelCount"] == 1 for event in events))
        self.assertTrue(all(event["rangeDays"] == 9 for event in events))
        self.assertEqual({event["requestId"] for event in events}, {"00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002"})
        self.assertTrue(all("channel_ids" not in json.dumps(event) for event in events))

    def test_object_sync_timing_logs_page_and_row_counts_without_provider_data(self):
        class TwoPageClient(CapturingMirrorClient):
            def search_page(self, object_name, after="0", filters=None, properties=None):
                self.calls.append({"object": object_name, "after": after})
                if after == "0":
                    return [{"channel_id": 101}], "page-two"
                return [{"channel_id": 202}], None

        with tempfile.TemporaryDirectory() as directory:
            mirror = CrmMirror(TwoPageClient(), Path(directory) / "mirror.sqlite3")
            with self.assertLogs("uvicorn.error", level="INFO") as captured:
                count = mirror.sync_object("channels", sync_phase="incremental")

        self.assertEqual(count, 2)
        event = json.loads(next(record.getMessage() for record in captured.records if "crm_gateway_sync_object_timing" in record.getMessage()))
        self.assertEqual(event["event"], "crm_gateway_sync_object_timing")
        self.assertEqual(event["phase"], "incremental")
        self.assertEqual(event["object"], "channels")
        self.assertEqual(event["mode"], "dictionary")
        self.assertEqual(event["pageCount"], 2)
        self.assertEqual(event["fetchedRows"], 2)
        self.assertEqual(event["outcome"], "ok")
        self.assertNotIn("channel_id", event)
        self.assertNotIn("page-two", json.dumps(event))

    def test_object_sync_timing_retains_partial_counts_on_safe_failure(self):
        class FailingSecondPageClient(CapturingMirrorClient):
            def search_page(self, object_name, after="0", filters=None, properties=None):
                if after == "0":
                    return [{"channel_id": 101}], "page-two"
                raise OpenPlatformError(429, "provider body must not be logged")

        with tempfile.TemporaryDirectory() as directory:
            mirror = CrmMirror(FailingSecondPageClient(), Path(directory) / "mirror.sqlite3")
            with self.assertLogs("uvicorn.error", level="INFO") as captured:
                with self.assertRaises(OpenPlatformError):
                    mirror.sync_object("channels", sync_phase="incremental")

        event = json.loads(next(record.getMessage() for record in captured.records if "crm_gateway_sync_object_timing" in record.getMessage()))
        self.assertEqual(event["pageCount"], 1)
        self.assertEqual(event["fetchedRows"], 1)
        self.assertEqual(event["outcome"], "OPEN_PLATFORM_HTTP_429")
        self.assertNotIn("provider body", json.dumps(event))

    def test_mirror_preserves_64_bit_record_ids_and_newer_updates(self):
        with tempfile.TemporaryDirectory() as directory:
            mirror = CrmMirror(FakeClient({}), Path(directory) / "mirror.sqlite3")
            customer_id = 100000000000000001
            mirror._upsert("customers", [{"customer_id": customer_id, "channel_id": 10, "update_time": "2026-09-01 09:00:00"}])
            mirror._upsert("customers", [{"customer_id": customer_id, "channel_id": 20, "update_time": "2026-09-01 10:00:00"}])
            rows = mirror.records("customers")
            self.assertEqual(len(rows), 1)
            self.assertEqual(rows[0]["customer_id"], str(customer_id))
            self.assertEqual(rows[0]["channel_id"], "20")

    def test_incremental_search_requests_update_time_and_whitelisted_fields(self):
        with tempfile.TemporaryDirectory() as directory:
            client = CapturingMirrorClient()
            mirror = CrmMirror(client, Path(directory) / "mirror.sqlite3")
            mirror.sync_object("dispatches", "2026-09-01", "2026-09-01", update=True)
            self.assertEqual(client.calls[0]["object"], "dispatches")
            self.assertEqual(client.calls[0]["filters"][0]["field"], "update_time")
            self.assertEqual(client.calls[0]["filters"][1], {"field": "del_flag", "op": "in", "values": [0, 1]})
            self.assertIn("dispatch_id", client.calls[0]["properties"])
            self.assertIn("update_time", client.calls[0]["properties"])
            self.assertIn("del_flag", client.calls[0]["properties"])

    def test_dictionary_requests_use_only_returnable_fields(self):
        with tempfile.TemporaryDirectory() as directory:
            client = CapturingMirrorClient()
            mirror = CrmMirror(client, Path(directory) / "mirror.sqlite3")
            mirror.sync_object("channels")
            self.assertEqual(client.calls[0]["filters"], [{"field": "del_flag", "op": "in", "values": [0, 1]}])
            self.assertNotIn("update_time", client.calls[0]["properties"])
            self.assertIn("channel_type_id", client.calls[0]["properties"])

    def test_employee_uses_default_v3_fields_without_properties(self):
        with tempfile.TemporaryDirectory() as directory:
            client = CapturingMirrorClient()
            mirror = CrmMirror(client, Path(directory) / "mirror.sqlite3")
            mirror.sync_object("employees")
            self.assertEqual(client.calls[0]["object"], "employees")
            self.assertEqual(client.calls[0]["properties"], [])

    def test_department_uses_default_v3_fields_without_properties(self):
        with tempfile.TemporaryDirectory() as directory:
            client = CapturingMirrorClient()
            mirror = CrmMirror(client, Path(directory) / "mirror.sqlite3")
            mirror.sync_object("departments")
            self.assertEqual(client.calls[0]["object"], "departments")
            self.assertEqual(client.calls[0]["properties"], [])

    def test_deal_item_requests_omit_non_returnable_create_time(self):
        self.assertNotIn("create_time", OBJECT_PROPERTIES["deal_items"])

    def test_item_requests_include_open_platform_v3_canonical_label(self):
        self.assertIn("data_name", OBJECT_PROPERTIES["dispatch_items"])
        self.assertIn("data_name", OBJECT_PROPERTIES["deal_items"])

    def test_deal_items_filter_by_creation_and_retain_by_returned_deal_date(self):
        self.assertEqual(OBJECTS["deal_items"][1], "create_time")
        self.assertEqual(CrmMirror._event_date("deal_items", {"deal_date": "2026-09-28"}), "2026-09-28")

    @patch("legacy_mirror.beijing_now", return_value=datetime(2026, 10, 1, tzinfo=BEIJING))
    def test_operating_window_reuse_requires_all_business_objects_to_span_the_period(self, _clock):
        with tempfile.TemporaryDirectory() as directory:
            client = CapturingMirrorClient()
            client.settings = OpenPlatformSettings("https://example.test", "ak_test", "test-secret", "Workbench-Test/1.0", "2024-01-01", priority_days=90)
            mirror = CrmMirror(client, Path(directory) / "mirror.sqlite3")
            for suffix in ("2026-09-01", "2026-09-30"):
                mirror._upsert("dispatches", [{"dispatch_id": f"dispatch-{suffix}", "customer_id": f"customer-{suffix}", "create_time": f"{suffix} 10:00:00"}])
                mirror._upsert("dispatch_items", [{"item_id": f"dispatch-item-{suffix}", "dispatch_id": f"dispatch-{suffix}", "customer_id": f"customer-{suffix}", "create_time": f"{suffix} 10:00:00"}])
                mirror._upsert("deals", [{"deal_id": f"deal-{suffix}", "customer_id": f"customer-{suffix}", "create_time": f"{suffix} 10:00:00"}])
            self.assertTrue(mirror._has_usable_operating_window("2026-09-01", "2026-09-30"))
            mirror._upsert("deals", [{"deal_id": "old-deal", "customer_id": "old-customer", "create_time": "2026-08-30 10:00:00"}])
            self.assertTrue(mirror._has_usable_operating_window("2026-09-01", "2026-09-30"))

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
            self.assertEqual([row["customer_id"] for row in mirror.records("customers")], ["1"])
            client.fail_second_page = False
            mirror.sync_object("customers", "2026-09-01", "2026-09-01", checkpoint_namespace="priority:business")
            self.assertEqual(client.calls, ["0", "next-page", "next-page"])
            self.assertEqual({row["customer_id"] for row in mirror.records("customers")}, {"1", "2"})

    def test_bootstrap_makes_recent_window_ready_before_history(self):
        with tempfile.TemporaryDirectory() as directory:
            client = CapturingMirrorClient()
            mirror = CrmMirror(client, Path(directory) / "mirror.sqlite3")
            mirror.bootstrap("2026-09-27")
            self.assertEqual(mirror.meta("bootstrap_status"), "COMPLETE")
            self.assertEqual(mirror.meta("coverage_start"), "2026-08-29")
            self.assertEqual(mirror.meta("customer_index_status"), "PENDING")
            self.assertEqual(mirror.meta("history_status"), "PENDING")
            customer_call = next(call for call in client.calls if call["object"] == "customers")
            self.assertEqual(customer_call["filters"][0]["value"], "2026-08-29 00:00:00")

    def test_customer_index_blocks_metrics_until_cross_month_attribution_is_ready(self):
        with tempfile.TemporaryDirectory() as directory:
            mirror = CrmMirror(CapturingMirrorClient(), Path(directory) / "mirror.sqlite3")
            mirror.set_meta("bootstrap_status", "COMPLETE")
            mirror.set_meta("customer_index_status", "PENDING")
            with self.assertRaises(OpenPlatformError) as context:
                mirror.require_ready("2026-09-01")
            self.assertEqual(context.exception.detail, "CRM_CUSTOMER_INDEX_SYNCING:customers")

    def test_customer_index_uses_full_customer_history_without_raw_event_import(self):
        with tempfile.TemporaryDirectory() as directory:
            client = CapturingMirrorClient()
            mirror = CrmMirror(client, Path(directory) / "mirror.sqlite3")
            mirror.sync_customer_index("2026-09-27")
            self.assertEqual(mirror.meta("customer_index_status"), "COMPLETE")
            customer_call = client.calls[0]
            self.assertEqual(customer_call["object"], "customers")
            self.assertEqual(customer_call["filters"][0]["value"], "2024-01-01 00:00:00")

    def test_schema_migration_requires_a_recent_window_rebuild(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "mirror.sqlite3"
            mirror = CrmMirror(CapturingMirrorClient(), path)
            mirror.set_meta("read_cache_schema_version", "1")
            mirror.set_meta("bootstrap_status", "COMPLETE")
            migrated = CrmMirror(CapturingMirrorClient(), path)
            self.assertEqual(migrated.meta("bootstrap_status"), "REBUILD_REQUIRED")
            self.assertEqual(migrated.meta("customer_index_status"), "PENDING")

    def test_pruning_waits_for_the_compact_replacement_layers(self):
        with tempfile.TemporaryDirectory() as directory:
            mirror = CrmMirror(CapturingMirrorClient(), Path(directory) / "mirror.sqlite3")
            today = beijing_now().date().isoformat()
            with mirror._connection() as connection:
                connection.execute(
                    "INSERT INTO crm_record(kind,record_id,payload,provider_updated_at,event_date,mirrored_at) VALUES(?,?,?,?,?,?)",
                    ("dispatches", "1", "{}", "2024-01-01 09:00:00", "2024-01-01", "2024-01-01 09:00:00"),
                )
            mirror._upsert_operational("dispatches", [{"dispatch_id": 2, "customer_id": 1, "create_time": f"{today} 09:00:00", "update_time": f"{today} 09:00:00"}])
            self.assertEqual(mirror.prune_replaced_raw_records(), 0)
            mirror.set_meta("customer_index_status", "COMPLETE")
            mirror.set_meta("history_status", "COMPLETE")
            self.assertEqual(mirror.prune_replaced_raw_records(), 1)
            with mirror._connection() as connection:
                remaining = connection.execute("SELECT COUNT(*) AS count FROM crm_record WHERE kind='dispatches'").fetchone()
            self.assertEqual(remaining["count"], 1)

    def test_old_incremental_correction_only_enters_the_compact_ledger(self):
        with tempfile.TemporaryDirectory() as directory:
            mirror = CrmMirror(CapturingMirrorClient(), Path(directory) / "mirror.sqlite3")
            mirror._upsert("dispatches", [{"dispatch_id": 1, "customer_id": 1, "create_time": "2024-01-01 09:00:00", "update_time": "2026-09-28 09:00:00"}])
            self.assertEqual(mirror.records("dispatches"), [])
            with mirror._connection() as connection:
                ledger = connection.execute("SELECT COUNT(*) AS count FROM crm_dispatch_ledger").fetchone()
            self.assertEqual(ledger["count"], 1)

    def test_deleted_customer_cascades_to_compact_ledgers_and_is_not_scoped(self):
        with tempfile.TemporaryDirectory() as directory:
            mirror = CrmMirror(CapturingMirrorClient(), Path(directory) / "mirror.sqlite3")
            mirror._upsert("customers", [{"customer_id": 1, "channel_id": 10, "create_time": "2026-01-01 00:00:00", "update_time": "2026-01-01 00:00:00"}])
            mirror._upsert("dispatches", [{"dispatch_id": 101, "customer_id": 1, "create_time": "2026-02-01 09:00:00", "update_time": "2026-02-01 09:00:00"}])
            mirror._upsert("deals", [{"deal_id": 201, "customer_id": 1, "create_time": "2026-02-02 09:00:00", "amount": 1200, "deal_status": 1, "transaction_type": 2, "update_time": "2026-02-02 09:00:00"}])
            mirror._upsert("customers", [{"customer_id": 1, "channel_id": 10, "create_time": "2026-01-01 00:00:00", "update_time": "2026-02-03 09:00:00", "del_flag": 1}])
            self.assertEqual(mirror.customer_index_by_ids({"1"}), {})
            with mirror._connection() as connection:
                dispatch = connection.execute("SELECT customer_deleted FROM crm_dispatch_ledger WHERE dispatch_id='101'").fetchone()
                deal = connection.execute("SELECT customer_deleted FROM crm_deal_ledger WHERE deal_id='201'").fetchone()
            self.assertEqual(dispatch["customer_deleted"], 1)
            self.assertEqual(deal["customer_deleted"], 1)
            self.assertEqual(mirror.historical_summary({"10"}, "2026-02-01", "2026-02-28")["deal_amount"], 0)

    def test_history_sync_advances_one_bounded_dispatch_and_deal_window(self):
        with tempfile.TemporaryDirectory() as directory:
            client = CapturingMirrorClient()
            mirror = CrmMirror(client, Path(directory) / "mirror.sqlite3")
            mirror.set_meta("coverage_start", "2026-09-01")
            mirror.sync_history("2026-08-31")
            self.assertEqual({call["object"] for call in client.calls}, {"dispatches", "deals"})
            self.assertEqual(mirror.meta("history_coverage_end"), "2024-01-07")
            self.assertEqual(mirror.meta("history_status"), "PENDING")

    def test_incremental_runs_one_daily_operating_window_dispatch_merge_rescan(self):
        with tempfile.TemporaryDirectory() as directory:
            client = CapturingMirrorClient()
            mirror = CrmMirror(client, Path(directory) / "mirror.sqlite3")
            mirror.set_meta("bootstrap_status", "COMPLETE")
            mirror.set_meta("customer_index_status", "COMPLETE")
            mirror.sync_incremental()
            today = beijing_now().date().isoformat()
            self.assertEqual(mirror.meta("last_dispatch_merge_rescan_date"), today)
            rescanned_dispatches = [call for call in client.calls if call["object"] == "dispatches" and call["filters"][0]["field"] == "create_time"]
            rescanned_items = [call for call in client.calls if call["object"] == "dispatch-items" and call["filters"][0]["field"] == "create_time"]
            self.assertEqual(len(rescanned_dispatches), 1)
            # One dispatch-item pass handles merge reconciliation and one
            # one-time pass backfills the new data_name label.
            self.assertEqual(len(rescanned_items), 2)
            self.assertEqual(rescanned_dispatches[0]["filters"][0]["value"], f"{(beijing_now().date() - timedelta(days=29)).isoformat()} 00:00:00")

    def test_incremental_advances_observability_coverage_for_ready_ledgers(self):
        with tempfile.TemporaryDirectory() as directory:
            client = CapturingMirrorClient()
            mirror = CrmMirror(client, Path(directory) / "mirror.sqlite3")
            mirror.set_meta("bootstrap_status", "COMPLETE")
            mirror.set_meta("customer_index_status", "COMPLETE")
            mirror.set_meta("history_status", "COMPLETE")
            mirror.sync_incremental()
            today = beijing_now().date().isoformat()
            self.assertEqual(mirror.meta("coverage_end"), today)
            self.assertEqual(mirror.meta("customer_index_coverage_end"), today)
            self.assertEqual(mirror.meta("history_coverage_end"), today)
            self.assertIsNotNone(mirror.meta("last_successful_sync_at"))

    def test_history_scope_can_extend_backwards_without_replaying_from_old_cursor(self):
        with tempfile.TemporaryDirectory() as directory:
            client = CapturingMirrorClient()
            client.settings = OpenPlatformSettings(
                "https://example.test", "ak_test", "test-secret", "Workbench-Test/1.0", "2024-01-01", history_start="2023-12-25"
            )
            mirror = CrmMirror(client, Path(directory) / "mirror.sqlite3")
            mirror.set_meta("coverage_start", "2024-01-10")
            mirror.set_meta("history_status", "COMPLETE")
            mirror.set_meta("history_coverage_start", "2024-01-01")
            mirror.set_meta("history_next_date", "2024-01-10")
            mirror.sync_history("2024-01-09")
            self.assertEqual(mirror.meta("history_status"), "PENDING")
            self.assertEqual(client.calls[0]["filters"][0]["value"], "2023-12-25 00:00:00")


class MetricsTest(unittest.TestCase):
    def make_metrics(self):
        with tempfile.TemporaryDirectory() as directory:
            mirror = CrmMirror(FakeClient({}), Path(directory) / "mirror.sqlite3")
            mirror.set_meta("bootstrap_status", "COMPLETE")
            mirror.set_meta("customer_index_status", "COMPLETE")
            mirror._upsert("channels", [{"channel_id": 10, "channel_name": "帧颜渠道"}, {"channel_id": 20, "channel_name": "野美渠道"}])
            mirror._upsert("channel_types", [{"type_id": 1, "type_name": "帧颜", "parent_id": None}])
            mirror._upsert("channels", [{"channel_id": 10, "channel_name": "渠道一", "channel_type_id": 1}])
            mirror._upsert("employees", [{"crm_employee_id": 900, "create_time": "2025-01-01 00:00:00", "managed_channel_ids": [10]}])
            mirror._upsert("customers", [
                {"customer_id": 100000000000000001, "channel_id": 10, "create_time": "2026-09-01 10:00:00", "customer_type": None},
                {"customer_id": 100000000000000002, "channel_id": 10, "create_time": "2026-08-20 10:00:00", "customer_type": 6},
            ])
            mirror._upsert("dispatches", [
                {"dispatch_id": 200000000000000001, "customer_id": 100000000000000001, "org_id": 44, "create_time": "2026-09-02 10:00:00"},
                {"dispatch_id": 200000000000000002, "customer_id": 100000000000000002, "create_time": "2026-09-03 10:00:00"},
            ])
            mirror._upsert("projects", [{"project_id": 1, "project_name": "微整注射"}])
            mirror._upsert("dispatch_items", [{"item_id": 1, "dispatch_id": 200000000000000001, "customer_id": 100000000000000001, "data_id": 1, "data_type": 0, "create_time": "2026-09-02 10:00:01"}])
            mirror._upsert("deals", [
                {"deal_id": 300000000000000001, "customer_id": 100000000000000001, "dispatch_id": 200000000000000001, "org_id": 44, "amount": 1000, "deal_status": 1, "transaction_type": 2, "deal_date": "2026-09-05", "create_time": "2026-09-05 10:00:00"},
                {"deal_id": 300000000000000002, "customer_id": 100000000000000001, "amount": 500, "deal_status": 2, "transaction_type": 2, "deal_date": "2026-09-06", "create_time": "2026-09-06 10:00:00"},
            ])
            mirror._upsert("organization_types", [{"type_id": 7, "type_name": "合作机构", "parent_id": None}, {"type_id": 8, "type_name": "优选机构", "parent_id": 7}])
            mirror._upsert("organizations", [{"org_id": 44, "org_name": "机构A", "org_type": 8}])
            mirror._upsert("deal_items", [{"item_id": 11, "deal_id": 300000000000000001, "customer_id": 100000000000000001, "data_id": 1, "data_type": 0, "amount": 1000, "deal_date": "2026-09-05"}])
            yield Metrics(mirror)

    def test_summary_preserves_customer_dedup_and_new_customer_dispatch(self):
        fixture = self.make_metrics()
        metrics = next(fixture)
        result = metrics.summary("2026-09-01", "2026-09-30", "ZHENYAN", ["900"])
        self.assertEqual(result["total_customers"], 1)
        self.assertEqual(result["valid_customers"], 1)
        self.assertEqual(result["dispatch_customers"], 2)
        self.assertEqual(result["new_customer_dispatch_customers"], 1)
        self.assertEqual(result["deal_amount"], 1000)
        self.assertEqual(result["dispatch_organizations"], 1)
        self.assertEqual(result["deal_organizations"], 1)

    def test_summary_accepts_current_managed_channels_shape(self):
        fixture = self.make_metrics()
        metrics = next(fixture)
        employee = metrics.employees["900"]
        employee.pop("managed_channel_ids")
        employee["managed_channels"] = [{"channel_id": 10, "channel_name": "渠道一"}]

        channels, warning = metrics.channel_scope("ZHENYAN", ["900"])

        self.assertIsNone(warning)
        self.assertEqual(channels, {"10"})

    def test_summary_uses_configured_oa_headline_snapshot_and_caches_it(self):
        with tempfile.TemporaryDirectory() as directory:
            client = OaSummaryClient()
            mirror = CrmMirror(client, Path(directory) / "mirror.sqlite3")
            mirror._upsert("channels", [{"channel_id": 10, "channel_name": "帧颜渠道"}])
            mirror._upsert("customers", [{"customer_id": 1, "channel_id": 10, "create_time": "2026-10-01 08:00:00"}])
            mirror._upsert("dispatches", [{"dispatch_id": 11, "customer_id": 1, "create_time": "2026-10-01 09:00:00"}])
            mirror._upsert("deals", [{"deal_id": 12, "customer_id": 1, "amount": 880, "deal_status": 1, "transaction_type": 2, "create_time": "2026-10-01 10:00:00"}])
            first = mirror.metric_summary({"10"}, "2026-10-01", "2026-10-09")
            second = mirror.metric_summary({"10"}, "2026-10-01", "2026-10-09")
            self.assertEqual(first["total_customers"], 21)
            self.assertEqual(first["valid_customers"], 20)
            self.assertEqual(first["dispatch_customers"], 15)
            self.assertEqual(first["deal_amount"], 12345.6)
            self.assertEqual(first["metric_source"], "OA_CHANNEL_SUMMARY")
            self.assertEqual(first["data_as_of"], "2026-10-09T22:18:39+08:00")
            self.assertEqual(second["metric_source"], "OA_CHANNEL_SUMMARY")
            self.assertEqual(len(client.calls), 1)

    def test_summary_uses_compact_ledgers_without_decoding_unrelated_raw_records(self):
        with tempfile.TemporaryDirectory() as directory:
            mirror = CrmMirror(FakeClient({}), Path(directory) / "mirror.sqlite3")
            today = beijing_now().date().isoformat()
            mirror._upsert("channels", [{"channel_id": 10, "channel_name": "帧颜渠道"}])
            mirror._upsert("customers", [{"customer_id": 1, "channel_id": 10, "create_time": f"{today} 08:00:00"}])
            mirror._upsert("dispatches", [{"dispatch_id": 11, "customer_id": 1, "org_id": 7, "create_time": f"{today} 09:00:00"}])
            mirror._upsert("deals", [{"deal_id": 12, "customer_id": 1, "org_id": 7, "amount": 880, "deal_status": 1, "transaction_type": 2, "create_time": f"{today} 10:00:00"}])
            # A malformed unrelated raw payload would have crashed the old
            # eager Metrics constructor.  The dashboard summary must now only
            # read the compact indexes and remain available.
            with mirror._connection() as connection:
                connection.execute(
                    "INSERT INTO crm_record(kind,record_id,payload,provider_updated_at,event_date,mirrored_at) VALUES(?,?,?,?,?,?)",
                    ("dispatches", "unrelated", "not-json", "", today, f"{today} 10:00:00"),
                )
            result = Metrics(mirror).summary(today, today, "ZHENYAN", [])
            self.assertEqual(result["dispatch_customers"], 1)
            self.assertEqual(result["deal_amount"], 880)

    @patch("legacy_mirror.beijing_now", return_value=datetime(2026, 10, 1, tzinfo=BEIJING))
    def test_deep_dive_uses_first_dispatch_item_and_deal_cycle(self, _clock):
        fixture = self.make_metrics()
        metrics = next(fixture)
        result = metrics.deep_dive("2026-09-01", "2026-09-30", "ZHENYAN", ["900"])
        self.assertEqual(result["dispatch_projects"][0]["name"], "微整注射")
        self.assertEqual(result["dispatch_projects"][0]["dispatch_customers"], 1)
        self.assertEqual(result["cycle_days"], 3)
        self.assertEqual(result["organization_types"][0]["path"], "合作机构 / 优选机构")

    @patch("legacy_mirror.beijing_now", return_value=datetime(2026, 10, 1, tzinfo=BEIJING))
    def test_dispatch_project_share_uses_deduped_actual_dispatches_in_selected_period(self, _clock):
        fixture = self.make_metrics()
        metrics = next(fixture)
        # An older project and a second in-period dispatch for one customer
        # must not change this period's customer count or project attribution.
        metrics.source._upsert("dispatches", [
            {"dispatch_id":"200000000000000003", "customer_id":"100000000000000001", "create_time":"2026-08-31 10:00:00"},
            {"dispatch_id":"200000000000000004", "customer_id":"100000000000000001", "create_time":"2026-09-04 10:00:00"},
        ])
        metrics.source._upsert("dispatch_items", [
            {"item_id":"2", "dispatch_id":"200000000000000003", "data_name":"历史项目"},
            {"item_id":"3", "dispatch_id":"200000000000000004", "data_name":"重复派单项目"},
        ])
        result = metrics.deep_dive("2026-09-01", "2026-09-30", "ZHENYAN", ["900"])
        projects = {row["name"]:row for row in result["dispatch_projects"]}
        self.assertEqual(sum(row["dispatch_customers"] for row in projects.values()), 2)
        self.assertEqual(sum(row["share"] for row in projects.values()), 100)
        self.assertEqual(projects["微整注射"]["dispatch_customers"], 1)
        self.assertEqual(projects["微整注射"]["share"], 50)
        self.assertNotIn("历史项目", projects)
        self.assertNotIn("重复派单项目", projects)

    @patch("legacy_mirror.beijing_now", return_value=datetime(2026, 10, 1, tzinfo=BEIJING))
    def test_deep_dive_uses_data_name_even_when_data_type_is_zero(self, _clock):
        fixture = self.make_metrics()
        metrics = next(fixture)
        metrics.source._upsert("dispatch_items", [{"item_id": 1, "dispatch_id": 200000000000000001, "customer_id": 100000000000000001, "data_id": 999, "data_name": "项目分类直出名称", "data_type": 0, "create_time": "2026-09-02 10:00:01"}])
        result = metrics.deep_dive("2026-09-01", "2026-09-30", "ZHENYAN", ["900"])
        self.assertIn("项目分类直出名称", {row["name"] for row in result["dispatch_projects"]})

    @patch("legacy_mirror.beijing_now", return_value=datetime(2026, 10, 1, tzinfo=BEIJING))
    def test_project_range_reads_only_customers_from_selected_channels(self, _clock):
        fixture = self.make_metrics()
        metrics = next(fixture)
        metrics.source._upsert("customers", [
            {"customer_id": 100000000000000099, "channel_id": 20, "create_time": "2026-09-01 08:00:00", "update_time": "2026-09-01 08:00:00"},
        ])
        metrics.source._upsert("dispatches", [
            {"dispatch_id": 200000000000000099, "customer_id": 100000000000000099, "create_time": "2026-09-03 09:00:00", "update_time": "2026-09-03 09:00:00"},
        ])

        selected = metrics.source.records_in_range_for_channels("dispatches", "2026-09-01", "2026-09-30", {"10"})
        other = metrics.source.records_in_range_for_channels("dispatches", "2026-09-01", "2026-09-30", {"20"})

        self.assertEqual({str(row["dispatch_id"]) for row in selected}, {"200000000000000001", "200000000000000002"})
        self.assertEqual({str(row["dispatch_id"]) for row in other}, {"200000000000000099"})

    def test_historical_ledger_uses_customer_index_and_deduplicates_dispatches(self):
        with tempfile.TemporaryDirectory() as directory:
            mirror = CrmMirror(FakeClient({}), Path(directory) / "mirror.sqlite3")
            mirror._upsert("customers", [
                {"customer_id": 1, "channel_id": 10, "create_time": "2026-01-01 00:00:00", "update_time": "2026-01-01 00:00:00"},
                {"customer_id": 2, "channel_id": 20, "create_time": "2026-01-01 00:00:00", "update_time": "2026-01-01 00:00:00"},
            ])
            mirror._upsert("dispatches", [
                {"dispatch_id": 101, "customer_id": 1, "create_time": "2026-02-01 09:00:00", "update_time": "2026-02-01 09:00:00"},
                {"dispatch_id": 102, "customer_id": 1, "create_time": "2026-02-04 09:00:00", "update_time": "2026-02-04 09:00:00"},
                {"dispatch_id": 103, "customer_id": 2, "create_time": "2026-02-04 09:00:00", "update_time": "2026-02-04 09:00:00"},
            ])
            mirror._upsert("deals", [
                {"deal_id": 201, "customer_id": 1, "create_time": "2026-02-05 09:00:00", "amount": 1200, "deal_status": 1, "transaction_type": 2, "update_time": "2026-02-05 09:00:00"},
                {"deal_id": 202, "customer_id": 1, "create_time": "2026-02-06 09:00:00", "amount": 800, "deal_status": 2, "transaction_type": 2, "update_time": "2026-02-06 09:00:00"},
            ])
            result = mirror.historical_summary({"10"}, "2026-02-01", "2026-02-28")
            self.assertEqual(result["dispatch_customers"], 1)
            self.assertEqual(result["deal_customers"], 1)
            self.assertEqual(result["deal_orders"], 1)
            self.assertEqual(result["deal_amount"], 1200)


if __name__ == "__main__":
    unittest.main()
