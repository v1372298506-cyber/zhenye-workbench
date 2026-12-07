import time
import unittest

from analytics_addons import dispatch_city_batches, request
from analytics_query import AnalyticsQueries, CONTRACT


class CityBatch:
    def __init__(self):
        self.calls = []
        self.total = {"status": "ok", "value": "9", "reason": None}
        self.city_codes = ["110000", "510100", None]
        self.next_page = None

    def _request(self, path, payload, deadline):
        self.calls.append((path, payload))
        items = []
        for subquery in payload["queries"]:
            query = subquery["query"]
            if query.get("dimensions"):
                rows = [{
                    "dimensions": {"dispatch_city": {"city_code": code, "city_name": name, "unresolved": code is None}},
                    "metrics": {"dispatched_customers": {"status": "ok", "value": str(count), "reason": None}},
                } for code, name, count in zip(self.city_codes, ["北京市", "成都市", "城市待确认"], [6, 4, 2])]
            else:
                rows = [{"dimensions": {}, "metrics": {"dispatched_customers": self.total}}]
            items.append({"key": subquery["key"], "status": "ok", "effective_period": query["period"],
                          "rows": rows, "paging": {"row_count": len(rows), "next_page_token": self.next_page},
                          "meta": {"resolved_channel_count": "2", "watermark_status": "unknown",
                                   "data_complete_through": None, "employee_scope": {
                                       "basis": "employee_current_channels", "dedup": "channel_union",
                                       "requested_employees": "2"}}})
        return {"results": list(reversed(items)), "meta": {"contract_version": CONTRACT}}


class DispatchCityTest(unittest.TestCase):
    def setUp(self):
        self.source = CityBatch()
        self.analytics = AnalyticsQueries(self.source)
        self.analytics.employee_filters = True

    def read(self):
        total = request("2026-10-01", "2026-10-31", {"channel_ids": ["101", "102"]},
                        ["dispatched_customers"], ["25", "19"])
        return dispatch_city_batches(self.analytics, [(total, 2)], time.monotonic() + 10)[0]

    def test_uses_one_batch_and_identical_date_and_scope_for_both_results(self):
        result = self.read()["rows"][0]
        self.assertEqual(result["total_dispatch_customers"], 9)
        self.assertEqual([row["dispatch_customers"] for row in result["cities"]], [6, 4, 2])
        self.assertEqual(result["cities"][-1]["city_name"], "城市待确认")
        self.assertEqual(len(self.source.calls), 1)
        path, body = self.source.calls[0]
        self.assertTrue(path.endswith("/query/batch"))
        city, total = [item["query"] for item in body["queries"]]
        self.assertEqual(city.pop("dimensions"), ["dispatch_city"])
        self.assertEqual(city, total)
        self.assertEqual(total["filters"], {"channel_ids": ["101", "102"], "employee_ids": ["19", "25"]})
        self.assertEqual(total["period"], {"start": "2026-10-01T00:00:00+08:00", "end": "2026-11-01T00:00:00+08:00"})

    def test_preserves_confirmed_cities_when_c03_is_unavailable(self):
        self.source.total = {"status": "unavailable", "value": None, "reason": "attribution_incomplete"}
        result = self.read()["rows"][0]
        self.assertIsNone(result["total_dispatch_customers"])
        self.assertEqual(len(result["cities"]), 3)

    def test_pairs_city_and_total_for_all_visible_rows_in_one_request(self):
        plans = [(request("2026-10-01", f"2026-10-{day:02d}", {"channel_ids": ["101", "102"]},
                          ["dispatched_customers"], ["25", "19"]), 2) for day in range(1, 11)]
        results = dispatch_city_batches(self.analytics, plans, time.monotonic() + 10)
        self.assertTrue(all(result["rows"][0]["total_dispatch_customers"] == 9 for result in results))
        self.assertEqual(len(results), 10)
        self.assertEqual(len(self.source.calls), 1)
        self.assertEqual(len(self.source.calls[0][1]["queries"]), 20)

    def test_comparison_reads_only_ten_city_queries_for_a_page_of_ten_rows(self):
        plans = [(request("2026-10-01", f"2026-10-{day:02d}", {"channel_ids": ["101", "102"]},
                          ["dispatched_customers"], ["25", "19"]), 2) for day in range(1, 11)]
        results = dispatch_city_batches(self.analytics, plans, time.monotonic() + 10, include_total=False)
        self.assertTrue(all(result["rows"][0]["total_dispatch_customers"] is None for result in results))
        self.assertTrue(all(len(result["rows"][0]["cities"]) == 3 for result in results))
        self.assertEqual(len(self.source.calls), 1)
        queries = [item["query"] for item in self.source.calls[0][1]["queries"]]
        self.assertEqual(len(queries), 10)
        self.assertTrue(all(query["dimensions"] == ["dispatch_city"] for query in queries))

    def test_rejects_incomplete_or_duplicated_city_rows(self):
        self.source.next_page = "unexpected"
        self.assertIn("error", self.read())
        self.source.next_page = None
        self.source.city_codes[1] = self.source.city_codes[0]
        self.assertIn("error", self.read())
