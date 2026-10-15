import copy
from contextlib import ExitStack
import unittest
from datetime import date, timedelta
from unittest.mock import patch

import app
from open_platform import OpenPlatformError
from search_query import SearchQueries, SearchSource, uncovered_ranges


class Provider:
    def __init__(self):
        self.calls = []
        self.fail_kind = None
        self.datasets = {
            "employees": [{"crm_employee_id": 1, "managed_channels": [{"channel_id": 10}], "create_time": "2024-01-01", "del_flag": 0}, {"crm_employee_id": 2, "managed_channels": [{"channel_id": 20}], "create_time": "2024-01-01", "del_flag": 0}],
            "channels": [{"channel_id": 10, "channel_name": "帧颜", "channel_type_id": 1, "del_flag": 0}, {"channel_id": 20, "channel_name": "野美", "channel_type_id": 2, "del_flag": 0}, {"channel_id": 30, "channel_name": "other", "channel_type_id": 3, "del_flag": 0}],
            "channel-types": [{"type_id": 1, "type_name": "帧颜", "parent_id": None, "children": []}, {"type_id": 2, "type_name": "野美", "parent_id": None, "children": []}],
            "customers": [{"customer_id": 1836329200961851392, "channel_id": 10, "create_time": "2026-10-13 08:00:00", "update_time": "2026-10-13 08:00:00", "customer_type": None, "del_flag": 0}, {"customer_id": 102, "channel_id": 10, "create_time": "2026-10-13 09:00:00", "update_time": "2026-10-13 09:00:00", "customer_type": 6, "del_flag": 0}, {"customer_id": 103, "channel_id": 10, "create_time": "2024-01-01 09:00:00", "update_time": "2026-10-13 09:00:00", "customer_type": 2, "del_flag": 0}, {"customer_id": 104, "channel_id": 20, "create_time": "2026-10-13 09:00:00", "update_time": "2026-10-13 09:00:00", "customer_type": 2, "del_flag": 0}],
            "dispatches": [{"dispatch_id": 201, "customer_id": 1836329200961851392, "create_time": "2026-10-13 09:00:00", "update_time": "2026-10-13 09:00:00", "org_id": 1, "del_flag": 0}, {"dispatch_id": 202, "customer_id": 103, "create_time": "2026-10-13 09:00:00", "update_time": "2026-10-13 09:00:00", "org_id": 1, "del_flag": 0}, {"dispatch_id": 203, "customer_id": 103, "create_time": "2026-10-13 10:00:00", "update_time": "2026-10-13 10:00:00", "org_id": 1, "del_flag": 0}],
            "deals": [{"deal_id": 301, "customer_id": 103, "dispatch_id": 202, "amount": .1, "transaction_type": 2, "deal_status": 1, "deal_date": "2026-10-13", "create_time": "2026-10-13 12:00:00", "update_time": "2026-10-13 12:00:00", "org_id": 1, "del_flag": 0}, {"deal_id": 302, "customer_id": 103, "dispatch_id": 202, "amount": .2, "transaction_type": 2, "deal_status": 1, "deal_date": "2026-10-13", "create_time": "2026-10-13 12:00:00", "update_time": "2026-10-13 12:00:00", "org_id": 1, "del_flag": 0}, {"deal_id": 303, "customer_id": 103, "dispatch_id": 202, "amount": 90000, "transaction_type": 0, "deal_status": 1, "deal_date": "2026-10-13", "create_time": "2026-10-13 12:00:00", "update_time": "2026-10-13 12:00:00", "org_id": 1, "del_flag": 0}],
            "dispatch-items": [{"item_id": 401, "dispatch_id": 201, "customer_id": 1836329200961851392, "create_time": "2026-10-13 09:00:00", "update_time": "2026-10-13 09:00:00", "data_name": "A", "data_id": 1, "del_flag": 0}, {"item_id": 402, "dispatch_id": 202, "customer_id": 103, "create_time": "2026-10-13 09:00:00", "update_time": "2026-10-13 09:00:00", "data_name": "B", "data_id": 2, "del_flag": 0}],
            "deal-items": [],
            "organizations": [{"org_id": 1, "org_name": "Organization", "org_type": 1, "del_flag": 0}],
            "organization-types": [{"type_id": 1, "type_name": "机构分类", "parent_id": None, "children": []}],
        }

    def request(self, method, path, payload):
        self.calls.append((method, path, copy.deepcopy(payload)))
        kind = path.split("/")[-2]
        if self.fail_kind == kind:
            raise OpenPlatformError(503, "OPEN_PLATFORM_DATA_UNAVAILABLE")
        rows = copy.deepcopy(self.datasets.get(kind, []))
        if path.endswith("/tree"):
            return {"results": rows, "paging": {}}
        direct = "filters" not in payload and not path.endswith("/tree")
        conditions = payload.get("filters")
        if conditions is None:
            conditions = []
            for field, value in payload.items():
                if field in {"limit", "after"}:
                    continue
                if field in {"create_time", "update_time", "deal_date"}:
                    conditions.append({"field": field, "op": "between", "value": value[0], "high_value": value[1]})
                else:
                    conditions.append({"field": field, "op": "in", "values": value if isinstance(value, list) else [value]})
        for condition in conditions:
            field = condition["field"]
            if condition["op"] == "in":
                def value(row):
                    if field == "channel_id" and kind in {"dispatches", "deals"}:
                        customer = next((item for item in self.datasets["customers"] if item["customer_id"] == row["customer_id"]), {})
                        return customer.get("channel_id")
                    return row.get(field)
                rows = [row for row in rows if str(value(row)) in {str(item) for item in condition["values"]}]
            elif condition["op"] == "between":
                rows = [row for row in rows if condition["value"] <= str(row.get(field, "")) <= condition["high_value"]]
            elif condition["op"] == "lte":
                rows = [row for row in rows if str(row.get(field, "")) <= condition["value"]]
            elif condition["op"] == "gte":
                rows = [row for row in rows if str(row.get(field, "")) >= condition["value"]]
        if direct and kind in {"dispatches", "deals"}:
            parent = "dispatch_id" if kind == "dispatches" else "deal_id"
            for row in rows:
                customer = next((copy.deepcopy(item) for item in self.datasets["customers"] if item["customer_id"] == row["customer_id"]), None)
                if customer:
                    customer.update({"customer_name": "do-not-retain", "phone_number": ["do-not-retain"], "wechat_number": ["do-not-retain"]})
                row["customer"] = customer
                row["customer_name"] = "do-not-retain"
                row["items"] = [copy.deepcopy(item) for item in self.datasets.get("dispatch-items" if kind == "dispatches" else "deal-items", []) if item[parent] == row[parent]]
        return {"results": rows, "paging": {}, "server_time": "2026-10-14 11:00:00"}


