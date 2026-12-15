"""V2 wire contract fixtures without real records, identities or credentials."""
import copy
import time
import unittest
from statistics_query import CONTRACT, analytics_response, analytics_wire
from analytics_query import AnalyticsQueries
from analytics_addons import dispatch_city_batches
from open_platform import OpenPlatformError

def metric(value):
    return {"status":"ok","value":str(value),"reason":None}

class V2ContractTest(unittest.TestCase):
    def setUp(self):
        self.body={"contract_version":CONTRACT,"view":"rows","period":{"start":"2026-12-01T00:00:00+08:00","end":"2026-12-02T00:00:00+08:00"},
                   "metrics":["dispatched_customers"],"filters":{"channel_ids":["10"],"include_disabled":True}}
        self.response={"rows":[],"paging":{"next_page_token":None,"row_count":0},
            "summary":{"total":{"dispatched_customers":metric(9)},
                       "by_tenant":[{"tenant_id":"1","metrics":{"dispatched_customers":metric(9)}}]},
            "meta":{"contract_version":CONTRACT,"effective_tenants":[{"tenant_id":"1"}],
                    "basis_group":"channel_current","channel_basis":"customer_current","consistency":"source_snapshot",
                    "resolved_channel_count":"1","effective_period":self.body["period"],
                    "watermark_status":"unknown","data_complete_through":None}}

    def test_scalar_uses_summary_instead_of_empty_rows(self):
        normalized=analytics_response(self.response,self.body)
        value=AnalyticsQueries(None)._facts(normalized,self.body,1)
        self.assertEqual(value["dispatch_customers"],9)
        self.assertEqual(value["analytics_contract"],"analytics-query-v2")

    def test_missing_summary_or_legacy_contract_never_becomes_zero(self):
        for field,value in [("summary",None),("summary",{}),("meta",{**self.response["meta"],"contract_version":"analytics-query-v1"})]:
            response={**self.response,field:value}
            with self.subTest(field=field,value=value),self.assertRaises(OpenPlatformError):
                analytics_response(response,self.body)

    def test_unavailable_total_is_not_replaced_by_by_tenant_value(self):
        response=copy.deepcopy(self.response)
        response["summary"]["total"]["dispatched_customers"]={"status":"unavailable","value":None,"reason":"source_unavailable"}
        with self.assertRaises(OpenPlatformError):
            AnalyticsQueries(None)._facts(analytics_response(response,self.body),self.body,1)

    def test_project_ids_remain_isolated_across_tenants(self):
        response=copy.deepcopy(self.response)
        response["meta"]["effective_tenants"].append({"tenant_id":"2"})
        response["summary"]["by_tenant"].append({"tenant_id":"2","metrics":{"dispatched_customers":metric(0)}})
        response["rows"]=[{"tenant_id":tenant,"dimensions":{"dispatch_project":{"project_id":"7","project_name":"fixture","unmarked":False}},
                           "metrics":{"dispatched_customers":metric(1)}} for tenant in ("1","2")]
        response["paging"]["row_count"]=2
        body={**self.body,"dimensions":["dispatch_project"]}
        rows=analytics_response(response,body)["rows"]
        self.assertEqual([row["dimensions"]["dispatch_project"]["tenant_id"] for row in rows],["1","2"])
        response["rows"][1]["tenant_id"]="1"
        with self.assertRaises(OpenPlatformError):analytics_response(response,body)

    def test_unknown_or_explicitly_excluded_tenant_is_rejected(self):
        response=copy.deepcopy(self.response)
        response["summary"]["by_tenant"][0]["tenant_id"]="2"
        with self.assertRaises(OpenPlatformError):analytics_response(response,self.body)
        with self.assertRaises(OpenPlatformError):
            analytics_response(self.response,{**self.body,"filters":{**self.body["filters"],"tenant_ids":["2"]}})

    def test_batch_keeps_keyed_summary_and_abbreviated_scope_metadata(self):
        item={key:val for key,val in self.response.items() if key!="meta"}
        item.update(key="A",status="ok",effective_period=self.body["period"],
                    meta={key:self.response["meta"][key] for key in ["basis_group","consistency","watermark_status","data_complete_through","effective_tenants"]})
        result=analytics_wire("/analytics/query/batch",{"queries":[{"key":"A","query":self.body}]},
                              {"meta":{"contract_version":CONTRACT},"results":[item]})
        row=result["results"][0]
        self.assertEqual(AnalyticsQueries(None)._facts(row,self.body,1,batch=True)["dispatch_customers"],9)

    def test_employee_partitions_are_combined_without_summing_different_people(self):
        response=copy.deepcopy(self.response)
        response["meta"]["effective_tenants"].append({"tenant_id":"2"})
        response["summary"]["by_tenant"].append({"tenant_id":"2","metrics":{"dispatched_customers":metric(0)}})
        response["rows"]=[{"tenant_id":tenant,"dimensions":{"employee":{"employee_id":"3"}},"metrics":{"dispatched_customers":metric(count)}}
                          for tenant,count in [("1",2),("2",3)]]
        response["paging"]["row_count"]=2
        body={**self.body,"dimensions":["employee"],"filters":{**self.body["filters"],"employee_ids":["3"]}}
        rows=analytics_response(response,body)["rows"]
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["metrics"]["dispatched_customers"]["value"],"5")
        response["rows"][1]["tenant_id"]="1"
        response["rows"][1]["dimensions"]["employee"]["employee_name"]="changed"
        with self.assertRaises(OpenPlatformError):analytics_response(response,body)

    def test_paged_dimensions_require_null_summary_and_keep_scope(self):
        body={**self.body,"dimensions":["dispatch_project"],"page_token":"fixture-next"}
        response={**self.response,"summary":None}
        self.assertEqual(analytics_response(response,body)["rows"],[])
        with self.assertRaises(OpenPlatformError):analytics_response(self.response,body)


    def test_city_coverage_combines_tenants_but_keeps_independent_denominator(self):
        from statistics_query import StatisticsQueries
        from query_scheduler import QueryScheduler
        response=copy.deepcopy(self.response)
        response["meta"]["effective_tenants"].append({"tenant_id":"2"})
        response["summary"]["by_tenant"].append({"tenant_id":"2","metrics":{"dispatched_customers":metric(4)}})
        city_rows=[{"tenant_id":tenant,"dimensions":{"dispatch_city":{
            "city_code":code,"city_name":name,"unresolved":code is None}},
            "metrics":{"dispatched_customers":metric(value)}}
            for tenant,code,name,value in [("1","110000","fixture",3),("2","110000","fixture",4),("1",None,"城市待确认",2)]]
        def request(method,path,payload,**kwargs):
            values=[]
            for item in payload["queries"]:
                row=copy.deepcopy(response)
                if item["query"].get("dimensions"):
                    row["rows"]=city_rows
                    row["paging"]["row_count"]=3
                values.append({**row,"key":item["key"],"status":"ok","effective_period":self.body["period"]})
            return {"meta":{"contract_version":CONTRACT},"results":values}
        reader=AnalyticsQueries(StatisticsQueries(request,QueryScheduler()))
        result=dispatch_city_batches(reader,[(self.body,1)],time.monotonic()+3)[0]["rows"][0]
        self.assertEqual(result["total_dispatch_customers"],9)
        self.assertEqual([item["dispatch_customers"] for item in result["cities"]],[7,2])

if __name__=="__main__":unittest.main()
