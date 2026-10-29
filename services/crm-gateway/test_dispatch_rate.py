import unittest

from dispatch_rate import customers, rate_facts, timestamp
from search_query import SearchQueries
from test_search_query import Provider
from test_analytics_query import AnalyticsProvider


class Source:
    def __init__(self, rows): self.rows = rows
    def customer_index_in_range(self, channels, start, end):
        return {row['customer_id']: row for row in self.rows if row['channel_id'] in channels and start <= timestamp(row['create_time']).date().isoformat() <= end}


def row(identity, created, first, dispatch_id='1', channel='10'):
    return {'customer_id':identity,'channel_id':channel,'create_time':created,
            'first_dispatch_time':first,'first_dispatch_id':dispatch_id if first else None}


class DispatchRateTest(unittest.TestCase):
    def test_window_requires_filing_and_lifetime_first_dispatch_not_any_repeat(self):
        source=Source([
            row('1','2026-09-30 23:59:59','2026-10-02 10:00:00'),
            row('2','2026-10-01 00:00:00','2026-10-31 23:59:59'),
            row('3','2026-10-20 08:00:00','2026-11-01 00:00:00'),
            row('4','2026-10-21 08:00:00',None),
            row('5','2026-10-01 00:00:00','2026-10-03 09:00:00',channel='20'),
        ])
        self.assertEqual(set(customers(source,{'10'},'2026-10-01','2026-10-31')),{'2'})
        self.assertEqual(set(customers(source,{'10'},'2026-10-20','2026-10-31')),set())

    def test_beijing_and_missing_fields_do_not_produce_a_fake_zero_rate(self):
        source=Source([row('1','2026-09-30T16:00:00Z','2026-09-30T17:00:00Z')])
        self.assertEqual(rate_facts(source,{'10'},'2026-10-01','2026-10-01')['filed_first_dispatch_customers'],1)
        del source.rows[0]['first_dispatch_time']
        value=rate_facts(source,{'10'},'2026-10-01','2026-10-01')
        self.assertIsNone(value['filed_first_dispatch_customers'])
        self.assertIn('FIRST_FIELDS_REQUIRED',value['dispatch_rate_warning'])

    def test_impossible_chronology_is_unknown_not_clamped(self):
        value=rate_facts(Source([row('1','2026-10-02 00:00:00','2026-10-01 00:00:00')]),{'10'},'2026-10-01','2026-10-31')
        self.assertIsNone(value['filed_first_dispatch_customers'])
        self.assertIn('BEFORE_FILING',value['dispatch_rate_warning'])

    def test_raw_and_aggregate_paths_keep_all_other_dispatch_facts_identical(self):
        for provider in [Provider(),AnalyticsProvider()]:
            for customer in provider.datasets['customers']:
                dispatches=[d for d in provider.datasets['dispatches'] if d['customer_id']==customer['customer_id']]
                first=min(dispatches,key=lambda d:(d['create_time'],d['dispatch_id'])) if dispatches else None
                customer['first_dispatch_id']=first['dispatch_id'] if first else None
                customer['first_dispatch_time']=first['create_time'] if first else None
            reader=SearchQueries(provider,analytics_enabled=isinstance(provider,AnalyticsProvider))
            summary=reader.summary('2026-10-13','2026-10-13','ZHENYAN',['1'])
            self.assertEqual(summary['dispatch_customers'],2)
            self.assertEqual(summary['new_customer_dispatch_customers'],1)
            self.assertEqual(summary['dispatch_deal_customers'],1)
            self.assertEqual(summary['deal_amount'],.3)
            self.assertEqual(summary['filed_first_dispatch_customers'],1)
            self.assertNotIn('dispatch_rate_warning',summary)
            self.assertFalse(hasattr(reader,'_known'))

    def test_missing_capability_preserves_existing_summary_counts(self):
        summary=SearchQueries(Provider()).summary('2026-10-13','2026-10-13','ZHENYAN',['1'])
        self.assertEqual(summary['dispatch_customers'],2)
        self.assertEqual(summary['new_customer_dispatch_customers'],1)
        self.assertIsNone(summary['filed_first_dispatch_customers'])


if __name__=='__main__': unittest.main()
