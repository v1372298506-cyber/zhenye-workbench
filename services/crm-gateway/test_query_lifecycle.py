import asyncio
import json
import os
import threading
import time
import unittest
from unittest.mock import patch
from fastapi import FastAPI,HTTPException
import app as gateway
from direct_query import DirectQueries
from open_platform import OpenPlatformError
from query_lifecycle import WorkRegistry,check_cancelled,current_work,remaining_budget
from query_scheduler import QueryScheduler
from source_pacing import SourcePacer

A='00000000-0000-0000-0000-000000000001'
B='00000000-0000-0000-0000-000000000002'
def wait_for(predicate):
    until=time.monotonic()+1
    while not predicate():
        if time.monotonic()>=until:raise AssertionError('worker did not reach expected state')
        time.sleep(.002)

class QueryLifecycleTest(unittest.TestCase):
    def test_cancel_before_registration_is_bounded_and_is_not_lost(self):
        registry=WorkRegistry(capacity=1);registry.cancel(A);registry.cancel(B)
        self.assertEqual(len(registry.items),1)
        with registry.register(A,3):
            with self.assertRaises(OpenPlatformError) as failure:check_cancelled()
            self.assertEqual(failure.exception.status,499)
        self.assertEqual(registry.items,{})
        with registry.register(B,.2):self.assertLessEqual(remaining_budget(40),.2)

    def test_cancelled_outer_waiter_withdraws_without_taking_capacity(self):
        registry=WorkRegistry();scheduler=QueryScheduler(capacity=1);errors=[]
        def worker():
            try:
                with registry.register(A,2),scheduler.admit(timeout=1):self.fail('cancelled waiter was admitted')
            except OpenPlatformError as error:errors.append(error.detail)
        with scheduler.admit():
            thread=threading.Thread(target=worker);thread.start();wait_for(lambda:len(scheduler.waiters)==1)
            registry.cancel(A);thread.join(1);self.assertFalse(thread.is_alive());self.assertEqual(scheduler.active,1);self.assertEqual(scheduler.waiters,[])
        self.assertEqual(errors,['OPEN_PLATFORM_QUERY_CANCELLED']);self.assertEqual(scheduler.active,0)

    def test_shared_page_survives_one_owner_disconnect_and_releases_after_completion(self):
        registry=WorkRegistry();reader=DirectQueries.__new__(DirectQueries);reader._flight_lock=threading.Lock();reader._flights={};reader.max_wait_seconds=2
        gate=threading.Event();entered=threading.Event();results={};calls=[]
        def read():calls.append(True);entered.set();gate.wait(1);check_cancelled();return 'verified'
        def worker(identity):
            try:
                with registry.register(identity,2):results[identity]=reader._coalesce('equal-scope',read)
            except OpenPlatformError as error:results[identity]=error.detail
        first=threading.Thread(target=worker,args=(A,));second=threading.Thread(target=worker,args=(B,))
        first.start();self.assertTrue(entered.wait(1));second.start();wait_for(lambda:len(reader._flights['equal-scope']['signal'].parents)==2)
        registry.cancel(A);gate.set();first.join(1);second.join(1)
        self.assertEqual(results,{A:'OPEN_PLATFORM_QUERY_CANCELLED',B:'verified'});self.assertEqual(calls,[True]);self.assertEqual(reader._flights,{})

    def test_no_interested_consumer_prevents_the_next_source_operation(self):
        registry=WorkRegistry();reader=DirectQueries.__new__(DirectQueries);reader._flight_lock=threading.Lock();reader._flights={};reader.max_wait_seconds=2
        gate=threading.Event();entered=threading.Event();after=[];errors=[]
        def read():entered.set();gate.wait(1);check_cancelled();after.append('must-not-run')
        def worker(identity):
            try:
                with registry.register(identity,2):reader._coalesce('equal-scope',read)
            except OpenPlatformError as error:errors.append(error.detail)
        first=threading.Thread(target=worker,args=(A,));second=threading.Thread(target=worker,args=(B,))
        first.start();self.assertTrue(entered.wait(1));second.start();wait_for(lambda:len(reader._flights['equal-scope']['signal'].parents)==2)
        registry.cancel(A);registry.cancel(B);gate.set();first.join(1);second.join(1)
        self.assertEqual(after,[]);self.assertEqual(errors,['OPEN_PLATFORM_QUERY_CANCELLED']*2);self.assertEqual(reader._flights,{})

    def test_cancelled_source_pacing_ticket_never_spends_a_quota_start(self):
        registry=WorkRegistry();pacer=SourcePacer(10);pacer.acquire('known',independent=True);errors=[]
        def worker():
            try:
                with registry.register(A,3):pacer.acquire('known',independent=True,deadline=time.monotonic()+20,cancel_check=check_cancelled)
            except OpenPlatformError as error:errors.append(error.detail)
        thread=threading.Thread(target=worker);thread.start();wait_for(lambda:len(pacer._tickets)==1);registry.cancel(A);thread.join(1)
        self.assertFalse(thread.is_alive());self.assertEqual(errors,['OPEN_PLATFORM_QUERY_CANCELLED']);self.assertEqual(len(pacer._starts),1);self.assertEqual(pacer._tickets,{})

    def test_gateway_middleware_passes_work_and_budget_to_sync_worker(self):
        mini=FastAPI();mini.middleware('http')(gateway.request_timing_middleware);registry=WorkRegistry()
        @mini.get('/v1/probe')
        def probe():return {'controlled':current_work.get() is not None,'withinBudget':remaining_budget(40)<=5}
        async def request():
            messages=[];done=asyncio.Event();first=True
            async def receive():
                nonlocal first
                if first:first=False;return {'type':'http.request','body':b'','more_body':False}
                await done.wait();return {'type':'http.disconnect'}
            async def send(message):
                messages.append(message)
                if message['type']=='http.response.body' and not message.get('more_body'):done.set()
            scope={'type':'http','asgi':{'version':'3.0'},'http_version':'1.1','scheme':'http','method':'GET','path':'/v1/probe','raw_path':b'/v1/probe','query_string':b'','root_path':'','server':('test',80),'client':('test',1),'headers':[(b'x-workbench-work-id',A.encode()),(b'x-workbench-budget-ms',b'5000')]}
            await asyncio.wait_for(mini(scope,receive,send),2)
            return next(message['status'] for message in messages if message['type']=='http.response.start'),json.loads(b''.join(message.get('body',b'') for message in messages if message['type']=='http.response.body'))
        with patch.object(gateway,'registry',registry):
            response=asyncio.run(request())
        self.assertEqual(response,(200,{'controlled':True,'withinBudget':True}));self.assertEqual(registry.items,{})
        with patch.object(gateway,'registry',WorkRegistry(capacity=0)):
            status,body=asyncio.run(request())
            self.assertEqual(status,503);self.assertEqual(body,{'detail':'OPEN_PLATFORM_HTTP_503'})

    def test_internal_cancel_requires_token_and_valid_work_id(self):
        registry=WorkRegistry()
        with patch.dict(os.environ,{'CRM_GATEWAY_TOKEN':'fixture-only'}),patch.object(gateway,'registry',registry):
            with self.assertRaises(HTTPException) as failure:asyncio.run(gateway.cancel_work(gateway.CancelQuery(work_id=A),None))
            self.assertEqual(failure.exception.status_code,401);self.assertEqual(registry.items,{})
            with self.assertRaises(HTTPException) as failure:asyncio.run(gateway.cancel_work(gateway.CancelQuery(work_id='invalid'),'Bearer fixture-only'))
            self.assertEqual(failure.exception.status_code,400)
            self.assertTrue(asyncio.run(gateway.cancel_work(gateway.CancelQuery(work_id=A),'Bearer fixture-only'))['accepted']);self.assertTrue(registry.items[A].is_set())

if __name__=='__main__':unittest.main()
