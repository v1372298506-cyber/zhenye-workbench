"""Regression checks for Open Platform date and customer-dedup semantics."""
import unittest

from metric_aggregation import Metrics
from search_query import SearchQueries
from search_source import SearchSource
from test_search_query import Provider


class DispatchTimeTest(unittest.TestCase):
    def setUp(self):
        provider = Provider()
        provider.datasets["customers"] = [
            {"customer_id": identity, "channel_id": 10, "create_time": created, "update_time": created,
             "customer_type": None, "del_flag": 0}
            for identity, created in ((1, "2026-08-01 00:00:00"), (2, "2026-09-01 00:00:00"), (3, "2026-08-01 00:00:00"))
        ]
        provider.datasets["dispatches"] = [
            {"dispatch_id": identity, "customer_id": customer, "create_time": created, "org_id": 1, "del_flag": 0}
            for identity, customer, created in ((10, 1, "2026-09-01 00:00:00"), (11, 1, "2026-09-02 00:00:00"),
                                                (12, 2, "2026-10-01 00:00:00"), (13, 3, "2026-09-30 23:59:59"))
        ]
        provider.datasets["deals"] = [
            {"deal_id": identity, "customer_id": customer, "amount": amount, "deal_status": 1, "transaction_type": 2,
             "create_time": "2026-09-05 00:00:00", "deal_date": "2026-09-05", "org_id": 1, "dispatch_id": None, "del_flag": 0}
            for identity, customer, amount in ((100, 1, 1000), (101, 2, 500))
        ]
        self.reader = SearchQueries(provider)

    def test_actual_dispatch_uses_dispatch_time_and_customer_dedup(self):
        result = self.reader.summary("2026-09-01", "2026-09-30", "ZHENYAN", [])
        self.assertEqual(result["dispatch_customers"], 2)
        self.assertEqual(result["new_customer_dispatch_customers"], 0)

    def test_all_brand_scope_is_the_two_brand_union_only(self):
        scope = self.reader.scope("2026-09-01", "2026-09-30", "ALL", [])
        channels, warning = Metrics(SearchSource(self.reader, [scope])).channel_scope("ALL", [])
        self.assertIsNone(warning)
        self.assertEqual(channels, {"10", "20"})

    def test_dispatch_deal_intersection_requires_current_period_dispatch(self):
        result = self.reader.summary("2026-09-01", "2026-09-30", "ZHENYAN", [])
        self.assertEqual(result["deal_customers"], 2)
        self.assertEqual(result["dispatch_deal_customers"], 1)


if __name__ == "__main__":
    unittest.main()
