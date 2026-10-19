"""Generated project fixtures; no production queries, credentials or CRM cache."""
import unittest
from unittest.mock import Mock, patch

import app
from direct_query import DirectQueries
from open_platform import OpenPlatformError
from search_query import SearchQueries
from test_search_query import Provider


class DispatchProjectsTest(unittest.TestCase):
    def read(self, provider, full=False, brand='ZHENYAN', ids=None):
        reader = SearchQueries(provider)
        value = (reader.deep_dive if full else reader.dispatch_projects)('2026-10-13', '2026-10-13', brand, ['1'] if ids is None else ids)
        self.assertEqual(reader._flights, {})
        self.assertEqual(reader.scheduler.active, 0)
        return value

    def test_exact_project_and_gmv_equality_with_full_analysis_but_fewer_source_calls(self):
        old, new = Provider(), Provider()
        full, projects = self.read(old, True), self.read(new)
        self.assertEqual(projects, {key: full[key] for key in ('deal_orders', 'gmv', 'dispatch_projects')})
        self.assertEqual(sum(row['dispatch_customers'] for row in projects['dispatch_projects']), 2)
        self.assertEqual(projects['deal_orders'], 2)
        self.assertEqual(projects['gmv'], .3)
        self.assertLess(len(new.calls), len(old.calls))
        self.assertFalse(any('/organizations/' in path or '/organization-types/' in path for _, path, _ in new.calls))

    def test_unrelated_organization_failure_no_longer_blocks_dispatch_projects(self):
        provider = Provider(); provider.fail_kind = 'organization-types'
        self.assertEqual(self.read(provider)['deal_orders'], 2)
        with self.assertRaises(OpenPlatformError): self.read(provider, True)

    def test_deal_item_permission_is_not_required_but_dispatch_items_still_are(self):
        provider = Provider(); original = provider.request
        def no_deal_items(method, path, payload):
            value = original(method, path, payload)
            if path.endswith('/deals/search'):
                for row in value['results']: row.pop('items', None)
            return value
        provider.request = no_deal_items
        self.assertEqual(self.read(provider)['deal_orders'], 2)
        with self.assertRaises(OpenPlatformError) as error: self.read(provider, True)
        self.assertEqual(error.exception.detail, 'OPEN_PLATFORM_SEARCH_DEAL_ITEMS_PERMISSION_REQUIRED')
        def no_dispatch_items(method, path, payload):
            value = original(method, path, payload)
            if path.endswith('/dispatches/search'):
                for row in value['results']: row.pop('items', None)
            return value
        provider.request = no_dispatch_items
        with self.assertRaises(OpenPlatformError) as error: self.read(provider)
        self.assertEqual(error.exception.detail, 'OPEN_PLATFORM_SEARCH_DISPATCH_ITEMS_PERMISSION_REQUIRED')

    def test_no_project_customer_stays_in_the_denominator_and_duplicate_dispatch_is_not_added(self):
        provider = Provider(); provider.datasets['dispatch-items'] = []
        value = self.read(provider)
        self.assertEqual(len(value['dispatch_projects']), 1)
        self.assertEqual(value['dispatch_projects'][0]['name'], '未标记项目')
        self.assertEqual(value['dispatch_projects'][0]['dispatch_customers'], 2)
        self.assertEqual(value['dispatch_projects'][0]['share'], 100)

    def test_missing_historical_link_is_not_queried_for_an_unused_cycle(self):
        provider = Provider()
        for row in provider.datasets['deals']: row['dispatch_id'] = 999
        self.assertEqual(self.read(provider)['gmv'], .3)
        self.assertFalse(any('dispatch_id' in body for _, path, body in provider.calls if path.endswith('/dispatches/search')))
        with self.assertRaises(OpenPlatformError): self.read(provider, True)

    def test_brands_remain_separate(self):
        value = self.read(Provider(), brand='YEMEI', ids=['2'])
        self.assertEqual(value, {'deal_orders': 0, 'gmv': 0, 'dispatch_projects': []})

    def test_completed_queries_are_read_again_not_retained(self):
        provider = Provider(); reader = SearchQueries(provider)
        args = ('2026-10-13', '2026-10-13', 'ZHENYAN', ['1'])
        first = reader.dispatch_projects(*args); calls = len(provider.calls)
        self.assertEqual(reader.dispatch_projects(*args), first)
        self.assertEqual(len(provider.calls), calls * 2)

    def test_explicit_aggregate_query_contract_uses_its_existing_operation(self):
        reader = DirectQueries(Mock(), '/api/open/crm/v1/query')
        with patch.object(reader, 'deep_dive', return_value={'gmv': 3, 'deal_orders': 1, 'dispatch_projects': [], 'organization_types': []}) as deep:
            self.assertEqual(reader.dispatch_projects('2026-10-01', '2026-10-13', 'YEMEI', ['9']), {'gmv': 3, 'deal_orders': 1, 'dispatch_projects': []})
            deep.assert_called_once_with('2026-10-01', '2026-10-13', 'YEMEI', ['9'])

    def test_internal_route_preserves_authorization_scope_and_range(self):
        body = app.DeepDiveQuery(date_from='2026-10-01', date_to='2026-10-13', brand='YEMEI', crm_employee_ids=['9'])
        reader = Mock(); reader.dispatch_projects.return_value = {'gmv': 0, 'deal_orders': 0, 'dispatch_projects': []}
        with patch.object(app, 'authorize') as authorize, patch.object(app, 'direct_queries_enabled', return_value=True), patch.object(app, 'direct_queries', return_value=reader):
            self.assertEqual(app.dispatch_projects(body, 'Bearer test-token'), reader.dispatch_projects.return_value)
            authorize.assert_called_once_with('Bearer test-token')
            reader.dispatch_projects.assert_called_once_with('2026-10-01', '2026-10-13', 'YEMEI', ['9'])
        with patch.object(app, 'authorize', side_effect=app.HTTPException(401)), patch.object(app, 'direct_queries') as factory:
            with self.assertRaises(app.HTTPException): app.dispatch_projects(body, 'Bearer invalid-test-token')
            factory.assert_not_called()
