"""First-dispatch aggregation: real set oracle, scope boundaries and request counts."""
import copy
from datetime import date, timedelta
import unittest
from unittest.mock import patch

import app
from open_platform import OpenPlatformError
from search_query import SearchQueries
from statistics_query import period
from test_analytics_addons import AddonProvider
from test_analytics_query import metric


class GroupedProvider(AddonProvider):
    def __init__(self):
        super().__init__()
        self.grouping = True
        for identity in range(3, 10):
            channel = identity + 8
            self.datasets['employees'].append({'crm_employee_id':identity,'managed_channels':[{'channel_id':channel}],'create_time':'2024-01-01','del_flag':0})
            self.datasets['channels'].append({'channel_id':channel,'channel_name':'帧颜测试','channel_type_id':1,'del_flag':0})
            self.datasets['customers'].append({**self.datasets['customers'][0],'customer_id':200+identity,'channel_id':channel,'create_time':'2024-01-01 09:00:00'})
            self.datasets['dispatches'].append({**self.datasets['dispatches'][0],'dispatch_id':300+identity,'customer_id':200+identity})

    def request(self, method, path, payload):
        response = super().request(method, path, payload)
        if path.endswith('/catalog') and self.grouping:
            response['dimensions']=[{'id':'employee','supported_groups':['channel_current']}]
        return response

    def response(self, body):
        if body.get('dimensions') == ['employee']:
            filters=body['filters'];selected=set(filters['channel_ids'])
            outer={**body,'dimensions':[], 'filters':{k:v for k,v in filters.items() if k!='employee_ids'}}
            result=self.response(outer);rows=[]
            for identity in reversed(filters['employee_ids']):
                employee=next(row for row in self.datasets['employees'] if str(row['crm_employee_id'])==identity)
                channels={str(row['channel_id']) for row in employee['managed_channels']} & selected
                personal={**outer,'filters':{'channel_ids':list(channels),'include_disabled':True}}
                row=self.response(personal)['rows'][0]
                row['dimensions']={'employee':{'employee_id':identity}}
                rows.append(row)
            result.update(rows=rows,paging={'row_count':len(rows),'next_page_token':None})
            result['meta']['employee_scope']={'requested_employees':str(len(filters['employee_ids'])),'basis':'employee_current_channels','dedup':'channel_union'}
            return result
        result=super().response(body)
        if 'filed_wechat_passed_customers' in body['metrics']:
            total=int(result['rows'][0]['metrics']['total_customers']['value'])
            result['rows'][0]['metrics']['filed_wechat_passed_customers']=metric(min(1,total))
        if 'first_dispatched_customers' in body['metrics']:
            # Independent lifetime-first oracle: repeat records do not add customers;
            # old customers DO count when their first dispatch is in this window.
            customers={row['customer_id'] for row in self.datasets['customers'] if str(row['channel_id']) in body['filters']['channel_ids'] and row['del_flag']==0}
            first={}
            for row in self.datasets['dispatches']:
                if row['del_flag']==0 and row['customer_id'] in customers:
                    first[row['customer_id']]=min(first.get(row['customer_id'],row['create_time']),row['create_time'])
            start,end=body['period']['start'][:10],body['period']['end'][:10]
            result['rows'][0]['metrics']['first_dispatched_customers']=metric(sum(start<=stamp[:10]<end for stamp in first.values()))
        return result


class DailyGroupedProvider(GroupedProvider):
    def response(self, body):
        if body.get('granularity')!='day':
            return super().response(body)
        outer = {key:value for key,value in body.items() if key!='granularity'}
        result = super().response(outer)
        first = date.fromisoformat(body['period']['start'][:10])
        end = date.fromisoformat(body['period']['end'][:10])
        rows = []
        for offset in reversed(range((end-first).days)):
            day = (first+timedelta(days=offset)).isoformat()
            rows.extend(super().response({**outer,'period':period(day,day)})['rows'])
        return {**result,'rows':rows,'paging':{'row_count':len(rows),'next_page_token':None}}


def queries(provider):
    return [query['query'] for _,path,body in provider.calls if path.endswith('/query/batch') for query in body['queries']] + [body for _,path,body in provider.calls if path.endswith('/query')]


