"""Catalog-declared native employee grouping, offline independent fixtures."""
import copy
import unittest
from unittest.mock import patch

import app

from analytics_query import FACTS,FACT_PROFILES
from open_platform import OpenPlatformError
from search_query import SearchQueries
from test_analytics_query import AnalyticsProvider


class NativeProvider(AnalyticsProvider):
    def __init__(self):
        super().__init__()
        self.datasets['employees'].append({'crm_employee_id':3,'managed_channels':[{'channel_id':11}],'create_time':'2024-01-01','del_flag':0})
        self.datasets['channels'].append({'channel_id':11,'channel_name':'帧颜二','channel_type_id':1,'del_flag':0})
        self.datasets['customers'].append({'customer_id':108,'channel_id':11,'create_time':'2026-10-13 08:00:00','update_time':'2026-10-13 08:00:00','customer_type':None,'del_flag':0})

    def request(self, method, path, payload):
        result = super().request(method, path, payload)
        if path.endswith('/catalog'):
            for row in result['metrics']: row['supported_filters']=['employee_ids','channel_ids','include_disabled']
            result['dimensions']=[{'id':'employee','supported_groups':['channel_current']}]
        return result

    def response(self, body):
        if body.get('dimensions') != ['employee']:
            return super().response(body)
        filters = body['filters']
        selected = set(filters['channel_ids'])
        outer = {**body,'dimensions':[], 'filters':{k:v for k,v in filters.items() if k!='employee_ids'}}
        result = super().response(outer)
        rows=[]
        for identity in reversed(filters['employee_ids']):
            employee=next(row for row in self.datasets['employees'] if str(row['crm_employee_id'])==identity)
            channels={str(row['channel_id']) for row in employee['managed_channels']} & selected
            personal={**outer,'filters':{'channel_ids':list(channels),'include_disabled':True}}
            row=super().response(personal)['rows'][0]
            row['dimensions']={'employee':{'employee_id':identity,'employee_name':'fixture'}}
            row.pop('bucket',None)
            rows.append(row)
        result.update(rows=rows,paging={'row_count':len(rows),'next_page_token':None})
        return result


