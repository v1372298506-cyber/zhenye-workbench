import copy
from contextlib import ExitStack
import unittest
from unittest.mock import patch

import app
from open_platform import OpenPlatformError
from search_query import DEAL_FILING_PROFILE, SearchQueries
from search_source import SearchSource, uncovered_ranges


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

    @staticmethod
    def wire_ids(value):
        if isinstance(value, list):
            return [Provider.wire_ids(item) for item in value]
        if isinstance(value, dict):
            return {key: str(item) if item is not None and (key.endswith('_id') or key in {'create_by','org_type'}) else Provider.wire_ids(item) for key,item in value.items()}
        return value

    def request(self, method, path, payload):
        self.calls.append((method, path, copy.deepcopy(payload)))
        kind = path.split("/")[-2]
        if kind in {'dispatch-items','deal-items'}:
            raise OpenPlatformError(404,'OPEN_PLATFORM_HTTP_404')
        if not isinstance(payload,dict) or any(key in payload for key in ('filters','properties','op','value','values','high_value')):
            raise OpenPlatformError(400,'OPEN_PLATFORM_HTTP_400')
        if self.fail_kind == kind:
            raise OpenPlatformError(503, "OPEN_PLATFORM_DATA_UNAVAILABLE")
        rows = copy.deepcopy(self.datasets.get(kind, []))
        if path.endswith("/tree"):
            assert payload == {}
            return {"results": self.wire_ids(rows), "paging": {}}
        conditions = []
        for field, value in payload.items():
            if field in {"limit", "after"}:
                continue
            if field.endswith('_id') or field in {'create_by','org_type'}:
                assert all(isinstance(item,str) and item.isascii() and item.isdigit() for item in (value if isinstance(value,list) else [value]))
            if field in {"create_time", "update_time", "deal_date"}:
                assert isinstance(value,list) and len(value)==2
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
        if kind == 'employees':
            for row in rows:row.setdefault('departments',[])
        if kind in {"dispatches", "deals"}:
            parent = "dispatch_id" if kind == "dispatches" else "deal_id"
            for row in rows:
                customer = next((copy.deepcopy(item) for item in self.datasets["customers"] if item["customer_id"] == row["customer_id"]), None)
                if customer:
                    customer.update({"customer_name": "do-not-retain", "phone_number": ["do-not-retain"], "wechat_number": ["do-not-retain"]})
                row["customer"] = customer
                row["customer_name"] = "do-not-retain"
                row["items"] = [copy.deepcopy(item) for item in self.datasets.get("dispatch-items" if kind == "dispatches" else "deal-items", []) if item[parent] == row[parent]]
        return {"results": self.wire_ids(rows), "paging": {}, "server_time": "2026-10-14 11:00:00"}