class GroupedDispatchTest(unittest.TestCase):
    def scopes(self, reader, days=('2026-10-13',), people=('1','3')):
        return [reader.scope(day,day,'ZHENYAN',[person]) for day in days for person in people]

    def test_eight_people_four_dates_become_four_first_only_queries(self):
        provider=GroupedProvider();reader=SearchQueries(provider,analytics_enabled=True)
        days=('2026-10-10','2026-10-11','2026-10-12','2026-10-13');people=('1','3','4','5','6','7','8','9')
        scopes=self.scopes(reader,days,people)
        oracle_provider=copy.deepcopy(provider);oracle_provider.grouping=False
        oracle=SearchQueries(oracle_provider,analytics_enabled=True).projected_summaries(scopes,'dispatch_goal')
        with patch('dispatch_rate.rate_facts',side_effect=AssertionError('no detail scan')):
            actual=reader.projected_summaries(scopes,'dispatch_goal')
        self.assertEqual(actual,oracle)
        self.assertEqual([r['rows'][0]['first_dispatch_customers'] for r in actual], [0]*24+[2]+[1]*7)
        self.assertEqual(len(queries(provider)),4)
        self.assertEqual(len(queries(oracle_provider)),32)
        self.assertTrue(all(q['metrics']==['first_dispatched_customers'] and q['dimensions']==['employee'] for q in queries(provider)))
        self.assertFalse(any('/customers/' in path or '/dispatches/' in path or '/deals/' in path for _,path,_ in provider.calls))

    def test_v40_reads_four_days_in_one_query_and_reuses_each_explicit_daily_bucket(self):
        days=('2026-10-10','2026-10-11','2026-10-12','2026-10-13')
        people=('1','3','4','5','6','7','8','9')
        provider=DailyGroupedProvider()
        reader=SearchQueries(provider,analytics_enabled=True,employee_day_enabled=True)
        baseline=SearchQueries(GroupedProvider(),analytics_enabled=True)
        scopes=list(reversed(self.scopes(reader,days,people)))
        oracle=baseline.projected_summaries(scopes,'dispatch_goal')
        rows=reader.projected_summaries(scopes,'dispatch_goal')
        self.assertEqual(rows,oracle)
        query,=queries(provider)
        self.assertEqual(query['granularity'],'day')
        self.assertEqual(query['period'],period(days[0],days[-1]))
        self.assertEqual(query['filters']['employee_ids'],list(people))
        self.assertFalse(any(path.endswith('/dispatches/search') for _,path,_ in provider.calls))

    def test_bad_day_bucket_is_retried_with_the_original_closed_days(self):
        for damage in ('missing','duplicate','foreign','unavailable'):
            with self.subTest(damage=damage):
                provider=DailyGroupedProvider()
                def transform(response, body):
                    if body.get('granularity')=='day':
                        rows=response['rows']
                        if damage=='missing':
                            rows.pop()
                            response['paging']['row_count']=len(rows)
                        elif damage=='duplicate':
                            rows[0]=rows[-1]
                        elif damage=='foreign':
                            rows[0]['bucket']=period('2026-10-09','2026-10-09')
                        else:
                            rows[0]['metrics']['first_dispatched_customers']={'status':'unavailable','value':None,'reason':'source_not_ready'}
                    return response
                provider.transform=transform
                reader=SearchQueries(provider,analytics_enabled=True,employee_day_enabled=True)
                dates=('2026-10-12','2026-10-13')
                rows=reader.projected_summaries(self.scopes(reader,dates),'dispatch_goal')
                self.assertEqual([row['rows'][0]['first_dispatch_customers'] for row in rows],[0,0,2,1])
                retry=[body for body in queries(provider) if 'granularity' not in body]
                self.assertEqual(len(retry),1 if damage=='unavailable' else 2)
                self.assertTrue(all(body['filters']['employee_ids']==['1','3'] for body in retry))

    def test_day_grouping_requires_identical_authorized_members_consecutive_dates_and_single_days(self):
        provider=DailyGroupedProvider()
        reader=SearchQueries(provider,analytics_enabled=True,employee_day_enabled=True)
        scopes=self.scopes(reader,('2026-10-10','2026-10-12'))
        scopes+=self.scopes(reader,('2026-10-13',),('1','4'))
        scopes.append(reader.scope('2026-10-10','2026-10-13','ZHENYAN',['1']))
        reader.projected_summaries(scopes,'dispatch_goal')
        self.assertEqual(len(queries(provider)),4)
        self.assertFalse(any('granularity' in body for body in queries(provider)))

    def test_old_provider_rejecting_mixed_batch_preserves_other_aggregate_results(self):
        class OldProvider(GroupedProvider):
            def request(self, method, path, payload):
                if path.endswith('/query/batch') and any('granularity' in entry['query'] for entry in payload['queries']):
                    self.calls.append((method,path,payload))
                    raise OpenPlatformError(400,'OPEN_PLATFORM_INVALID_ARGUMENT')
                return super().request(method,path,payload)

        provider=OldProvider()
        reader=SearchQueries(provider,analytics_enabled=True,employee_day_enabled=True)
        scopes=self.scopes(reader,('2026-10-12','2026-10-13'))
        scopes.append(reader.scope('2026-10-12','2026-10-13','ZHENYAN',['1']))
        rows=reader.projected_summaries(scopes,'dispatch_goal')
        self.assertEqual([row['rows'][0]['first_dispatch_customers'] for row in rows],[0,0,2,1,2])
        self.assertEqual(sum('granularity' in body for body in queries(provider)),1)

    def test_member_extras_use_one_group_and_no_unused_funnel_metrics(self):
        provider=GroupedProvider();reader=SearchQueries(provider,analytics_enabled=True)
        result=reader.projected_summaries(self.scopes(reader),'member_progress')
        self.assertEqual([r['rows'][0]['first_dispatch_customers'] for r in result],[2,1])
        self.assertEqual(len(queries(provider)),1)  # base + first/denominator in ONE group
        extra=next(q for q in queries(provider) if 'first_dispatched_customers' in q['metrics'])
        self.assertIn('total_customers',extra['metrics'])
        self.assertIn('valid_customers',extra['metrics'])
        self.assertNotIn('filed_wechat_passed_customers',extra['metrics'])
        self.assertNotIn('current_channel_arrival_customers',extra['metrics'])
        self.assertEqual(extra['dimensions'],['employee'])

    def test_overlapping_employee_channels_do_not_inflate_independent_team_total(self):
        provider=GroupedProvider();provider.datasets['employees'][2]['managed_channels']=[{'channel_id':10}]
        reader=SearchQueries(provider,analytics_enabled=True)
        scopes=self.scopes(reader)+[reader.scope('2026-10-13','2026-10-13','ZHENYAN',['1','3'])]
        rows=reader.projected_summaries(scopes,'dispatch_goal')
        self.assertEqual([r['rows'][0]['first_dispatch_customers'] for r in rows],[2,2,2])
        self.assertEqual(len(queries(provider)),2)
        self.assertTrue(any(not q.get('dimensions') and q['filters']['employee_ids']==['1','3'] for q in queries(provider)))

    def test_different_brands_and_dates_are_not_mixed(self):
        provider=GroupedProvider();reader=SearchQueries(provider,analytics_enabled=True)
        scopes=self.scopes(reader)+[reader.scope('2026-10-13','2026-10-13','YEMEI',['2']),reader.scope('2026-10-12','2026-10-12','ZHENYAN',['1'])]
        rows=reader.projected_summaries(scopes,'dispatch_goal')
        self.assertEqual([r['rows'][0]['first_dispatch_customers'] for r in rows],[2,1,0,0])
        grouped=next(q for q in queries(provider) if q.get('dimensions'))
        self.assertEqual(grouped['filters']['employee_ids'],['1','3'])
        self.assertEqual(grouped['filters']['channel_ids'],['10','11'])

    def test_unknown_first_is_not_zero_and_does_not_blank_siblings(self):
        provider=GroupedProvider();reader=SearchQueries(provider,analytics_enabled=True)
        def alter(response,body):
            if body.get('dimensions')==['employee']:
                response['rows'][0]['metrics']['first_dispatched_customers']={'status':'unavailable','value':None,'reason':'source_not_ready'}
            return response
        provider.transform=alter
        rows=reader.projected_summaries(self.scopes(reader),'dispatch_goal')
        self.assertEqual(rows[0]['rows'][0]['first_dispatch_customers'],2)
        self.assertIn('error',rows[1]);self.assertEqual(len(queries(provider)),1)

    def test_bounded_summary_keeps_available_metrics_when_first_is_unknown(self):
        provider=GroupedProvider();reader=SearchQueries(provider,analytics_enabled=True)
        def alter(response,body):
            if body.get('dimensions')==['employee']:
                response['rows'][1]['metrics']['first_dispatched_customers']={'status':'unavailable','value':None,'reason':'source_not_ready'}
            return response
        provider.transform=alter
        with patch('dispatch_rate.rate_facts',side_effect=AssertionError('no retry scan')):
            rows=reader.summaries(self.scopes(reader))
        first=rows[0]['rows'][0]
        self.assertIsNone(first['first_dispatch_customers'])
        self.assertEqual(first['total_customers'],2)
        self.assertEqual(first['wechat_passed_customers'],1)
        self.assertEqual(first['arrival_customers'],1)
        self.assertEqual(rows[1]['rows'][0]['first_dispatch_customers'],1)
        self.assertEqual(len(queries(provider)),2)

    def test_full_summary_respects_joint_metric_limit_without_runtime_retry(self):
        class LimitedProvider(GroupedProvider):
            def response(self,body):
                if len(body['metrics'])>10:
                    raise AssertionError('unsupported joint metric count')
                return super().response(body)
        provider=LimitedProvider();reader=SearchQueries(provider,analytics_enabled=True)
        with patch('dispatch_rate.rate_facts',side_effect=AssertionError('no detail fallback')):
            rows=reader.summaries(self.scopes(reader))
        self.assertTrue(all('rows' in row for row in rows))
        self.assertEqual([row['rows'][0]['first_dispatch_customers'] for row in rows],[2,1])
        bodies=queries(provider)
        self.assertEqual(len(bodies),2)
        self.assertEqual(sorted(len(body['metrics']) for body in bodies),[4,10])

    def test_addon_denominator_does_not_replace_core_customer_count(self):
        provider=GroupedProvider();reader=SearchQueries(provider,analytics_enabled=True)
        def alter(response,body):
            if set(body.get('metrics',[]))=={'first_dispatched_customers','filed_wechat_passed_customers','current_channel_arrival_customers','total_customers'}:
                response['rows'][0]['metrics']['total_customers']=metric(102)
            return response
        provider.transform=alter
        row=reader.summary('2026-10-13','2026-10-13','ZHENYAN',['1'])
        self.assertEqual(row['total_customers'],2)
        self.assertEqual(row['dispatch_rate_total_customers'],102)
        self.assertEqual(row['first_dispatch_customers'],2)

    def test_malformed_or_wrong_scope_rows_fail_without_individual_retry(self):
        for kind in ('duplicate','missing','scope','window'):
            with self.subTest(kind=kind):
                provider=GroupedProvider();reader=SearchQueries(provider,analytics_enabled=True)
                def alter(response,body):
                    if body.get('dimensions')==['employee']:
                        if kind=='duplicate':response['rows'][0]['dimensions']=response['rows'][1]['dimensions']
                        if kind=='missing':response['rows'].pop()
                        if kind=='scope':response['meta']['employee_scope']['requested_employees']='100'
                        if kind=='window':response['meta']['effective_period']={**response['meta']['effective_period'],'start':'2020-01-01T00:00:00+08:00'}
                    return response
                provider.transform=alter
                rows=reader.projected_summaries(self.scopes(reader),'dispatch_goal')
                self.assertTrue(all('error' in row for row in rows));self.assertEqual(len(queries(provider)),1)

    def test_missing_capability_does_not_scan_business_data_or_keep_stale_group_flag(self):
        provider=GroupedProvider();reader=SearchQueries(provider,analytics_enabled=True)
        reader.projected_summaries(self.scopes(reader),'dispatch_goal')
        provider.calls.clear();provider.catalog_status=403;reader.analytics._capabilities_until=0
        rows=reader.projected_summaries(self.scopes(reader),'dispatch_goal')
        self.assertTrue(all('error' in row for row in rows));self.assertEqual(queries(provider),[])
        self.assertEqual(reader.analytics.employee_group_metrics,set())

    def test_declared_first_only_grouping_does_not_require_all_base_metrics(self):
        provider=GroupedProvider();provider.catalog_metrics={'first_dispatched_customers'}
        reader=SearchQueries(provider,analytics_enabled=True)
        rows=reader.projected_summaries(self.scopes(reader),'dispatch_goal')
        self.assertEqual([r['rows'][0]['first_dispatch_customers'] for r in rows],[2,1]);self.assertEqual(len(queries(provider)),1)

    def test_runtime_failure_never_fans_out_to_individuals(self):
        provider=GroupedProvider();provider.query_status=503;reader=SearchQueries(provider,analytics_enabled=True)
        rows=reader.projected_summaries(self.scopes(reader),'dispatch_goal')
        self.assertTrue(all('error' in row for row in rows));self.assertEqual(len(queries(provider)),1)

    def test_rejected_first_dispatch_groups_recover_with_bounded_personal_queries(self):
        provider = GroupedProvider()
        requests = []
        upstream = provider.request

        def request(method, path, payload):
            if path.endswith('/query/batch'):
                batch = payload['queries']
                requests.append(batch)
                if batch[0]['query'].get('dimensions') == ['employee']:
                    return {'results': [
                        {'key': item['key'], 'status': 'error', 'error': {'code': 'source_unavailable'}}
                        for item in batch
                    ]}
                if len(batch) > 8:
                    raise OpenPlatformError(503, 'OPEN_PLATFORM_DATA_UNAVAILABLE')
            return upstream(method, path, payload)

        provider.request = request
        reader = SearchQueries(provider, analytics_enabled=True)
        people = ('1', '3', '4', '5', '6', '7', '8', '9')
        scopes = self.scopes(reader, days=('2026-10-12', '2026-10-13'), people=people)
        rows = reader.projected_summaries(scopes, 'dispatch_goal')

        self.assertEqual([row['rows'][0]['first_dispatch_customers'] for row in rows], [0] * 8 + [2] + [1] * 7)
        self.assertEqual([len(batch) for batch in requests], [2, 8, 8])
        self.assertEqual(requests[1][0]['query']['period']['start'][:10], '2026-10-13')
        self.assertTrue(all(len(item['query']['filters']['employee_ids']) == 1 for batch in requests[1:] for item in batch))

    def test_member_progress_rate_reads_only_atomic_dispatch_and_filing_counts(self):
        provider=GroupedProvider();reader=SearchQueries(provider,analytics_enabled=True)
        rows=reader.projected_summaries(self.scopes(reader),'member_progress_rate')
        self.assertTrue(all('rows' in row for row in rows))
        values=rows[0]['rows'][0]
        self.assertEqual(values['first_dispatch_customers'],2)
        self.assertIsInstance(values['dispatch_rate_total_customers'],int)
        self.assertNotIn('deal_amount',values)
        self.assertEqual(len(queries(provider)),1)
        self.assertEqual(set(queries(provider)[0]['metrics']),{'first_dispatched_customers','total_customers'})

    def test_member_progress_rate_route_accepts_only_the_two_dispatch_measures(self):
        provider=GroupedProvider();reader=SearchQueries(provider,analytics_enabled=True)
        body=app.BatchQuery(queries=[app.Query(version='1.0',dimensions=[],measures=['first_dispatch_customers','dispatch_rate_total_customers'],
            filters=[app.Filter(field='date',op='eq',value='2026-10-13'),app.Filter(field='crm_employee_ids',op='eq',value='1')],limit=1)])
        with patch.object(app,'authorize'),patch.object(app,'direct_queries_enabled',return_value=True),patch.object(app,'direct_queries',return_value=reader):
            result=app.facts_batch('member_progress_rate',body)
        self.assertEqual(result['results'][0]['rows'][0]['first_dispatch_customers'],2)

    def test_route_accepts_only_first_dispatch_measure_for_daily_profile(self):
        provider=GroupedProvider();reader=SearchQueries(provider,analytics_enabled=True)
        body=app.BatchQuery(queries=[app.Query(version='1.0',dimensions=[],measures=['first_dispatch_customers'],filters=[app.Filter(field='date',op='eq',value='2026-10-13'),app.Filter(field='crm_employee_ids',op='eq',value='1')],limit=1)])
        with patch.object(app,'authorize'),patch.object(app,'direct_queries_enabled',return_value=True),patch.object(app,'direct_queries',return_value=reader):
            result=app.facts_batch('dispatch_goal',body)
        self.assertEqual(result['results'][0]['rows'][0]['first_dispatch_customers'],2)


if __name__=='__main__':unittest.main()
