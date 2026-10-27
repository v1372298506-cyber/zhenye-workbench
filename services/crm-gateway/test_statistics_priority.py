import threading
import time
import unittest

from open_platform import OpenPlatformError
from query_observation import observe_source, stage_timings
from query_scheduler import QueryScheduler, query_priority
from statistics_query import StatisticsQueries


class StatisticsPriorityTest(unittest.TestCase):
    def test_statistics_wait_prefers_foreground_and_releases_on_source_failure(self):
        scheduler=QueryScheduler(capacity=1);order=[];observations=[];errors=[]
        def request(method,path,body,**kwargs):
            order.append(body['label'])
            if body['label']=='visible':raise OpenPlatformError(503,'OPEN_PLATFORM_QUERY_STATS_SOURCE_UNAVAILABLE')
            return {}
        statistics=StatisticsQueries(request,scheduler)
        def run(priority,label):
            token=query_priority.set(priority)
            try:
                with observe_source():
                    try:statistics._request('/analytics/query',{'label':label},time.monotonic()+1)
                    except OpenPlatformError as error:errors.append(error.detail)
                    observations.append(stage_timings())
            finally:query_priority.reset(token)
        with scheduler.admit():
            reference=threading.Thread(target=run,args=('reference','reference'));reference.start()
            with scheduler.condition:self.assertTrue(scheduler.condition.wait_for(lambda:len(scheduler.waiters)==1,timeout=1))
            visible=threading.Thread(target=run,args=('interactive','visible'));visible.start()
            with scheduler.condition:self.assertTrue(scheduler.condition.wait_for(lambda:len(scheduler.waiters)==2,timeout=1))
        for thread in (reference,visible):thread.join(2);self.assertFalse(thread.is_alive())
        self.assertEqual(order,['visible','reference'])
        self.assertEqual(errors,['OPEN_PLATFORM_QUERY_STATS_SOURCE_UNAVAILABLE'])
        self.assertEqual(scheduler.active,0);self.assertEqual(scheduler.waiters,[])
        self.assertTrue(all(row['statisticsSlotWaitMs']['calls']==1 for row in observations))

    def test_expired_wait_is_explicit_busy_and_does_not_start_source(self):
        calls=[];statistics=StatisticsQueries(lambda *args,**kwargs:calls.append(args),QueryScheduler())
        with self.assertRaises(OpenPlatformError) as error:statistics._request('/analytics/query',{},time.monotonic()-1)
        self.assertEqual(error.exception.detail,'OPEN_PLATFORM_QUERY_STATS_BUSY');self.assertEqual(calls,[])
