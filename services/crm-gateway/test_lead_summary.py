"""Generated fixtures only: lead projection must not change business facts."""
import unittest
from unittest.mock import Mock, patch

import app
from direct_query import DirectQueries
from open_platform import OpenPlatformError
from search_query import SearchQueries
from test_search_query import Provider


class LeadSummaryTest(unittest.TestCase):
    def scopes(self, reader):
        return [reader.scope(f'2026-10-{day:02}', f'2026-10-{day:02}', brand, ids)
                for brand, ids in [('ZHENYAN', ['1']), ('YEMEI', ['2'])]
                for day in range(10, 14)]

    def test_exact_equality_for_all_days_and_brands_with_no_dispatch_or_deal_reads(self):
        old, new = Provider(), Provider()
        for provider in (old, new):
            # All historical predicate cases, boundary days, and deleted row.
            for index, (day, customer_type, deleted) in enumerate([(10, 0, 0), (11, None, 0), (12, 99, 0), (13, 6, 0), (13, 2, 1), (14, 2, 0)]):
                provider.datasets['customers'].append({'customer_id': 900 + index, 'channel_id': 10,
                    'create_time': f'2026-10-{day:02} 23:59:59', 'update_time': f'2026-10-{day:02} 23:59:59', 'customer_type': customer_type, 'del_flag': deleted})
        baseline, reader = SearchQueries(old), SearchQueries(new)
        expected = baseline.summaries(self.scopes(baseline))
        actual = reader.lead_summaries(self.scopes(reader))
        self.assertEqual([item['rows'][0]['valid_customers'] for item in actual],
                         [item['rows'][0]['valid_customers'] for item in expected])
        self.assertTrue(all(set(item['rows'][0]) == {'valid_customers', 'metric_source'} for item in actual))
        self.assertLess(len(new.calls), len(old.calls))
        self.assertEqual((len(old.calls), len(new.calls)), (6, 4))
        self.assertTrue(all(path.split('/')[-2] in {'employees', 'channels', 'channel-types', 'customers'} for _, path, _ in new.calls))
        customer_calls = [body for _, path, body in new.calls if path.endswith('/customers/search')]
        self.assertEqual(len(customer_calls), 1)
        self.assertEqual(customer_calls[0]['create_time'], ['2026-10-10 00:00:00', '2026-10-13 23:59:59'])
        self.assertEqual(reader._flights, {})
        self.assertEqual(reader.scheduler.active, 0)

    def test_unrelated_dispatch_failure_does_not_make_leads_unknown(self):
        provider = Provider(); provider.fail_kind = 'dispatches'
        reader = SearchQueries(provider); scope = reader.scope('2026-10-13', '2026-10-13', 'ZHENYAN', ['1'])
        self.assertEqual(reader.lead_summaries([scope])[0]['rows'][0]['valid_customers'], 1)
        self.assertIn('error', reader.summaries([scope])[0])

    def test_customer_failure_remains_unknown_not_zero_and_is_retriable(self):
        provider = Provider(); provider.fail_kind = 'customers'
        reader = SearchQueries(provider); scope = reader.scope('2026-10-13', '2026-10-13', 'ZHENYAN', ['1'])
        self.assertIn('error', reader.lead_summaries([scope])[0])
        self.assertEqual(reader._flights, {})
        provider.fail_kind = None
        self.assertEqual(reader.lead_summaries([scope])[0]['rows'][0]['valid_customers'], 1)
        before = len(provider.calls); reader.lead_summaries([scope])
        self.assertGreater(len(provider.calls), before)  # no completed result cache

    def test_unknown_employee_and_cross_brand_binding_fail_closed(self):
        reader = SearchQueries(Provider())
        scopes = [reader.scope('2026-10-13', '2026-10-13', 'YEMEI', ['1']),
                  reader.scope('2026-10-13', '2026-10-13', 'ZHENYAN', ['999'])]
        self.assertTrue(all('error' in item and 'rows' not in item for item in reader.lead_summaries(scopes)))

    def body(self, **overrides):
        item = {'version': '1.0', 'dimensions': [], 'measures': ['valid_customers'], 'limit': 1,
                'filters': [{'field': key, 'op': 'eq', 'value': value} for key, value in
                    [('date_from', '2026-10-10'), ('date_to', '2026-10-13'), ('brand', 'YEMEI'), ('crm_employee_ids', '2')]]}
        item.update(overrides)
        return app.BatchQuery(queries=[app.Query(**item)])

    def test_internal_route_is_authorized_and_does_not_allow_other_measures(self):
        provider = Provider(); reader = SearchQueries(provider)
        with patch.object(app, 'authorize') as auth, patch.object(app, 'direct_queries_enabled', return_value=True), patch.object(app, 'direct_queries', return_value=reader):
            value = app.lead_summary_batch(self.body(), 'Bearer test-token')
            auth.assert_called_once_with('Bearer test-token')
            self.assertEqual(value['results'][0]['rows'][0]['valid_customers'], 1)
            with self.assertRaises(app.HTTPException): app.lead_summary_batch(self.body(measures=['deal_amount']), 'Bearer test-token')
        with patch.object(app, 'authorize', side_effect=app.HTTPException(401)), patch.object(app, 'direct_queries') as factory:
            with self.assertRaises(app.HTTPException): app.lead_summary_batch(self.body(), 'Bearer invalid-test-token')
            factory.assert_not_called()

    def test_explicit_aggregate_compatibility_never_invents_external_operation(self):
        reader = Mock(spec=DirectQueries)
        reader.summaries.return_value = [{'rows': [{'valid_customers': 7, 'deal_amount': 99, 'metric_source': 'OPEN_PLATFORM_QUERY'}]}]
        with patch.object(app, 'authorize'), patch.object(app, 'direct_queries_enabled', return_value=True), patch.object(app, 'direct_queries', return_value=reader):
            self.assertEqual(app.lead_summary_batch(self.body(), 'Bearer test-token')['results'],
                [{'rows': [{'valid_customers': 7, 'metric_source': 'OPEN_PLATFORM_QUERY'}]}])
            reader.summaries.assert_called_once_with([DirectQueries.scope('2026-10-10', '2026-10-13', 'YEMEI', ['2'])], False)


if __name__ == '__main__':
    unittest.main()
