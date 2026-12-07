"""Generated fixtures only: no production credentials or stored CRM rows."""
import copy
import json
import threading
import time
import unittest
from pathlib import Path
from contextlib import ExitStack
from unittest.mock import patch

from monthly_pipeline import prefetch_summary
from open_platform import OpenPlatformClient, OpenPlatformError
from query_observation import record_source
from query_scheduler import QueryScheduler, query_priority, query_request_id
from search_query import SearchQueries
from search_source import SearchSource
from test_search_query import Provider


class PagedProvider(Provider):
    def __init__(self, overlap=False, page_size=1):
        super().__init__()
        self.page_size = page_size
        self.lock = threading.Lock()
        self.active = 0
        self.peak = 0
        self.active_objects = {}
        self.same_object_peak = {}
        self.overlap = threading.Barrier(2) if overlap else None
        self.overlapped = set()
        self.contexts = []
        self.fail_month = False

    def request(self, method, path, payload):
        kind = path.split('/')[-2]
        business = kind in {'customers', 'dispatches', 'deals'}
        with self.lock:
            self.active += 1
            self.peak = max(self.peak, self.active)
            self.active_objects[kind] = self.active_objects.get(kind, 0) + 1
            self.same_object_peak[kind] = max(self.same_object_peak.get(kind, 0), self.active_objects[kind])
            synchronize = self.overlap is not None and kind in {'customers', 'dispatches'} and kind not in self.overlapped
            if synchronize:
                self.overlapped.add(kind)
            self.contexts.append((query_priority.get(), query_request_id.get()))
        try:
            if synchronize:
                self.overlap.wait(timeout=2)
            if self.fail_month and kind == 'customers' and payload.get('create_time', [''])[0].startswith('2026-10-01'):
                raise OpenPlatformError(503, 'OPEN_PLATFORM_DATA_UNAVAILABLE')
            response = super().request(method, path, payload)
            if path.endswith('/search'):
                identity = {'channels': 'channel_id', 'employees': 'crm_employee_id',
                            'customers': 'customer_id', 'dispatches': 'dispatch_id', 'deals': 'deal_id'}.get(kind)
                if identity:
                    rows = sorted((row for row in response['results'] if int(row[identity]) > int(payload['after'])), key=lambda row: int(row[identity]))
                    response['results'] = rows[:self.page_size]
                    response['paging'] = {'next': {'after': response['results'][-1][identity]}} if len(rows) > self.page_size else {}
            record_source(path, 0, 1 if business else 0, 200)
            return response
        finally:
            with self.lock:
                self.active -= 1
                self.active_objects[kind] -= 1


