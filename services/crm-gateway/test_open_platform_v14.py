"""Offline v14 contract tests. No real credentials, network or CRM storage."""
import json
import unittest
from open_platform import OpenPlatformClient, OpenPlatformError, OpenPlatformSettings, search_payload


class V14ProtocolTest(unittest.TestCase):
    def test_business_fields_are_top_level_and_large_ids_are_exact_strings(self):
        identity = '9007199254740993123'
        payload = search_payload([
            {'field':'customer_id','op':'in','values':[identity,42]},
            {'field':'create_time','op':'between','value':'2020-01-01 00:00:00','high_value':'2026-10-15 23:59:59'},
            {'field':'del_flag','op':'in','values':[0,1]},
        ],after='9007199254740993000')
        self.assertEqual(payload,{'limit':200,'after':'9007199254740993000','customer_id':[identity,'42'],'create_time':['2020-01-01 00:00:00','2026-10-15 23:59:59'],'del_flag':[0,1]})
        self.assertTrue(all(key not in payload for key in ('filters','properties','op','value','values','high_value')))

    def test_exact_time_and_pure_date_are_not_expanded_to_a_day(self):
        self.assertEqual(search_payload([{'field':'create_time','op':'eq','value':'2026-10-15 09:00:00'}])['create_time'],'2026-10-15 09:00:00')
        self.assertEqual(search_payload([{'field':'deal_date','op':'between','value':'2026-09-01','high_value':'2026-10-15'}])['deal_date'],['2026-09-01','2026-10-15'])

    def test_invalid_conditions_fail_locally_instead_of_widening_scope(self):
        cases = [
            [{'field':'channel_id','op':'in','values':[]}],
            [{'field':'channel_id','op':'in','values':['1']*501}],
            [{'field':'channel_id','op':'eq','value':[]}],
            [{'field':'channel_id','op':'between','value':'1','high_value':'5'}],
            [{'field':'create_time','op':'in','values':['2026-10-14 00:00:00','2026-10-15 00:00:00']}],
            [{'field':'channel_id','op':'in','values':[1.5]}],
            [{'field':'channel_id','op':'eq','value':True}],
            [{'field':'channel_id','op':'eq','value':'private-id'}],
            [{'field':'create_time','op':'lte','value':'2026-10-15 23:59:59'}],
            [{'field':'create_time','op':'between','value':'2026-10-16 00:00:00','high_value':'2026-10-15 00:00:00'}],
            [{'field':'create_time','op':'eq','value':'2026-02-30 00:00:00'}],
            [{'field':'create_time','op':'eq','value':'2026-10-15T00:00:00Z'}],
            [{'field':'properties','op':'in','values':['customer_name']}],
            [{'field':'channel_id','op':'in','values':['1']},{'field':'channel_id','op':'in','values':['2']}],
            ['not-a-condition'],
        ]
        for conditions in cases:
            with self.subTest(conditions=conditions),self.assertRaises(OpenPlatformError) as error:
                search_payload(conditions)
            self.assertEqual(error.exception.detail,'OPEN_PLATFORM_QUERY_INVALID_SCOPE')

    def test_paging_parameters_and_collection_limits_are_validated(self):
        self.assertEqual(len(search_payload([{'field':'channel_id','op':'in','values':['1']*500}])['channel_id']),500)
        for kwargs in ({'after':1},{'after':'-1'},{'limit':0},{'limit':201},{'limit':True}):
            with self.subTest(kwargs=kwargs),self.assertRaises(OpenPlatformError):search_payload(**kwargs)

    def test_shared_client_never_sends_properties_and_projects_pii_locally(self):
        sent=[]
        def transport(request,timeout):
            body=json.loads(request.data)
            self.assertNotIn('filters',body);self.assertNotIn('properties',body)
            sent.append(body)
            return 200,b'{"results":[{"customer_id":"9007199254740993123","customer_name":"private-name","phone_number":["private-phone"]}],"paging":{}}','application/json'
        settings=OpenPlatformSettings('https://example.test','fake-key','fake-secret','offline-test','2024-01-01',0,0,0)
        client=OpenPlatformClient(settings,transport)
        rows,after=client.search_page('customers',filters=[{'field':'customer_id','op':'in','values':['9007199254740993123']}],properties=['customer_id'])
        self.assertEqual(rows,[{'customer_id':'9007199254740993123'}]);self.assertIsNone(after)
        self.assertEqual(sent[0]['customer_id'],['9007199254740993123'])

    def test_retired_project_endpoints_are_not_called_even_by_shared_client(self):
        def forbidden(*args):self.fail('retired endpoint must never be sent')
        settings=OpenPlatformSettings('https://example.test','fake-key','fake-secret','offline-test','2024-01-01',0,0,0)
        client=OpenPlatformClient(settings,forbidden)
        for kind in ('dispatch-items','deal-items'):
            with self.assertRaises(OpenPlatformError) as error:client.search_page(kind)
            self.assertEqual(error.exception.detail,'OPEN_PLATFORM_QUERY_RETIRED_ENDPOINT')
