import copy,time,unittest
from unittest.mock import patch
from analytics_query import AnalyticsQueries,employee_query,FACTS
from analytics_addons import request,summary,projects,dispatch_counts_batch,dispatch_cycle_summary,S01,DISPATCH,DEAL,CYCLE
from test_analytics_query import AnalyticsProvider,metric
from search_query import SearchQueries
from open_platform import OpenPlatformError

class AddonProvider(AnalyticsProvider):
    def __init__(self):
        super().__init__();self.catalog_metrics.update(S01);self.catalog_metrics.update(DISPATCH+DEAL)
    def request(self,method,path,payload):
        response=super().request(method,path,payload)
        if path.endswith('/query/batch'):
            by_key={i['key']:i['query'] for i in payload['queries']}
            for item in response['results']:
                full=self.response(by_key[item['key']])['meta']
                item['meta']={k:v for k,v in full.items() if k not in {'contract_version','channel_basis','effective_period'}}
        if path.endswith('/catalog'):
            for row in response['metrics']:row['supported_filters']=['employee_ids']
        return response
    def response(self,body):
        if not set(body['metrics'])&set(S01):return super().response(body)
        base=super().response({**body,'metrics':[field for field in body['metrics'] if field in FACTS] or ['total_customers']})
        base['rows'][0]['metrics'].update({key:metric(1) for key in body['metrics'] if key in S01})
        base['meta']['current_state_metrics']=['filed_wechat_passed_customers']
        if body['filters'].get('employee_ids'):base['meta']['employee_scope']={'requested_employees':str(len(body['filters']['employee_ids'])),'basis':'employee_current_channels','dedup':'channel_union'}
        return base