class NativeEmployeeTest(unittest.TestCase):
    def reader(self, provider=None):
        return SearchQueries(provider or NativeProvider(),analytics_enabled=True)

    def scopes(self, reader, days=('2026-10-13',)):
        return [reader.scope(day,day,'ZHENYAN',[identity]) for day in days for identity in ('1','3')]

    def test_same_window_people_use_one_query_and_reordered_rows_match_individual_oracle(self):
        provider=NativeProvider();reader=self.reader(provider)
        scopes=self.scopes(reader)
        oracle=SearchQueries(copy.deepcopy(provider),analytics_enabled=False).summaries(scopes)
        result=reader.summaries(scopes)
        self.assertEqual([r['rows'][0]['total_customers'] for r in result],[2,1])
        for actual,expected in zip(result,oracle):
            for key in FACTS.values(): self.assertEqual(actual['rows'][0][key],expected['rows'][0][key])
        requests=[b for _,p,b in provider.calls if p.endswith('/query')]
        self.assertEqual(len(requests),1)
        self.assertEqual(requests[0]['dimensions'],['employee'])
        self.assertEqual(requests[0]['filters']['employee_ids'],['1','3'])
        self.assertEqual(requests[0]['filters']['channel_ids'],['10','11'])

    def test_daily_matrix_groups_dates_but_never_truncates_or_sums_them(self):
        provider=NativeProvider();reader=self.reader(provider)
        days=('2026-10-10','2026-10-11','2026-10-12','2026-10-13')
        result=reader.lead_summaries(self.scopes(reader,days))
        self.assertEqual([r['rows'][0]['valid_customers'] for r in result],[0,0,0,0,0,0,1,1])
        bodies=[b for _,p,b in provider.calls if p.endswith('/query/batch')]
        self.assertEqual(len(bodies),1);self.assertEqual(len(bodies[0]['queries']),4)
        self.assertTrue(all(q['query']['metrics']==['valid_customers'] and 'granularity' not in q['query'] for q in bodies[0]['queries']))

    def test_teams_and_shared_channel_aliases_are_not_replaced_by_sum_of_rows(self):
        provider=NativeProvider();provider.datasets['employees'][2]['managed_channels']=[{'channel_id':10}]
        reader=self.reader(provider)
        scopes=self.scopes(reader)+[reader.scope('2026-10-13','2026-10-13','ZHENYAN',['1','3'])]
        result=reader.summaries(scopes)
        self.assertEqual([r['rows'][0]['dispatch_customers'] for r in result],[2,2,2])
        requests=[b for _,p,b in provider.calls if p.endswith('/query')]
        self.assertTrue(all(not b.get('dimensions') for b in requests))

    def test_native_failure_does_not_rescan_explicit_channels_or_business_records(self):
        provider=NativeProvider()
        def alter(response,body):
            if body.get('dimensions')==['employee']: response['rows'][0]['metrics']['valid_customers'].update(status='unavailable',value=None,reason='source_conflict')
            return response
        provider.transform=alter;reader=self.reader(provider)
        result=reader.summaries(self.scopes(reader))
        self.assertIn('rows',result[0]);self.assertIn('error',result[1])
        self.assertEqual(sum(p.endswith('/query') for _,p,_ in provider.calls),1)
        self.assertFalse(any('/deals/search' in p for _,p,_ in provider.calls))
        rate_reads=[body for _,path,body in provider.calls if path.endswith('/customers/search')]
        self.assertEqual(len(rate_reads),1)
        self.assertEqual(rate_reads[0]['create_time'],['2026-10-13 00:00:00','2026-10-13 23:59:59'])

    def test_unexpected_duplicate_missing_or_wrong_employee_is_never_zero(self):
        for mode in ('duplicate','missing','foreign','null_bucket'):
            provider=NativeProvider()
            def alter(response,body):
                if body.get('dimensions')==['employee']:
                    if mode=='duplicate': response['rows'][1]=copy.deepcopy(response['rows'][0])
                    if mode=='missing': response['rows'].pop();response['paging']['row_count']=len(response['rows'])
                    if mode=='foreign': response['rows'][0]['dimensions']['employee']['employee_id']='2'
                    if mode=='null_bucket': response['rows'][0]['bucket']=None
                return response
            provider.transform=alter;reader=self.reader(provider)
            with self.subTest(mode=mode): self.assertTrue(all('error' in row for row in reader.summaries(self.scopes(reader))))

    def test_catalog_without_declaration_keeps_legacy_single_summary_contract(self):
        provider=AnalyticsProvider();reader=self.reader(provider)
        reader.summaries([reader.scope('2026-10-13','2026-10-13','ALL',[identity]) for identity in ('1','2')])
        self.assertFalse(reader.analytics.employee_groups)
        body=next(b for _,p,b in provider.calls if p.endswith('/query/batch'))
        self.assertTrue(all('dimensions' not in q['query'] for q in body['queries']))

    def test_independent_history_start_dates_are_not_forced_into_one_common_window(self):
        provider=NativeProvider();reader=self.reader(provider)
        scopes=[reader.scope('2024-01-01','2026-10-13','ZHENYAN',['1']),reader.scope('2025-06-01','2026-10-13','ZHENYAN',['3'])]
        result=reader.summaries(scopes,historical=True)
        self.assertTrue(all('rows' in row for row in result))
        body=next(b for _,p,b in provider.calls if p.endswith('/query/batch'))
        self.assertEqual({q['query']['period']['start'][:10] for q in body['queries']},{'2024-01-01','2025-06-01'})
        self.assertTrue(all('dimensions' not in q['query'] for q in body['queries']))

    def test_member_rows_and_independent_team_union_share_one_mixed_batch(self):
        provider=NativeProvider();reader=self.reader(provider)
        scopes=self.scopes(reader)+[reader.scope('2026-10-13','2026-10-13','ZHENYAN',['1','3'])]
        result=reader.summaries(scopes)
        self.assertEqual([row['rows'][0]['total_customers'] for row in result],[2,1,3])
        bodies=[body for _,path,body in provider.calls if path.endswith('/query/batch')]
        self.assertEqual(len(bodies),1)
        self.assertEqual([query['query'].get('dimensions',[]) for query in bodies[0]['queries']],[['employee'],[]])
        self.assertFalse(any(path.endswith('/query') for _,path,_ in provider.calls))

    def test_large_employee_set_splits_at_fifty_without_dropping_any_member(self):
        provider=NativeProvider()
        for identity in range(4,55):
            provider.datasets['employees'].append({'crm_employee_id':identity,'managed_channels':[{'channel_id':identity+100}],'create_time':'2024-01-01','del_flag':0})
            provider.datasets['channels'].append({'channel_id':identity+100,'channel_name':'帧颜测试','channel_type_id':1,'del_flag':0})
        reader=self.reader(provider);people=['1','3']+[str(value) for value in range(4,55)]
        result=reader.lead_summaries([reader.scope('2026-10-13','2026-10-13','ZHENYAN',[person]) for person in people])
        self.assertEqual(len(result),53);self.assertTrue(all('rows' in item for item in result))
        bodies=[body for _,path,body in provider.calls if path.endswith('/query/batch')]
        self.assertEqual(len(bodies),1)
        sizes=[len(item['query']['filters']['employee_ids']) for item in bodies[0]['queries']]
        self.assertEqual(sizes,[50,3]);self.assertEqual(sum(sizes),53)

    def test_projected_profiles_omit_unqueried_fields_and_retain_exact_values(self):
        for profile,expected in [('member_progress',{'total_customers','valid_customers','dispatch_customers','deal_amount','deal_orders','dispatch_deal_customers'}),('historical_value',{'dispatch_customers','deal_amount'})]:
            provider=NativeProvider();reader=self.reader(provider);scopes=self.scopes(reader)
            actual=reader.projected_summaries(scopes,profile)
            oracle=SearchQueries(copy.deepcopy(provider),analytics_enabled=False).summaries(scopes,historical=profile=='historical_value')
            for actual_item,expected_item in zip(actual,oracle):
                row=actual_item['rows'][0]
                self.assertEqual(set(row)-{'metric_source','analytics_contract','filed_first_dispatch_customers','dispatch_rate_basis','dispatch_rate_warning'},expected)
                self.assertEqual({key:row[key] for key in expected},{key:expected_item['rows'][0][key] for key in expected})
            self.assertEqual(sum(path.endswith('/query') for _,path,_ in provider.calls),1)

    def test_projected_internal_route_checks_credentials_and_strict_shape_before_read(self):
        filters=[{'field':'date','op':'eq','value':'2026-10-13'},{'field':'brand','op':'eq','value':'ZHENYAN'},{'field':'crm_employee_ids','op':'eq','value':'1'}]
        body=app.BatchQuery(queries=[app.Query(version='1.0',dimensions=[],limit=1,measures=['dispatch_customers','deal_amount'],filters=filters)])
        reader=self.reader()
        with patch.dict('os.environ',{'CRM_GATEWAY_TOKEN':'fixture-token'}),patch.object(app,'direct_queries_enabled',return_value=True),patch.object(app,'direct_queries',return_value=reader):
            with self.assertRaises(app.HTTPException): app.historical_value_batch(body,None)
            result=app.historical_value_batch(body,'Bearer fixture-token')
            self.assertEqual(result['results'][0]['rows'][0]['deal_amount'],.3)
            body.queries[0].measures.append('deal_customers')
            with self.assertRaises(app.HTTPException): app.historical_value_batch(body,'Bearer fixture-token')

    def test_necessary_profiles_match_the_full_oracle_without_fetching_other_facts(self):
        for profile in ('customer_count','management','performance','ranking','trend'):
            with self.subTest(profile=profile):
                provider=NativeProvider();reader=self.reader(provider);scopes=self.scopes(reader)
                oracle=SearchQueries(copy.deepcopy(provider),analytics_enabled=False).summaries(scopes)
                result=reader.projected_summaries(scopes,profile)
                fields={FACTS[field] for field in FACT_PROFILES[profile]}
                for actual,expected in zip(result,oracle):
                    self.assertEqual({key:value for key,value in actual['rows'][0].items() if key in fields},{key:expected['rows'][0][key] for key in fields})
                    self.assertEqual(set(actual['rows'][0])-{'metric_source','analytics_contract','filed_first_dispatch_customers','dispatch_rate_basis','dispatch_rate_warning'},fields)
                requests=[body for _,path,body in provider.calls if path.endswith('/query')]
                self.assertEqual(len(requests),1);self.assertEqual(set(requests[0]['metrics']),set(FACT_PROFILES[profile]))

    def test_customer_count_does_not_require_a_deal_capability_but_missing_count_remains_unknown(self):
        provider=NativeProvider();provider.catalog_metrics={'total_customers'};reader=self.reader(provider)
        result=reader.projected_summaries(self.scopes(reader),'customer_count')
        self.assertEqual([item['rows'][0]['total_customers'] for item in result],[2,1])
        provider=NativeProvider()
        def omit(response,body):
            if body.get('dimensions')==['employee']:response['rows'][0]['metrics'].pop('total_customers',None)
            return response
        provider.transform=omit;reader=self.reader(provider)
        result=reader.projected_summaries(self.scopes(reader),'customer_count')
        self.assertIn('error',result[1]);self.assertNotIn('rows',result[1])
        self.assertFalse(any('/customers/search' in path or '/deals/search' in path for _,path,_ in provider.calls))

    def test_new_profile_routes_reject_unknown_names_and_extra_facts(self):
        filters=[{'field':'date','op':'eq','value':'2026-10-13'},{'field':'brand','op':'eq','value':'ZHENYAN'},{'field':'crm_employee_ids','op':'eq','value':'1'}]
        body=app.BatchQuery(queries=[app.Query(version='1.0',dimensions=[],limit=1,measures=['total_customers'],filters=filters)])
        with patch.dict('os.environ',{'CRM_GATEWAY_TOKEN':'fixture-token'}),patch.object(app,'direct_queries_enabled',return_value=True),patch.object(app,'direct_queries',return_value=self.reader()):
            with self.assertRaises(app.HTTPException):app.facts_batch('unknown',body,'Bearer fixture-token')
            with self.assertRaises(app.HTTPException):app.customer_count_batch(body,None)
            self.assertEqual(app.customer_count_batch(body,'Bearer fixture-token')['results'][0]['rows'][0]['total_customers'],2)
            body.queries[0].measures.append('deal_amount')
            with self.assertRaises(app.HTTPException):app.facts_batch('customer_count',body,'Bearer fixture-token')


if __name__=='__main__': unittest.main()