class SearchQueryTest(unittest.TestCase):
    def query(self, provider=None):
        return SearchQueries(provider or Provider())

    def test_week_month_plan_reuses_only_uncovered_windows_and_preserves_order(self):
        provider=Provider()
        query=self.query(provider)
        month=query.scope('2026-10-01','2026-10-13','ZHENYAN',['1'])
        week=query.scope('2026-10-07','2026-10-13','ZHENYAN',['1'])
        rows=query.summaries([month,week])
        self.assertEqual([item['rows'][0]['total_customers'] for item in rows],[2,2])
        for kind in ('customers','dispatches','deals'):
            windows=[]
            for _,path,body in provider.calls:
                if path.endswith(f'/{kind}/search'):
                    conditions=[item for item in body.get('filters',[]) if item['field']=='create_time' and item['op']=='between']
                    windows.extend((item['value'][:10],item['high_value'][:10]) for item in conditions)
            self.assertEqual(windows,[('2026-10-07','2026-10-13'),('2026-10-01','2026-10-06')])
        self.assertEqual(sum(path.endswith('employees/search') for _,path,_ in provider.calls),1)
        self.assertEqual(sum(path.endswith('channel-types/tree') for _,path,_ in provider.calls),1)
        self.assertEqual(query._flights,{})

    def test_broad_range_failure_does_not_erase_a_completed_narrow_item(self):
        provider=Provider();original=provider.request
        def fail_month(method,path,payload):
            conditions=payload.get('filters',[])
            if path.endswith('/customers/search') and any(item['field']=='create_time' and item.get('value','').startswith('2026-10-01') for item in conditions):
                raise OpenPlatformError(503,'OPEN_PLATFORM_SEARCH_QUERY_BUDGET')
            return original(method,path,payload)
        provider.request=fail_month;query=self.query(provider)
        rows=query.summaries([query.scope('2026-10-01','2026-10-13','ZHENYAN',['1']),query.scope('2026-10-13','2026-10-13','ZHENYAN',['1'])])
        self.assertEqual(rows[0]['error']['detail'],'OPEN_PLATFORM_SEARCH_QUERY_BUDGET')
        self.assertEqual(rows[1]['rows'][0]['total_customers'],2)
        self.assertEqual(query.scheduler.active,0)

    def test_uncovered_windows_handle_overlap_and_month_boundary(self):
        self.assertEqual(uncovered_ranges('2026-09-29','2026-10-04',[('2026-09-30','2026-10-02')]),[('2026-09-29','2026-09-29'),('2026-10-03','2026-10-04')])
        self.assertEqual(uncovered_ranges('2026-10-01','2026-10-03',[('2026-09-01','2026-10-10')]),[])

    def test_mixed_ranges_are_requeried_after_completion(self):
        provider=Provider();query=self.query(provider)
        scopes=[query.scope('2026-10-01','2026-10-13','ZHENYAN',['1']),query.scope('2026-10-13','2026-10-13','ZHENYAN',['1'])]
        query.summaries(scopes);first=len(provider.calls);query.summaries(scopes)
        self.assertEqual(len(provider.calls),first*2)

    def test_cross_month_customer_and_duplicate_dispatch_are_counted_once(self):
        query = self.query()
        row = query.summary("2026-10-13", "2026-10-13", "ZHENYAN", ["1"])
        self.assertEqual(row["total_customers"], 2)
        self.assertEqual(row["valid_customers"], 1)
        self.assertEqual(row["dispatch_customers"], 2)
        self.assertEqual(row["new_customer_dispatch_customers"], 1)
        self.assertEqual(row["deal_customers"], 1)
        self.assertEqual(row["deal_orders"], 2)
        self.assertEqual(row["deal_amount"], .3)
        self.assertNotIn("data_as_of", row)  # server_time is not source freshness
        self.assertEqual(query._flights, {})
        self.assertFalse(hasattr(query, "_known"))

    def test_only_existing_read_endpoints_and_requested_employees_are_used(self):
        provider = Provider()
        self.query(provider).summary("2026-10-13", "2026-10-13", "ZHENYAN", ["1"])
        self.assertTrue(all(path.endswith(("/search", "/tree")) for _, path, _ in provider.calls))
        employee = next(body for _, path, body in provider.calls if path.endswith("employees/search"))
        self.assertEqual(employee["filters"][0]["values"], [1])
        # v10 narrows upstream reads to the requested customer channels.
        for _, path, body in provider.calls:
            if path.endswith(("dispatches/search", "deals/search")):
                self.assertIn({"field": "channel_id", "op": "in", "values": [10]}, body["filters"])
                self.assertNotIn("items", body["properties"])

    def test_batch_shares_period_reads_and_does_not_retain_results(self):
        provider = Provider()
        query = self.query(provider)
        scopes = [query.scope("2026-10-13", "2026-10-13", brand, [employee]) for brand, employee in [("ZHENYAN", "1"), ("YEMEI", "2")]]
        rows = query.summaries(scopes)
        self.assertEqual(rows[0]["rows"][0]["total_customers"], 2)
        self.assertEqual(rows[1]["rows"][0]["total_customers"], 1)
        self.assertEqual(sum(path.endswith("dispatches/search") for _, path, _ in provider.calls), 1)
        before = len(provider.calls)
        query.summaries(scopes)
        self.assertEqual(len(provider.calls), before * 2)

    def test_all_brand_scope_excludes_unrelated_channels(self):
        row = self.query().summary("2026-10-13", "2026-10-13", "ALL", [])
        self.assertEqual(row["total_customers"], 3)

    def test_missing_employee_is_an_item_error_not_zero(self):
        query = self.query()
        rows = query.summaries([query.scope("2026-10-13", "2026-10-13", "ZHENYAN", ["1"]), query.scope("2026-10-13", "2026-10-13", "ZHENYAN", ["99"])])
        self.assertIn("rows", rows[0])
        self.assertEqual(rows[1]["error"]["detail"], "OPEN_PLATFORM_QUERY_EMPLOYEE_NOT_FOUND")

    def test_history_does_not_scan_new_customers_across_all_history(self):
        provider = Provider()
        row = self.query(provider).historical_summary("2026-10-01", "2026-10-13", "ZHENYAN", ["1"])
        self.assertEqual(row["deal_amount"], .3)
        for _, path, body in provider.calls:
            if path.endswith("customers/search"):
                self.assertTrue(any(item["field"] == "customer_id" for item in body["filters"]))
                self.assertFalse(any(item["field"] in {"create_time", "update_time"} for item in body["filters"]))

    def test_history_uses_one_sided_cutoff_and_excludes_later_events(self):
        provider = Provider()
        provider.datasets["dispatches"].append({**provider.datasets["dispatches"][0], "dispatch_id": 204, "create_time": "2026-10-14 01:00:00", "update_time": "2026-10-14 01:00:00"})
        row = self.query(provider).historical_summary("2024-01-01", "2026-10-13", "ZHENYAN", ["1"])
        self.assertEqual(row["dispatch_customers"], 2)
        for _, path, body in provider.calls:
            if path.endswith(("dispatches/search", "deals/search")):
                self.assertIn({"field": "create_time", "op": "lte", "value": "2026-10-13 23:59:59"}, body["filters"])
                self.assertFalse(any(item["op"] == "between" for item in body["filters"]))

    def test_history_rejects_ignored_cutoff(self):
        provider = Provider()
        original = provider.request
        def ignored(method, path, payload):
            response = original(method, path, payload)
            if path.endswith("dispatches/search"):
                response["results"].append({**provider.datasets["dispatches"][0], "dispatch_id": 204, "create_time": "2026-10-14 01:00:00"})
            return response
        provider.request = ignored
        with self.assertRaises(OpenPlatformError) as error:
            self.query(provider).historical_summary("2024-01-01", "2026-10-13", "ZHENYAN", ["1"])
        self.assertEqual(error.exception.detail, "OPEN_PLATFORM_SEARCH_FILTER_NOT_APPLIED")

    def test_query_slots_reject_overload_without_starting_more_reads(self):
        provider = Provider()
        query = SearchQueries(provider, budget_seconds=.02)
        with ExitStack() as stack:
            for _ in range(4):
                stack.enter_context(query.scheduler.admit())
            with self.assertRaises(OpenPlatformError) as error:
                query.summary("2026-10-13", "2026-10-13", "ZHENYAN", ["1"])
            self.assertEqual(error.exception.detail, "OPEN_PLATFORM_QUERY_QUEUE_TIMEOUT")
            self.assertEqual(provider.calls, [])
            self.assertEqual(query._flights, {})
        self.assertEqual(query.scheduler.active, 0)

    def test_upstream_failure_never_returns_partial_counts(self):
        provider = Provider()
        provider.fail_kind = "deals"
        with self.assertRaises(OpenPlatformError):
            self.query(provider).summary("2026-10-13", "2026-10-13", "ZHENYAN", ["1"])

    def test_missing_type_field_is_not_treated_as_valid_null(self):
        provider = Provider()
        del provider.datasets["customers"][0]["customer_type"]
        with self.assertRaises(OpenPlatformError) as error:
            self.query(provider).summary("2026-10-13", "2026-10-13", "ZHENYAN", ["1"])
        self.assertEqual(error.exception.detail, "OPEN_PLATFORM_QUERY_INVALID_RESPONSE")

    def test_provider_ignoring_filters_is_rejected_instead_of_miscounted(self):
        provider = Provider()
        original = provider.request
        def leaking(method, path, payload):
            result = original(method, path, payload)
            if path.endswith("dispatches/search"):
                row = copy.deepcopy(provider.datasets["dispatches"][0])
                row["create_time"] = "2020-01-01 00:00:00"
                result["results"].append(row)
            return result
        provider.request = leaking
        with self.assertRaises(OpenPlatformError) as error:
            self.query(provider).summary("2026-10-13", "2026-10-13", "ZHENYAN", ["1"])
        self.assertEqual(error.exception.detail, "OPEN_PLATFORM_SEARCH_FILTER_NOT_APPLIED")

    def test_partial_pages_or_unresolved_relations_cannot_escape_budget(self):
        provider = Provider()
        query = SearchQueries(provider, budget_seconds=0)
        with self.assertRaises(OpenPlatformError) as error:
            query.summary("2026-10-13", "2026-10-13", "ZHENYAN", ["1"])
        self.assertEqual(error.exception.detail, "OPEN_PLATFORM_SEARCH_QUERY_BUDGET")
        self.assertEqual(provider.calls, [])

    def test_version_conflicts_fail_but_updated_tombstones_remove_record(self):
        target = {}
        SearchSource._merge(target, "customers", [{"customer_id": 1, "update_time": "2026-10-13", "del_flag": 0}])
        SearchSource._merge(target, "customers", [{"customer_id": 1, "update_time": "2026-10-14", "del_flag": 1}])
        self.assertEqual(target["1"]["del_flag"], 1)
        with self.assertRaises(OpenPlatformError):
            SearchSource._merge(target, "customers", [{"customer_id": 1, "update_time": "2026-10-14", "del_flag": 0}])

    def test_project_attribution_uses_first_dispatch_per_customer(self):
        query = self.query()
        row = query.deep_dive("2026-10-13", "2026-10-13", "ZHENYAN", ["1"])
        self.assertEqual(sum(project["dispatch_customers"] for project in row["dispatch_projects"]), 2)
        self.assertEqual({project["name"] for project in row["dispatch_projects"]}, {"A", "B"})
        self.assertEqual(row["gmv"], .3)

    def test_periods_are_split_under_platform_maximum(self):
        provider = Provider()
        scope = SearchQueries.scope("2026-07-01", "2026-10-13", "ZHENYAN", ["1"])
        source = SearchSource(provider, [scope])
        source.period("customers", scope["date_from"], scope["date_to"])
        for _, _, body in provider.calls:
            window = next(item for item in body["filters"] if item["field"] == "create_time")
            low, high = window["value"], window["high_value"]
            self.assertLessEqual((date.fromisoformat(high[:10]) - date.fromisoformat(low[:10])).days, 30)

    def test_inline_customer_and_items_remove_all_counterpart_backqueries(self):
        provider = Provider()
        query = self.query(provider)
        row = query.deep_dive("2026-10-13", "2026-10-13", "ZHENYAN", ["1"])
        self.assertEqual(row["gmv"], .3)
        self.assertFalse(any(path.endswith(("customers/search", "dispatch-items/search", "deal-items/search")) for _, path, _ in provider.calls))

    def test_pii_is_removed_before_request_local_data_is_retained(self):
        provider = Provider()
        source = SearchSource(provider, [SearchQueries.scope("2026-10-13", "2026-10-13", "ZHENYAN", ["1"])])
        source._event_rows("dispatches")
        self.assertNotIn("do-not-retain", str(source._loaded))
        self.assertNotIn("do-not-retain", str(source._known))

    def test_items_created_after_parent_period_are_not_lost(self):
        provider = Provider()
        provider.datasets["dispatch-items"][0]["create_time"] = "2026-10-14 09:00:00"
        provider.datasets["dispatch-items"][0]["update_time"] = "2026-10-14 09:00:00"
        row = self.query(provider).deep_dive("2026-10-13", "2026-10-13", "ZHENYAN", ["1"])
        self.assertIn("A", {item["name"] for item in row["dispatch_projects"]})

    def test_project_amounts_are_not_added_again_to_headline_gmv(self):
        provider = Provider()
        provider.datasets["deal-items"] = [{"item_id": 501, "deal_id": 301, "customer_id": 103, "dispatch_id": 202, "data_id": 1, "data_name": "A", "amount": .1, "deal_date": "2026-10-13", "deal_status": 1, "transaction_type": 2, "update_time": "2026-10-13 12:00:00", "del_flag": 0}]
        row = self.query(provider).deep_dive("2026-10-13", "2026-10-13", "ZHENYAN", ["1"])
        self.assertEqual(row["gmv"], .3)
        self.assertEqual(row["deal_projects"][0]["gmv"], .1)

    def test_deleted_customer_and_deleted_items_are_not_counted(self):
        provider = Provider()
        provider.datasets["customers"][2]["del_flag"] = 1
        row = self.query(provider).summary("2026-10-13", "2026-10-13", "ZHENYAN", ["1"])
        self.assertEqual(row["dispatch_customers"], 1)
        self.assertEqual(row["deal_amount"], 0)

    def test_null_inline_customer_does_not_become_empty_statistics(self):
        provider = Provider()
        original = provider.request
        def missing(method, path, payload):
            result = original(method, path, payload)
            if path.endswith("dispatches/search") and "filters" not in payload:
                result["results"][0]["customer"] = None
            return result
        provider.request = missing
        with self.assertRaises(OpenPlatformError) as error:
            self.query(provider).deep_dive("2026-10-13", "2026-10-13", "ZHENYAN", ["1"])
        self.assertEqual(error.exception.detail, "OPEN_PLATFORM_SEARCH_RELATION_UNAVAILABLE")

    def test_direct_default_factory_uses_search_not_proposed_endpoint(self):
        with patch.dict("os.environ", {"OPEN_PLATFORM_DIRECT_QUERY_PATH": ""}), patch("app.SearchQueries.configured", return_value=self.query()), patch("app.DirectQueries.configured") as aggregates:
            app.direct_queries.cache_clear()
            self.assertIsInstance(app.direct_queries(), SearchQueries)
            aggregates.assert_not_called()
            app.direct_queries.cache_clear()


if __name__ == "__main__":
    unittest.main()
