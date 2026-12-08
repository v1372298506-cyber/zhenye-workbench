from concurrent.futures import ThreadPoolExecutor
import threading
import unittest
from contextlib import ExitStack
from unittest.mock import patch

from metric_aggregation import Metrics
from open_platform import OpenPlatformError
from query_lifecycle import SharedSignal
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

    def test_late_joiner_reuses_the_whole_live_directory_and_its_timestamp(self):
        second_page = threading.Event()
        follower_joined = threading.Event()
        finished = threading.Event()
        class PagedProvider(NativeProvider):
            def request(self, method, path, payload):
                response = super().request(method, path, payload)
                if path.endswith('/channels/search') and 'channel_id' not in payload:
                    if str(payload.get('after', '0')) == '0':
                        return {**response, 'results': response['results'][:1], 'paging': {'next': {'after': '10'}}}
                    second_page.set()
                    if not finished.wait(timeout=2):
                        raise RuntimeError('directory read was not released')
                    return {**response, 'results': response['results'][1:], 'server_time': '2026-10-14 11:01:00'}
                return response

        provider = PagedProvider()
        provider.datasets['channels'][0]['enable_flag'] = 0
        provider.datasets['channels'].append({'channel_id': 40, 'channel_name': '帧颜已删除', 'channel_type_id': 1, 'del_flag': 1})
        reader = SearchQueries(provider)
        owner = SearchSource(reader, [reader.scope('2026-10-13', '2026-10-13', 'ZHENYAN', [])])
        follower = SearchSource(reader, [reader.scope('2026-10-01', '2026-10-13', 'YEMEI', [])])
        scoped = SearchSource(reader, [reader.scope('2026-10-13', '2026-10-13', 'ALL', ['1'])])
        add = SharedSignal.add

        def mark_joined(signal, parent):
            add(signal, parent)
            follower_joined.set()

        with patch.object(SharedSignal, 'add', mark_joined), ThreadPoolExecutor(max_workers=2) as pool:
            first = pool.submit(owner.records, 'channels')
            try:
                self.assertTrue(second_page.wait(timeout=2))
                next_read = pool.submit(follower.records, 'channels')
                self.assertTrue(follower_joined.wait(timeout=2))
                self.assertEqual({row['channel_id'] for row in scoped.records('channels')}, {'10'})
            finally:
                finished.set()
            self.assertEqual(first.result(timeout=2), next_read.result(timeout=2))
        self.assertEqual(follower.data_as_of, '2026-10-14 11:00:00')
        self.assertEqual(Metrics(owner).channel_scope('ALL', [])[0], {'10', '11', '20'})
        requests = [body for _, path, body in provider.calls if path.endswith('/channels/search')]
        self.assertEqual(len(requests), 3)
        self.assertEqual([body['del_flag'] for body in requests], [[0], [0], [0]])

        provider.datasets['channels'][0].update(channel_name='普通渠道', channel_type_id=3)
        fresh = SearchSource(reader, owner.scopes)
        self.assertEqual(Metrics(fresh).channel_scope('ZHENYAN', [])[0], {'11'})

    def test_follower_can_finish_after_the_owners_page_budget_expires(self):
        running = threading.Event()
        follower_joined = threading.Event()
        finish = threading.Event()
        reader = SearchQueries(NativeProvider())
        result = ([{'channel_id': '10'}], '2026-10-14 11:00:00')
        add = SharedSignal.add

        def fail_owner():
            running.set()
            if not finish.wait(timeout=2):
                raise RuntimeError('directory read was not released')
            raise OpenPlatformError(503, 'OPEN_PLATFORM_SEARCH_QUERY_BUDGET')

        def mark_joined(signal, parent):
            add(signal, parent)
            follower_joined.set()

        owner = SearchSource(reader, self.scopes(reader))
        with patch.object(SharedSignal, 'add', mark_joined), ThreadPoolExecutor(max_workers=2) as pool:
            first = pool.submit(reader.read_channel_directory, ['10'], fail_owner, owner.deadline)
            try:
                self.assertTrue(running.wait(timeout=2))
                follower = pool.submit(reader.read_channel_directory, ['10'], lambda: result, owner.deadline)
                self.assertTrue(follower_joined.wait(timeout=2))
            finally:
                finish.set()
            with self.assertRaises(OpenPlatformError) as failed:
                first.result(timeout=2)
            self.assertEqual(failed.exception.detail, 'OPEN_PLATFORM_SEARCH_QUERY_BUDGET')
            self.assertEqual(follower.result(timeout=2), result)