class AddonsTest(unittest.TestCase):
    def test_native_rate_and_funnel_do_not_scan_business_records(self):
        p=AddonProvider();r=SearchQueries(p,analytics_enabled=True)
        with patch('dispatch_rate.rate_facts',side_effect=AssertionError('raw rate scan')):
            value=r.summary('2026-10-13','2026-10-13','ZHENYAN',['1'])
        self.assertEqual(value['first_dispatch_customers'],1)
        self.assertEqual(value['arrival_customers'],1)
        self.assertEqual(value['wechat_passed_customers'],1)
        body=next(body for _,path,body in p.calls if path.endswith('/query') and 'first_dispatched_customers' in body.get('metrics',[]))
        self.assertEqual(body['filters']['employee_ids'],['1'])
        self.assertIn('total_customers',body['metrics'])
        self.assertFalse(any('/dispatches/' in path or '/customers/' in path for _,path,_ in p.calls))
    def comparison_reader(self):
        provider=AddonProvider()
        read=provider.request
        def request(method,path,payload):
            response=read(method,path,payload)
            if path.endswith('/catalog'):
                response['dimensions']=[{'id':'employee','supported_groups':['channel_current']}]
            return response
        provider.request=request
        return provider,SearchQueries(provider,analytics_enabled=True)

    def test_comparison_combines_only_the_needed_facts_and_funnel_metrics(self):
        p,r=self.comparison_reader()
        scope=r.scope('2026-10-13','2026-10-13','ZHENYAN',['1'])
        value=r.projected_summaries([scope],'comparison')[0]['rows'][0]
        self.assertEqual(value['first_dispatch_customers'],1)
        self.assertEqual(value['arrival_customers'],1)
        self.assertIn('wechat_pass_rate',value)
        calls=[body for _,path,body in p.calls if path.endswith('/query')]
        self.assertEqual(len(calls),1)
        self.assertEqual(set(calls[0]['metrics']),set(S01)|{'total_customers','valid_customers','dispatched_customers',
                         'current_channel_deal_customers','deal_gmv_current_channel','deal_orders'})

    def test_weekly_uses_one_ten_metric_query_and_month_uses_one_two_metric_query(self):
        provider, reader = self.comparison_reader()
        scope = reader.scope('2026-10-13','2026-10-13','ZHENYAN',['1'])
        baseline = reader.summary('2026-10-13','2026-10-13','ZHENYAN',['1'])
        provider.calls.clear()
        report = reader.projected_summaries([scope],'weekly_report')[0]['rows'][0]
        month = reader.projected_summaries([scope],'weekly_month')[0]['rows'][0]
        calls = [body for _,path,body in provider.calls if path.endswith('/query')]
        self.assertEqual(len(calls),2)
        self.assertEqual(len(calls[0]['metrics']),10)
        self.assertEqual(set(calls[1]['metrics']),{'first_dispatched_customers','deal_gmv_current_channel'})
        self.assertEqual(calls[0]['filters'],calls[1]['filters'])
        self.assertEqual(calls[0]['filters']['employee_ids'],['1'])
        for key in ('total_customers','dispatch_customers','dispatch_deal_customers','first_dispatch_customers','wechat_pass_rate','arrival_customers','deal_amount','deal_orders'):
            self.assertEqual(report[key],baseline[key])
        self.assertEqual(month['first_dispatch_customers'],baseline['first_dispatch_customers'])
        self.assertEqual(month['deal_amount'],baseline['deal_amount'])
        self.assertFalse(any('/dispatches/' in path or '/customers/' in path or '/deals/' in path for _,path,_ in provider.calls))

    def test_comparison_and_weekly_projections_recover_core_after_combined_attribution_failure(self):
        for profile, field in (('comparison','dispatched_customers'),('weekly_report','dispatched_customers'),
                               ('weekly_month','deal_gmv_current_channel')):
            with self.subTest(profile=profile):
                p,r=self.comparison_reader()
                def fail_combined(response,body):
                    if 'first_dispatched_customers' in body.get('metrics',[]):
                        response['rows'][0]['metrics'][field]={'status':'unavailable','value':None,'reason':'attribution_incomplete'}
                    return response
                p.transform=fail_combined
                scope=r.scope('2026-10-13','2026-10-13','ZHENYAN',['1'])
                value=r.projected_summaries([scope],profile)[0]['rows'][0]
                self.assertEqual(value['deal_amount'],0.3)
                self.assertNotIn('first_dispatch_customers',value)
                self.assertIn('ATTRIBUTION_INCOMPLETE',value['funnel_warning'])
        self.assertEqual(len([path for _,path,_ in p.calls if path.endswith('/query')]),2)

    def test_management_first_dispatch_uses_same_native_metric_as_weekly_summary(self):
        p=AddonProvider();r=SearchQueries(p,analytics_enabled=True)
        scope={'date_from':'2026-10-13','date_to':'2026-10-13','brand':'ZHENYAN','crm_employee_ids':['1']}
        with patch('dispatch_rate.rate_facts',side_effect=AssertionError('raw rate scan')):
            value=r.projected_summaries([scope],'management')[0]['rows'][0]
        self.assertEqual(value['first_dispatch_customers'],1)
        self.assertEqual(value['dispatch_rate_basis'],'first-dispatched-v2')
        self.assertIn('total_customers',value)
        self.assertFalse(any('/dispatches/' in path or '/customers/' in path for _,path,_ in p.calls))

    def test_independent_unknown_metric_preserves_confirmed_counts(self):
        p=AddonProvider();r=SearchQueries(p,analytics_enabled=True)
        def alter(response,body):
            if 'first_dispatched_customers' in body.get('metrics',[]):response['rows'][0]['metrics']['first_dispatched_customers']={'status':'unavailable','value':None,'reason':'source_not_ready'}
            return response
        p.transform=alter
        v=r.summary('2026-10-13','2026-10-13','ZHENYAN',['1'])
        self.assertIsNone(v['first_dispatch_customers']);self.assertEqual(v['arrival_customers'],1)
        self.assertGreater(v['total_customers'],0)
    def test_real_v29_batch_metadata_uses_item_window_without_inventing_fields(self):
        p=AddonProvider();r=SearchQueries(p,analytics_enabled=True);r.analytics.available(time.monotonic()+10)
        b=request('2026-10-13','2026-10-13',{'channel_ids':['10'],'include_disabled':True},list(S01)+['total_customers'],['1'])
        values=summary(r.analytics,[(b,1),(b,1)],time.monotonic()+10)
        self.assertEqual([v['arrival_customers'] for v in values],[1,1])
    def test_employee_limit_and_scope_mismatch(self):
        b=employee_query('2026-10-13','2026-10-13',{'channel_ids':['10'],'include_disabled':True},['total_customers'],[str(i) for i in range(1,201)])
        self.assertEqual(len(b['filters']['employee_ids']),200)
        p=AddonProvider();r=SearchQueries(p,analytics_enabled=True);r.analytics.available(time.monotonic()+10)
        b=request('2026-10-13','2026-10-13',{'channel_ids':['10'],'include_disabled':True},list(S01)+['total_customers'],['1'])
        p.transform=lambda response,body:{**response,'meta':{**response['meta'],'employee_scope':{'requested_employees':'2','basis':'employee_current_channels','dedup':'channel_union'}}}
        self.assertIn('error',summary(r.analytics,[(b,1)],time.monotonic()+10)[0])
    def test_actual_project_reconciliation_including_no_rows_and_negative_difference(self):
        p=AnalyticsProvider();r=SearchQueries(p,analytics_enabled=True)
        b=request('2026-10-13','2026-10-13',{'channel_ids':['10'],'include_disabled':True},DEAL,dimension='deal_project')
        env=p.response({**b,'metrics':['total_customers'],'dimensions':[]})
        env['rows']=[];env['paging']={'next_page_token':None,'row_count':0}
        env['reconciliation']={'scope':'full_candidate_deals','deal_customers':metric(0),'deal_orders':metric(0),'main_amount':metric(0,True),'item_amount':metric(1,True),'amount_difference':{'status':'ok','value':'-1.00','reason':None},'mismatched_orders':metric(1)}
        with patch.object(r.statistics,'_request',return_value=env):
            rows,rec=projects(r.analytics,b,1,time.monotonic()+10)
            self.assertEqual(rows,[]);self.assertEqual(rec['amount_difference'],-1)
        env['reconciliation']['amount_difference']['value']='0.00'
        with patch.object(r.statistics,'_request',return_value=env),self.assertRaises(OpenPlatformError):projects(r.analytics,b,1,time.monotonic()+10)

    def test_cycle_only_projection_weights_by_valid_orders_and_keeps_unknown_distinct_from_zero(self):
        provider=AnalyticsProvider()
        reader=SearchQueries(provider,analytics_enabled=True)
        body=request('2026-10-13','2026-10-13',{'channel_ids':['10'],'include_disabled':True},CYCLE,dimension='dispatch_project')
        env=provider.response({**body,'metrics':['total_customers'],'dimensions':[]})
        env['paging']={'next_page_token':None,'row_count':2}
        def row(project,days,samples):
            return {'dimensions':{'dispatch_project':{'tenant_id':'1','project_id':project,'project_name':project,'unmarked':False}},
                    'metrics':{'dispatched_customers':metric(4),'dispatch_cohort_cycle_avg_days':metric(days,True),'dispatch_cohort_cycle_samples':metric(samples)},
                    'cycle_diagnostics':{'candidate_orders':metric(samples),'excluded_orders':metric(0),'start_basis':'order_linked_dispatch','end_field':'deal.deal_date','precision':'calendar_day'}}
        env['rows']=[row('20',2,3),row('21',6,1)]
        with patch.object(reader.statistics,'_request',return_value=env) as send:
            result=dispatch_counts_batch(reader.analytics,[(body,1)],time.monotonic()+10,cycle_only=True)
            self.assertEqual(result[0]['rows'][0],{'cycle_days':3,'cycle_samples':4,'metric_source':'OPEN_PLATFORM_QUERY'})
            self.assertEqual(send.call_args.args[1]['metrics'],CYCLE)
            with_projects=dispatch_counts_batch(reader.analytics,[(body,1)],time.monotonic()+10,
                                              cycle_only=True,include_cycle_projects=True)
            self.assertEqual(with_projects[0]['rows'][0]['cycle_projects'],[
                {'name':'20','cycle_days':2,'cycle_samples':3},
                {'name':'21','cycle_days':6,'cycle_samples':1},
            ])
        self.assertEqual(dispatch_cycle_summary([]),{'cycle_days':None,'cycle_samples':0})
        self.assertEqual(dispatch_cycle_summary([{'cycle_days':None,'cycle_samples':2}]),{'cycle_days':None,'cycle_samples':None})
    def test_batch_cycle_reads_only_unverified_scope_individually(self):
        provider=AnalyticsProvider();reader=SearchQueries(provider,analytics_enabled=True)
        body=request('2026-10-13','2026-10-13',{'channel_ids':['10'],'include_disabled':True},CYCLE,dimension='dispatch_project')
        full=provider.response({**body,'metrics':['total_customers'],'dimensions':[]})
        full['rows']=[];full['paging']={'next_page_token':None,'row_count':0}
        short={key:full['meta'][key] for key in ('basis_group','consistency','watermark_status','data_complete_through')}
        batch={'meta':{'contract_version':'analytics-query-v1'},'results':[
            {**full,'key':'0','status':'ok','effective_period':full['meta']['effective_period'],'meta':short},
            {**full,'key':'1','status':'ok','effective_period':full['meta']['effective_period'],'meta':{**full['meta'],'resolved_channel_count':'2'}},
        ]}
        with patch.object(reader.statistics,'_request',side_effect=[batch,full]) as send:
            results=dispatch_counts_batch(reader.analytics,[(body,1),(body,1)],time.monotonic()+10,
                                          cycle_only=True,include_cycle_projects=True)
        self.assertEqual([call.args[0] for call in send.call_args_list],['/analytics/query/batch','/analytics/query'])
        self.assertEqual(results[0]['rows'][0]['cycle_projects'],[])
        self.assertEqual(results[1]['error']['detail'],'OPEN_PLATFORM_QUERY_STATS_SCOPE_CHANGED')

    def test_project_cycle_uses_linked_order_basis_and_reconciliation(self):
        p=AnalyticsProvider();r=SearchQueries(p,analytics_enabled=True)
        b=request('2026-10-13','2026-10-13',{'channel_ids':['10'],'include_disabled':True},DISPATCH,dimension='dispatch_project')
        env=p.response({**b,'metrics':['total_customers'],'dimensions':[]});env['paging']={'next_page_token':None,'row_count':1}
        env['rows']=[{'dimensions':{'dispatch_project':{'tenant_id':'1','project_id':'20','project_name':'项目','unmarked':False}},'metrics':{'dispatched_customers':metric(2),'dispatch_cohort_deal_customers':metric(1),'dispatch_cohort_deal_gmv':metric(200,True),'dispatch_cohort_cycle_avg_days':metric(7,True),'dispatch_cohort_cycle_samples':metric(1)},'cycle_diagnostics':{'candidate_orders':metric(2),'excluded_orders':metric(1),'start_basis':'order_linked_dispatch','end_field':'deal.deal_date','precision':'calendar_day'}}]
        with patch.object(r.statistics,'_request',return_value=env):
            rows,_=projects(r.analytics,b,1,time.monotonic()+10)
            self.assertEqual(rows[0]['cycle_days'],7);self.assertEqual(rows[0]['deal_orders'],2)
        env['rows'][0]['cycle_diagnostics']['candidate_orders']=metric(3)
        with patch.object(r.statistics,'_request',return_value=env),self.assertRaises(OpenPlatformError):projects(r.analytics,b,1,time.monotonic()+10)

if __name__=='__main__':unittest.main()
