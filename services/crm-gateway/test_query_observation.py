import json
import threading
import unittest
from contextvars import copy_context
from concurrent.futures import ThreadPoolExecutor
from open_platform import OpenPlatformClient, OpenPlatformError, OpenPlatformSettings
from query_observation import observe_source, record_source, record_source_wait, source_timings, record_stage, stage_timings

class QueryObservationTest(unittest.TestCase):
    def test_fixed_stage_names_retain_only_request_local_numeric_totals(self):
        with observe_source():
            record_stage('statisticsSlotWaitMs',4);record_stage('statisticsSlotWaitMs',7)
            record_stage('private-id-or-token',9)
            self.assertEqual(stage_timings(),{'statisticsSlotWaitMs':{'calls':2,'totalMs':11,'maxMs':7}})
            with observe_source():self.assertEqual(stage_timings(),{})
            self.assertEqual(stage_timings()['statisticsSlotWaitMs']['calls'],2)
        self.assertEqual(stage_timings(),{})
    def test_copied_request_context_accumulates_child_timings_safely(self):
        def read():
            for _ in range(1000):
                record_source('/api/open/crm/v1/customers/search', 1, 2, 200)
        with observe_source():
            with ThreadPoolExecutor(max_workers=2) as pool:
                futures = [pool.submit(copy_context().run, read) for _ in range(2)]
                for future in futures: future.result()
            self.assertEqual(source_timings()['customers/search']['calls'], 2000)
            self.assertEqual(source_timings()['customers/search']['transportMs'], 4000)
        self.assertEqual(source_timings(), {})
    def test_records_numeric_stage_totals_without_payload_or_credentials(self):
        settings=OpenPlatformSettings('https://example.test','fake-app-key','fake-secret','test','2024-01-01',request_interval_seconds=0,retry_max_attempts=0)
        client=OpenPlatformClient(settings,lambda request,timeout:(200,b'{"results":[],"customer_name":"do-not-log"}','application/json'))
        with observe_source():
            client.request('POST','/api/open/crm/v1/customers/search',{'customer_id':['private-id']})
            row=source_timings()['customers/search']
            self.assertEqual(row['calls'],1);self.assertEqual(row['statuses'],{'200':1})
            self.assertGreaterEqual(row['transportMs'],0);self.assertGreaterEqual(row['throttleMs'],0)
            text=json.dumps(source_timings())
            for forbidden in ('fake-secret','fake-app-key','private-id','do-not-log'):
                self.assertNotIn(forbidden,text)
        self.assertEqual(source_timings(),{})

    def test_timeout_and_throttle_failure_are_observed_without_error_text(self):
        settings=OpenPlatformSettings('https://example.test','fake','fake','test','2024-01-01',request_interval_seconds=0,retry_max_attempts=0)
        def timeout(request,seconds):raise TimeoutError('private-error-body')
        client=OpenPlatformClient(settings,timeout)
        with observe_source():
            with self.assertRaises(OpenPlatformError):client.request('POST','/api/open/crm/v1/deals/search',{})
            self.assertEqual(source_timings()['deals/search']['statuses'],{'TRANSPORT_ERROR':1})
            self.assertNotIn('private-error-body',json.dumps(source_timings()))

    def test_nested_and_threaded_observations_are_isolated(self):
        with observe_source():
            record_source('/api/open/crm/v1/customers/search',1,2,200)
            with observe_source():
                record_source('/api/open/crm/v1/deals/search',2,3,503)
                self.assertNotIn('customers/search',source_timings())
            self.assertNotIn('deals/search',source_timings())
            result=[]
            def read():
                with observe_source():
                    record_source('/api/open/crm/v1/employees/search',0,1,200)
                    result.append(source_timings())
            worker=threading.Thread(target=read);worker.start();worker.join(1)
            self.assertEqual(set(result[0]),{'employees/search'});self.assertNotIn('employees/search',source_timings())

    def test_unknown_paths_are_not_logged_and_shared_page_wait_is_separate(self):
        with observe_source():
            record_source('/private-token-in-path',0,1,503)
            record_source_wait('/api/open/crm/v1/channels/search',12.3)
            value=source_timings()
            self.assertIn('other',value);self.assertNotIn('private-token',json.dumps(value))
            self.assertEqual(value['channels/search']['coalesced'],1);self.assertEqual(value['channels/search']['calls'],0)
