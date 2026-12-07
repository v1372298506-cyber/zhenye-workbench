"""Regression checks for Open Platform date and customer-dedup semantics."""
import tempfile
import unittest
from pathlib import Path

from metric_aggregation import Metrics
from legacy_mirror import CrmMirror
from open_platform import OpenPlatformSettings


class Client:
    settings = OpenPlatformSettings("https://example.test", "ak_test", "test-secret", "Workbench-Test/1.0", "2024-01-01", priority_days=90)


class DispatchTimeTest(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.mirror = CrmMirror(Client(), Path(self.directory.name) / "mirror.sqlite3")
        self.mirror._upsert("channels", [
            {"channel_id": 10, "channel_name": "帧颜渠道"},
            {"channel_id": 20, "channel_name": "野美渠道"},
            {"channel_id": 30, "channel_name": "其他业务渠道"},
        ])
        self.mirror._upsert("customers", [
            {"customer_id": 1, "channel_id": 10, "create_time": "2026-08-01 00:00:00", "customer_type": None},
            {"customer_id": 2, "channel_id": 10, "create_time": "2026-09-01 00:00:00", "customer_type": None},
            {"customer_id": 3, "channel_id": 10, "create_time": "2026-08-01 00:00:00", "customer_type": None},
        ])
        self.mirror._upsert("dispatches", [
            {"dispatch_id": 10, "customer_id": 1, "create_time": "2026-09-01 00:00:00"},
            {"dispatch_id": 11, "customer_id": 1, "create_time": "2026-09-02 00:00:00"},
            {"dispatch_id": 12, "customer_id": 2, "create_time": "2026-10-01 00:00:00"},
            {"dispatch_id": 13, "customer_id": 3, "create_time": "2026-09-30 23:59:59"},
        ])
        self.mirror._upsert("deals", [
            {"deal_id": 100, "customer_id": 1, "amount": 1000, "deal_status": 1, "transaction_type": 2, "create_time": "2026-09-05 00:00:00"},
            {"deal_id": 101, "customer_id": 2, "amount": 500, "deal_status": 1, "transaction_type": 2, "create_time": "2026-09-05 00:00:00"},
        ])

    def tearDown(self):
        self.directory.cleanup()

    def test_actual_dispatch_uses_dispatch_time_and_customer_dedup(self):
        result = Metrics(self.mirror).summary("2026-09-01", "2026-09-30", "ZHENYAN", [])
        self.assertEqual(result["dispatch_customers"], 2)
        self.assertEqual(result["new_customer_dispatch_customers"], 0)

    def test_all_brand_scope_is_the_two_brand_union_only(self):
        channels, warning = Metrics(self.mirror).channel_scope("ALL", [])
        self.assertIsNone(warning)
        self.assertEqual(channels, {"10", "20"})

    def test_dispatch_deal_intersection_requires_current_period_dispatch(self):
        result = Metrics(self.mirror).summary("2026-09-01", "2026-09-30", "ZHENYAN", [])
        self.assertEqual(result["deal_customers"], 2)
        self.assertEqual(result["dispatch_deal_customers"], 1)


if __name__ == "__main__":
    unittest.main()