class MonthlyPipelineTest(unittest.TestCase):
    def scope(self, reader, start='2026-10-01', end='2026-10-13', brand='ALL', ids=None):
        return reader.scope(start, end, brand, ids or [])

    def test_parallel_objects_keep_identical_values_requests_scope_and_page_order(self):
        serial, parallel = PagedProvider(), PagedProvider(overlap=True)
        old, new = SearchQueries(serial), SearchQueries(parallel)
        old.scheduler = QueryScheduler(capacity=1)  # No idle lane: original serial path.
        expected = old.summary('2026-10-01', '2026-10-13', 'ALL', [])
        actual = new.summary('2026-10-01', '2026-10-13', 'ALL', [])
        self.assertEqual(actual, expected)
        self.assertEqual(actual['total_customers'], 3)  # Includes null type, not unrelated channel.
        self.assertEqual(actual['valid_customers'], 2)
        self.assertEqual(actual['deal_amount'], .3)
        self.assertEqual(parallel.peak, 2)
        normalize = lambda calls: sorted(json.dumps(call, sort_keys=True) for call in calls)
        self.assertEqual(normalize(parallel.calls), normalize(serial.calls))
        for kind in ('customers', 'dispatches', 'deals'):
            self.assertEqual(parallel.same_object_peak[kind], 1)
            cursors = [int(body['after']) for _, path, body in parallel.calls if path.endswith('/' + kind + '/search')]
            self.assertEqual(cursors, sorted(cursors))
            for _, path, body in parallel.calls:
                if path.endswith('/' + kind + '/search'):
                    self.assertEqual(body['channel_id'], ['10', '20'])
        self.assertEqual(new.scheduler.active, 0)
        self.assertEqual(new._flights, {})

    def test_two_brands_remain_isolated_and_all_is_their_union(self):
        values = {}
        for brand in ('ZHENYAN', 'YEMEI', 'ALL'):
            row = SearchQueries(PagedProvider()).summary('2026-10-01', '2026-10-13', brand, [])
            values[brand] = row
        for key in ('total_customers', 'valid_customers', 'dispatch_customers', 'deal_amount'):
            self.assertEqual(values['ALL'][key], values['ZHENYAN'][key] + values['YEMEI'][key])

    def test_no_idle_scheduler_slot_falls_back_without_extra_threads_or_waiters(self):
        provider, reader = PagedProvider(), None
        reader = SearchQueries(provider)
        with ExitStack() as stack:
            for _ in range(3): stack.enter_context(reader.scheduler.admit())
            value = reader.summary('2026-10-01', '2026-10-13', 'ALL', [])
            self.assertEqual(value['deal_orders'], 2)
            self.assertEqual(reader.scheduler.active, 3)
            self.assertEqual(reader.scheduler.waiters, [])
        self.assertEqual(provider.peak, 1)
        self.assertEqual(reader.scheduler.active, 0)

    def test_successful_small_window_survives_month_failure(self):
        provider = PagedProvider(); provider.fail_month = True
        reader = SearchQueries(provider)
        result = reader.summaries([self.scope(reader), self.scope(reader, '2026-10-14', '2026-10-14')])
        self.assertEqual(result[0]['error']['detail'], 'OPEN_PLATFORM_DATA_UNAVAILABLE')
        self.assertEqual(result[1]['rows'][0]['total_customers'], 0)
        self.assertEqual(reader.scheduler.active, 0)
        self.assertEqual(reader._flights, {})

    def test_existing_complete_week_is_reused_not_fetched_twice_for_month(self):
        provider = PagedProvider(); reader = SearchQueries(provider)
        scopes = [self.scope(reader), self.scope(reader, '2026-10-07', '2026-10-13')]
        rows = reader.summaries(scopes)
        self.assertTrue(all('rows' in row for row in rows))
        self.assertEqual(rows[0]['rows'][0], rows[1]['rows'][0])
        for kind in ('customers', 'dispatches', 'deals'):
            windows = {tuple(body['create_time']) for _, path, body in provider.calls if path.endswith('/' + kind + '/search')}
            self.assertEqual(windows, {('2026-10-07 00:00:00', '2026-10-13 23:59:59'),
                                       ('2026-10-01 00:00:00', '2026-10-06 23:59:59')})

    def test_gateway_image_packages_pipeline_module(self):
        self.assertIn('services/crm-gateway/monthly_pipeline.py', Path(__file__).with_name('Dockerfile').read_text())

    def test_partial_worker_maps_are_not_published_after_failure(self):
        provider = PagedProvider(); provider.fail_month = True
        reader = SearchQueries(provider)
        source = SearchSource(reader, [self.scope(reader)], include_details=False)
        source.query_channels()
        known_before = copy.deepcopy(source._known)
        with self.assertRaises(OpenPlatformError): prefetch_summary(source)
        self.assertEqual(source._known, known_before)
        self.assertFalse(source.request_state.get('period_rows'))
        self.assertFalse(source.request_state.get('covered'))
        self.assertEqual(provider.active, 0)

    def test_shared_page_limit_cannot_be_multiplied_by_children(self):
        provider = PagedProvider()
        reader = SearchQueries(provider)
        source = SearchSource(reader, [self.scope(reader)], page_limit=6, include_details=False)
        source.query_channels()  # 3 channel pages + 1 tree; two pages left.
        prior_calls = len(provider.calls)
        with self.assertRaises(OpenPlatformError) as error: prefetch_summary(source)
        self.assertEqual(error.exception.detail, 'OPEN_PLATFORM_SEARCH_QUERY_BUDGET')
        self.assertLessEqual(len(provider.calls) - prior_calls, 2)
        self.assertLessEqual(source.pages, 6)
        self.assertFalse(source.request_state.get('covered'))

    def test_same_timestamp_customer_conflicts_fail_before_state_commit(self):
        provider = PagedProvider(); original = provider.request
        def request(method, path, payload):
            response = original(method, path, payload)
            if path.endswith('/dispatches/search'):
                for row in response['results']:
                    row['customer']['customer_type'] = 5
            return response
        provider.request = request
        reader = SearchQueries(provider)
        source = SearchSource(reader, [self.scope(reader)], include_details=False)
        source.query_channels(); known_before = copy.deepcopy(source._known)
        with self.assertRaises(OpenPlatformError) as error: prefetch_summary(source)
        self.assertEqual(error.exception.detail, 'OPEN_PLATFORM_SEARCH_AMBIGUOUS_RECORD')
        self.assertEqual(source._known, known_before)
        self.assertFalse(source.request_state.get('covered'))

    def test_context_priority_request_id_and_numeric_observations_cross_lanes(self):
        provider, reader = PagedProvider(), None
        reader = SearchQueries(provider)
        priority = query_priority.set('reference'); identity = query_request_id.set('offline-request')
        try:
            with self.assertLogs('uvicorn.error', level='INFO') as logs:
                reader.summary('2026-10-01', '2026-10-13', 'ALL', [])
            event = next(json.loads(line[line.index('{'):]) for line in logs.output if 'crm_gateway_search_query_timing' in line)
            self.assertTrue(all(row == ('reference', 'offline-request') for row in provider.contexts))
            expected = sum(path.endswith('/customers/search') for _, path, _ in provider.calls)
            self.assertEqual(event['sourceTimings']['customers/search']['calls'], expected)
            self.assertEqual(event['requestId'], 'offline-request')
            self.assertFalse(any(word in '\n'.join(logs.output) for word in ('do-not-retain', 'customer_id', 'channel_id')))
        finally:
            query_priority.reset(priority); query_request_id.reset(identity)

    def test_completed_results_are_requeried_and_not_cached(self):
        provider = PagedProvider(); reader = SearchQueries(provider)
        first = reader.summary('2026-10-01', '2026-10-13', 'ALL', [])
        calls = len(provider.calls)
        second = reader.summary('2026-10-01', '2026-10-13', 'ALL', [])
        self.assertEqual(first, second)
        self.assertEqual(len(provider.calls), calls * 2)
        self.assertFalse(reader._flights)
        self.assertFalse(hasattr(reader, '_known'))

    def test_small_member_and_deep_queries_do_not_start_pipeline(self):
        reader = SearchQueries(Provider())
        with patch.object(reader, '_prefetch_monthly', side_effect=AssertionError('unexpected pipeline')):
            reader.summary('2026-10-13', '2026-10-13', 'ALL', [])
            reader.summary('2026-10-01', '2026-10-13', 'ZHENYAN', ['1'])
            reader.deep_dive('2026-10-01', '2026-10-13', 'ZHENYAN', ['1'])

    def test_expired_deadline_never_starts_business_reads(self):
        provider = PagedProvider(); reader = SearchQueries(provider)
        source = SearchSource(reader, [self.scope(reader)], include_details=False)
        source.query_channels(); calls = len(provider.calls)
        source.deadline = time.monotonic() - 1
        with self.assertRaises(OpenPlatformError): prefetch_summary(source)
        self.assertEqual(len(provider.calls), calls)

    def test_page_passes_remaining_outer_deadline_to_shared_real_client(self):
        # No transport: exercise the actual type-sensitive deadline wiring.
        client = OpenPlatformClient.__new__(OpenPlatformClient)
        client.request = lambda *args, **kwargs: {'deadline': kwargs.get('deadline')}
        reader = SearchQueries(client)
        source = SearchSource(reader, [self.scope(reader)])
        source.deadline = time.monotonic() + .5
        result = source._read_page('/api/open/crm/v1/customers/search', {})
        self.assertEqual(result['deadline'], source.deadline)
        self.assertEqual(source.pages, 1)
