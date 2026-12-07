import threading
import time
import unittest
from contextlib import ExitStack

from open_platform import OpenPlatformError
from query_scheduler import query_priority,query_request_id
from scope_pipeline import prefetch_scope_dictionaries
from search_query import SearchQueries
from search_source import SearchSource
from test_native_employee_query import NativeProvider


class ScopeProvider(NativeProvider):
    def __init__(self,overlap=False,fail_tree=False):
        super().__init__();self.barrier=threading.Barrier(2) if overlap else None
        self.fail_tree=fail_tree;self.lock=threading.Lock();self.active=0;self.peak=0;self.contexts=[]
    def request(self,method,path,payload):
        if not (path.endswith('/channels/search') or path.endswith('/channel-types/tree')):
            return super().request(method,path,payload)
        with self.lock:self.active+=1;self.peak=max(self.peak,self.active);self.contexts.append((query_priority.get(),query_request_id.get()))
        try:
            if self.barrier:self.barrier.wait(timeout=1)
            if self.fail_tree and path.endswith('/channel-types/tree'):raise OpenPlatformError(503,'OPEN_PLATFORM_DATA_UNAVAILABLE')
            return super().request(method,path,payload)
        finally:
            with self.lock:self.active-=1


class ScopePipelineTest(unittest.TestCase):
    def scopes(self,reader):return [reader.scope('2026-10-13','2026-10-13','ZHENYAN',[person]) for person in ('1','3')]
    def test_idle_lane_overlaps_independent_scope_reads_and_propagates_request_context(self):
        provider=ScopeProvider(overlap=True);reader=SearchQueries(provider,analytics_enabled=True)
        priority=query_priority.set('reference');request=query_request_id.set('fixture-request')
        try:actual=reader.lead_summaries(self.scopes(reader))
        finally:query_priority.reset(priority);query_request_id.reset(request)
        self.assertTrue(all('rows' in row for row in actual));self.assertEqual(provider.peak,2)
        self.assertEqual(provider.contexts,[('reference','fixture-request')]*2)
        self.assertEqual((reader.scheduler.active,reader.scheduler.references),(0,0))

    def test_saturated_scheduler_keeps_serial_path_and_does_not_create_new_capacity(self):
        provider=ScopeProvider();reader=SearchQueries(provider,analytics_enabled=True)
        with ExitStack() as stack:
            for _ in range(3):stack.enter_context(reader.scheduler.admit())
            result=reader.lead_summaries(self.scopes(reader))
            self.assertEqual(reader.scheduler.active,3)
        self.assertTrue(all('rows' in item for item in result));self.assertEqual(provider.peak,1)

    def test_failed_tree_does_not_publish_half_of_the_authorization_scope(self):
        provider=ScopeProvider(overlap=True,fail_tree=True);reader=SearchQueries(provider)
        source=SearchSource(reader,self.scopes(reader));source.records('employees')
        with self.assertRaises(OpenPlatformError):prefetch_scope_dictionaries(source)
        self.assertNotIn('dictionary:channels',source._dictionaries);self.assertNotIn('dictionary:channel_types',source._dictionaries)
        self.assertLessEqual(source.pages,source.page_limit);self.assertEqual(reader.scheduler.active,0)

    def test_two_lanes_share_one_page_budget(self):
        provider=ScopeProvider();reader=SearchQueries(provider)
        source=SearchSource(reader,self.scopes(reader),page_limit=2);source.records('employees')
        with self.assertRaises(OpenPlatformError):prefetch_scope_dictionaries(source)
        self.assertLessEqual(source.pages,2)
        self.assertNotIn('dictionary:channels',source._dictionaries)
