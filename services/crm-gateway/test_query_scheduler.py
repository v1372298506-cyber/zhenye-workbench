from contextlib import ExitStack
import threading
import unittest

from open_platform import OpenPlatformError
from query_scheduler import QueryScheduler


class SchedulerTest(unittest.TestCase):
    def test_reference_reserves_two_foreground_slots_and_releases_after_error(self):
        scheduler = QueryScheduler()
        with ExitStack() as stack:
            stack.enter_context(scheduler.admit('reference'))
            stack.enter_context(scheduler.admit('reference'))
            with self.assertRaises(OpenPlatformError) as error:
                with scheduler.admit('reference', timeout=.01):
                    self.fail('third reference should wait')
            self.assertEqual(error.exception.detail, 'OPEN_PLATFORM_QUERY_QUEUE_TIMEOUT')
            stack.enter_context(scheduler.admit('interactive'))
            stack.enter_context(scheduler.admit('interactive'))
            self.assertEqual(scheduler.active, 4)
        self.assertEqual((scheduler.active, scheduler.references, scheduler.waiters), (0, 0, []))
        with self.assertRaises(ValueError):
            with scheduler.admit():
                raise ValueError('test')
        self.assertEqual(scheduler.active, 0)

    def test_foreground_precedes_earlier_queued_reference_and_fifo_is_preserved(self):
        scheduler = QueryScheduler(capacity=1)
        order = []
        def run(priority, label):
            with scheduler.admit(priority, timeout=1):
                order.append(label)
        with scheduler.admit():
            a = threading.Thread(target=run, args=('reference', 'reference'))
            a.start()
            with scheduler.condition:
                self.assertTrue(scheduler.condition.wait_for(lambda: len(scheduler.waiters) == 1, timeout=1))
            b = threading.Thread(target=run, args=('interactive', 'first'))
            b.start()
            with scheduler.condition:
                self.assertTrue(scheduler.condition.wait_for(lambda: len(scheduler.waiters) == 2, timeout=1))
            c = threading.Thread(target=run, args=('interactive', 'second'))
            c.start()
            with scheduler.condition:
                self.assertTrue(scheduler.condition.wait_for(lambda: len(scheduler.waiters) == 3, timeout=1))
        for thread in (a,b,c):
            thread.join(2)
            self.assertFalse(thread.is_alive())
        self.assertEqual(order, ['first', 'second', 'reference'])

    def test_bounded_queue_rejects_overflow_without_starting_work(self):
        scheduler = QueryScheduler(capacity=1, max_pending=1)
        done = threading.Event()
        def run():
            with scheduler.admit(timeout=1):
                done.set()
        with scheduler.admit():
            waiting = threading.Thread(target=run)
            waiting.start()
            with scheduler.condition:
                self.assertTrue(scheduler.condition.wait_for(lambda: len(scheduler.waiters) == 1, timeout=1))
            with self.assertRaises(OpenPlatformError) as error:
                with scheduler.admit(timeout=0):
                    self.fail('queue full')
            self.assertEqual(error.exception.detail, 'OPEN_PLATFORM_QUERY_QUEUE_FULL')
            self.assertFalse(done.is_set())
        waiting.join(2)
        self.assertTrue(done.is_set())
        self.assertEqual(scheduler.waiters, [])

    def test_at_most_one_background_inspection(self):
        scheduler = QueryScheduler()
        with scheduler.admit('background'):
            with self.assertRaises(OpenPlatformError):
                with scheduler.admit('background',timeout=.01):
                    self.fail('second inspection')
            with scheduler.admit('reference'):
                self.assertEqual(scheduler.references, 2)