class SearchQueryTest(unittest.TestCase):
    def query(self, provider=None):
        return SearchQueries(provider or Provider())

    def test_recent_deals_use_the_validated_month_and_employee_scope(self):
        result = self.query().recent_deals("2026-10-01", "2026-10-31", "ZHENYAN", ["1"], 8)
        self.assertEqual([deal["id"] for deal in result["deals"]], ["302", "301"])
        self.assertEqual([deal["amount"] for deal in result["deals"]], [0.2, 0.1])

    def test_deal_filing_breakdown_uses_each_deals_month_and_only_scoped_effective_orders(self):
        provider = Provider()
        template = provider.datasets["deals"][0]
        provider.datasets["deals"] += [
            {**template, "deal_id": 304, "customer_id": 102, "amount": 500.25, "dispatch_id": None},
            {**template, "deal_id": 305, "customer_id": 102, "amount": 250, "create_time": "2026-11-01 09:00:00"},
            {**template, "deal_id": 306, "customer_id": 102, "amount": 900, "deal_status": 2},
            {**template, "deal_id": 307, "customer_id": 102, "amount": 900, "del_flag": 1},
            {**template, "deal_id": 308, "customer_id": 104, "amount": 12},
        ]
        query = self.query(provider)
        scopes = [
            query.scope("2026-10-13", "2026-11-01", "ZHENYAN", ["1"]),
            query.scope("2026-10-13", "2026-11-01", "YEMEI", ["2"]),
        ]
        actual = query.projected_summaries(scopes, DEAL_FILING_PROFILE)
        self.assertEqual(
            [item["rows"][0] for item in actual],
            [
                {"same_month_filed_deal_amount": 500.25, "other_month_filed_deal_amount": 250.30, "metric_source": "OPEN_PLATFORM_QUERY"},
                {"same_month_filed_deal_amount": 12, "other_month_filed_deal_amount": 0, "metric_source": "OPEN_PLATFORM_QUERY"},
            ],
        )
        deal_reads = [body for _, path, body in provider.calls if path.endswith("/deals/search")]
        self.assertEqual(len(deal_reads), 1)
        self.assertEqual(set(deal_reads[0]["channel_id"]), {"10", "20"})
        self.assertFalse(any(path.endswith(("/dispatches/search", "/customers/search")) for _, path, _ in provider.calls))

    def test_deal_filing_breakdown_accepts_brand_and_all_brand_aggregates(self):
        provider=Provider()
        template=provider.datasets["deals"][0]
        provider.datasets["deals"].append({**template,"deal_id":309,"customer_id":104,"amount":12})
        query=self.query(provider)
        scopes=[query.scope("2026-10-13","2026-10-13",brand,[]) for brand in ("ZHENYAN","YEMEI","ALL")]
        values=[item["rows"][0] for item in query.projected_summaries(scopes,DEAL_FILING_PROFILE)]
        self.assertEqual([row["same_month_filed_deal_amount"] for row in values],[0,12,12])
        self.assertEqual([row["other_month_filed_deal_amount"] for row in values],[0.30,0,0.30])

    def test_deal_filing_breakdown_does_not_classify_unknown_filing_dates(self):
        provider = Provider()
        provider.datasets["customers"][2]["create_time"] = None
        query = self.query(provider)
        scope = query.scope("2026-10-13", "2026-10-13", "ZHENYAN", ["1"])
        result = query.projected_summaries([scope], DEAL_FILING_PROFILE)
        self.assertEqual(result[0]["error"]["detail"], "OPEN_PLATFORM_QUERY_INVALID_RESPONSE")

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
                    if 'create_time' in body:windows.append(tuple(value[:10] for value in body['create_time']))
            self.assertEqual(windows,[('2026-10-07','2026-10-13'),('2026-10-01','2026-10-06')])
        self.assertEqual(sum(path.endswith('employees/search') for _,path,_ in provider.calls),1)
        self.assertEqual(sum(path.endswith('channel-types/tree') for _,path,_ in provider.calls),1)
        self.assertEqual(query._flights,{})

    def test_broad_range_failure_does_not_erase_a_completed_narrow_item(self):
        provider=Provider();original=provider.request
        def fail_month(method,path,payload):
            if path.endswith('/customers/search') and payload.get('create_time',[''])[0].startswith('2026-10-01'):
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
        self.assertEqual(employee['crm_employee_id'], ['1'])
        # v14 keeps customer-channel narrowing and never sends legacy keys.
        for _, path, body in provider.calls:
            if path.endswith(("dispatches/search", "deals/search")):
                self.assertEqual(body['channel_id'], ['10'])
                self.assertNotIn('filters',body)
                self.assertNotIn('properties',body)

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
                self.assertIn('customer_id',body)
                self.assertNotIn('create_time',body)
                self.assertNotIn('update_time',body)

    def test_history_preserves_original_start_and_cutoff_and_excludes_later_events(self):
        provider = Provider()
        provider.datasets["dispatches"].append({**provider.datasets["dispatches"][0], "dispatch_id": 204, "create_time": "2026-10-14 01:00:00", "update_time": "2026-10-14 01:00:00"})
        provider.datasets['deals'].append({**provider.datasets['deals'][0],'deal_id':304,'amount':700,'create_time':'2023-01-01 00:00:00','update_time':'2023-01-01 00:00:00'})
        row = self.query(provider).historical_summary("2024-01-01", "2026-10-13", "ZHENYAN", ["1"])
        self.assertEqual(row["dispatch_customers"], 2)
        self.assertEqual(row['deal_amount'],.3)
        for _, path, body in provider.calls:
            if path.endswith(("dispatches/search", "deals/search")):
                self.assertEqual(body['create_time'], ['2024-01-01 00:00:00','2026-10-13 23:59:59'])
                self.assertNotIn('filters',body)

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

    def test_sales_analysis_preserves_projects_and_cycles_without_organization_reads(self):
        provider = Provider()
        full = self.query(provider).deep_dive("2026-10-13", "2026-10-13", "ZHENYAN", ["1"])
        self.assertTrue(any(path.endswith("organizations/search") for _, path, _ in provider.calls))
        provider = Provider()
        provider.fail_kind = "organizations"
        lite = self.query(provider).sales_analysis("2026-10-13", "2026-10-13", "ZHENYAN", ["1"])
        self.assertEqual({key: value for key, value in full.items() if key != "organization_types"}, {key: value for key, value in lite.items() if key != "organization_types"})
        self.assertFalse(any("organizations/" in path or "organization-types/" in path for _, path, _ in provider.calls))
        self.assertEqual(lite["organization_types"], [])

    def test_sales_analysis_route_respects_optional_organization_flag(self):
        provider = Provider()
        with patch.object(app, "authorize"), patch.object(app, "direct_queries", return_value=self.query(provider)):
            result = app.deep_dive(app.DeepDiveQuery(date="2026-10-13", crm_employee_ids=["1"], include_organizations=False))
        self.assertEqual(result["gmv"], .3)
        self.assertFalse(any("organizations/" in path or "organization-types/" in path for _, path, _ in provider.calls))

    def test_cross_year_period_is_not_split_by_the_removed_thirty_day_limit(self):
        provider = Provider()
        scope = SearchQueries.scope("2023-07-01", "2026-10-13", "ZHENYAN", ["1"])
        source = SearchSource(provider, [scope])
        source.period("customers", scope["date_from"], scope["date_to"])
        self.assertEqual(len(provider.calls),1)
        self.assertEqual(provider.calls[0][2]['create_time'],['2023-07-01 00:00:00','2026-10-13 23:59:59'])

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

    def test_missing_inline_permissions_are_not_successful_zero_projects(self):
        for kind,field,code in [('dispatches','customer','CUSTOMER'),('dispatches','items','DISPATCH_ITEMS'),('deals','items','DEAL_ITEMS')]:
            with self.subTest(kind=kind,field=field):
                provider=Provider();original=provider.request
                def missing(method,path,payload):
                    result=original(method,path,payload)
                    if path.endswith(f'/{kind}/search'):
                        for row in result['results']:row.pop(field,None)
                    return result
                provider.request=missing
                with self.assertRaises(OpenPlatformError) as error:self.query(provider).deep_dive('2026-10-13','2026-10-13','ZHENYAN',['1'])
                self.assertEqual(error.exception.detail,f'OPEN_PLATFORM_SEARCH_{code}_PERMISSION_REQUIRED')

    def test_summary_does_not_require_project_permissions_or_backquery_customers(self):
        provider=Provider();original=provider.request
        def missing_items(method,path,payload):
            result=original(method,path,payload)
            if path.endswith(('/dispatches/search','/deals/search')):
                for row in result['results']:row.pop('items',None)
            return result
        provider.request=missing_items
        row=self.query(provider).summary('2026-10-13','2026-10-13','ZHENYAN',['1'])
        self.assertEqual(row['dispatch_customers'],2);self.assertEqual(row['deal_amount'],.3)
        customer_reads=[body for _,path,body in provider.calls if path.endswith('/customers/search')]
        self.assertEqual(len(customer_reads),1);self.assertIn('create_time',customer_reads[0])

    def test_missing_customer_permission_makes_summary_unavailable(self):
        provider=Provider();original=provider.request
        def missing_customer(method,path,payload):
            result=original(method,path,payload)
            if path.endswith('/dispatches/search'):
                for row in result['results']:row.pop('customer',None)
            return result
        provider.request=missing_customer
        with self.assertRaises(OpenPlatformError) as error:self.query(provider).summary('2026-10-13','2026-10-13','ZHENYAN',['1'])
        self.assertEqual(error.exception.detail,'OPEN_PLATFORM_SEARCH_CUSTOMER_PERMISSION_REQUIRED')

    def test_v14_string_ids_survive_scope_mapping_without_precision_loss(self):
        provider=Provider();employee='9007199254740993123';channel='9007199254740993223'
        provider.datasets['employees'][0]['crm_employee_id']=employee
        provider.datasets['employees'][0]['managed_channels'][0]['channel_id']=channel
        provider.datasets['channels'][0]['channel_id']=channel
        for row in provider.datasets['customers']:
            if row['channel_id']==10:row['channel_id']=channel
        row=self.query(provider).summary('2026-10-13','2026-10-13','ZHENYAN',[employee])
        self.assertEqual(row['total_customers'],2)
        self.assertEqual(next(body['crm_employee_id'] for _,path,body in provider.calls if path.endswith('/employees/search')),[employee])
        self.assertEqual(next(body['channel_id'] for _,path,body in provider.calls if path.endswith('/dispatches/search')),[channel])

    def test_all_response_fields_are_sanitized_before_any_request_local_retention(self):
        provider=Provider();original=provider.request
        def private_fields(method,path,payload):
            result=original(method,path,payload)
            for row in result.get('results',[]):
                row.update({'customer_name':'private-marker','phone_number':['private-marker'],'wechat_number':['private-marker'],'collaborators':[{'employee_name':'private-marker'}]})
                if path.endswith('/employees/search'):
                    for item in row['managed_channels']:item['channel_name']='private-marker'
            return result
        provider.request=private_fields
        for details in (True,False):
            source=SearchSource(provider,[SearchQueries.scope('2026-10-13','2026-10-13','ZHENYAN',['1'])],include_details=details)
            source._event_rows('dispatches')
            self.assertNotIn('private-marker',str(source.request_state))
            self.assertNotIn('private-marker',str(source._loaded))
            self.assertNotIn('private-marker',str(source._events))
            self.assertNotIn('do-not-retain',str(source.request_state))

    def test_v14_cursor_pages_keep_exact_ids_and_complete_customer_counts(self):
        provider=Provider();original=provider.request
        def paged(method,path,payload):
            result=original(method,path,payload)
            if path.endswith('/customers/search') and 'create_time' in payload:
                rows=sorted((row for row in result['results'] if int(row['customer_id'])>int(payload['after'])),key=lambda row:int(row['customer_id']))
                result['results']=rows[:1]
                result['paging']={'next':{'after':rows[0]['customer_id']}} if len(rows)>1 else {}
            return result
        provider.request=paged
        row=self.query(provider).summary('2026-10-13','2026-10-13','ZHENYAN',['1'])
        self.assertEqual(row['total_customers'],2)
        self.assertEqual([body['after'] for _,path,body in provider.calls if path.endswith('/customers/search')],['0','102'])

    def test_v14_cursor_regression_is_not_treated_as_a_complete_page_set(self):
        provider=Provider();original=provider.request
        def invalid_cursor(method,path,payload):
            result=original(method,path,payload)
            if path.endswith('/customers/search'):result['paging']={'next':{'after':'0'}}
            return result
        provider.request=invalid_cursor
        with self.assertRaises(OpenPlatformError) as error:self.query(provider).summary('2026-10-13','2026-10-13','ZHENYAN',['1'])
        self.assertEqual(error.exception.detail,'OPEN_PLATFORM_SEARCH_INVALID_CURSOR')

    def test_direct_default_factory_uses_search_not_proposed_endpoint(self):
        with patch.dict("os.environ", {"OPEN_PLATFORM_DIRECT_QUERY_PATH": ""}), patch("app.SearchQueries.configured", return_value=self.query()), patch("app.DirectQueries.configured") as aggregates:
            app.direct_queries.cache_clear()
            self.assertIsInstance(app.direct_queries(), SearchQueries)
            aggregates.assert_not_called()
            app.direct_queries.cache_clear()


if __name__ == "__main__":
    unittest.main()
