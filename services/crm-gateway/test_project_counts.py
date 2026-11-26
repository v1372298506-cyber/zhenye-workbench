import copy
import unittest
from open_platform import OpenPlatformError
from search_query import SearchQueries
from test_analytics_query import AnalyticsProvider,metric

class CountsProvider(AnalyticsProvider):
    def request(self,method,path,payload):
        response=super().request(method,path,payload)
        if path.endswith('/catalog'):response['dimensions']=[{'id':'dispatch_project','supported_groups':['channel_current']}]
        return response

class ProjectCountsTest(unittest.TestCase):
    def test_counts_only_reuses_the_sales_project_dimension_without_deals_or_detail_scans(self):
        provider=CountsProvider();reader=SearchQueries(provider,analytics_enabled=True)
        value=reader.dispatch_project_counts('2026-10-13','2026-10-13','ZHENYAN',['1'])
        self.assertEqual([r['dispatch_customers'] for r in value['dispatch_projects']],[1,1])
        queries=[body for _,path,body in provider.calls if path.endswith('/query')]
        self.assertEqual(len(queries),1);self.assertEqual(queries[0]['metrics'],['dispatched_customers'])
        self.assertEqual(queries[0]['dimensions'],['dispatch_project'])
        self.assertEqual(queries[0]['filters']['channel_ids'],['10'])
        self.assertFalse(any('/customers/' in path or '/dispatches/' in path or '/deals/' in path for _,path,_ in provider.calls))
        self.assertTrue(all(r['tenant_id'] is None for r in value['dispatch_projects']))
    def test_batch_reads_each_authorized_scope_once_and_keeps_the_denied_scope_separate(self):
        provider=CountsProvider()
        reader=SearchQueries(provider,analytics_enabled=True)
        scopes=[reader.scope('2026-10-13','2026-10-13',brand,[employee])
                for brand,employee in [('ZHENYAN','1'),('YEMEI','1'),('YEMEI','2')]]
        first,denied,last=reader.dispatch_project_count_batches(scopes)
        self.assertEqual([r['dispatch_customers'] for r in first['rows'][0]['dispatch_projects']],[1,1])
        self.assertIn('error',denied)
        self.assertEqual(last['rows'][0]['dispatch_projects'],[])
        batches=[body for _,path,body in provider.calls if path.endswith('/query/batch')]
        self.assertEqual(len(batches),1)
        self.assertEqual(len(batches[0]['queries']),2)
        self.assertTrue(all(item['query']['dimensions']==['dispatch_project'] and
                            item['query']['metrics']==['dispatched_customers'] for item in batches[0]['queries']))

    def test_count_only_preserves_an_explicit_tenant_but_rejects_a_malformed_one(self):
        for tenant in ('1',None,1):
            provider=CountsProvider()
            def alter(response,body):
                if body.get('dimensions')==['dispatch_project']:
                    for row in response['rows']:row['dimensions']['dispatch_project']['tenant_id']=tenant
                return response
            provider.transform=alter;reader=SearchQueries(provider,analytics_enabled=True)
            if tenant=='1':self.assertTrue(all(r['tenant_id']=='1' for r in reader.dispatch_project_counts('2026-10-13','2026-10-13','ZHENYAN',['1'])['dispatch_projects']))
            else:
                with self.assertRaises(OpenPlatformError):reader.dispatch_project_counts('2026-10-13','2026-10-13','ZHENYAN',['1'])
    def test_missing_capability_or_source_failure_never_starts_a_legacy_scan(self):
        for status in (None,403,503):
            provider=AnalyticsProvider() if status is None else CountsProvider()
            provider.query_status=status;reader=SearchQueries(provider,analytics_enabled=True)
            with self.assertRaises(OpenPlatformError):reader.dispatch_project_counts('2026-10-13','2026-10-13','ZHENYAN',['1'])
            self.assertFalse(any('/customers/' in path or '/dispatches/' in path for _,path,_ in provider.calls))
    def test_unknown_count_is_not_a_zero_ranking(self):
        provider=CountsProvider()
        def alter(response,body):
            if body.get('dimensions')==['dispatch_project']:response['rows'][0]['metrics']['dispatched_customers']={'value':None,'status':'unavailable','reason':'source_not_ready'}
            return response
        provider.transform=alter
        with self.assertRaises(OpenPlatformError):SearchQueries(provider,analytics_enabled=True).dispatch_project_counts('2026-10-13','2026-10-13','ZHENYAN',['1'])
    def test_project_coverage_may_overlap_and_never_becomes_a_sum_of_unique_customers(self):
        provider=CountsProvider()
        def alter(response,body):
            if body.get('dimensions')==['dispatch_project']:
                for row in response['rows']:row['metrics']['dispatched_customers']=metric(2)
            return response
        provider.transform=alter
        rows=SearchQueries(provider,analytics_enabled=True).dispatch_project_counts('2026-10-13','2026-10-13','ZHENYAN',['1'])['dispatch_projects']
        self.assertEqual([r['dispatch_customers'] for r in rows],[2,2])
    def test_brand_boundary_and_empty_period_are_preserved(self):
        reader=SearchQueries(CountsProvider(),analytics_enabled=True)
        self.assertEqual(reader.dispatch_project_counts('2026-10-13','2026-10-13','YEMEI',['2'])['dispatch_projects'],[])
        with self.assertRaises(OpenPlatformError):reader.dispatch_project_counts('2026-10-13','2026-10-13','YEMEI',['1'])

if __name__=='__main__':unittest.main()
