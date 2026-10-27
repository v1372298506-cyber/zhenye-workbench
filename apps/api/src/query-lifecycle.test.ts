import {EventEmitter} from 'node:events';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {InFlightScopeReads} from './crm-summary-flight';
import {currentQuerySignal,queryCheckpoint,runQueryRequest} from './query-lifecycle';
import {requestTimingMiddleware} from './request-timing';
import {CrmGatewayClient} from './crm-gateway';
const flush=async()=>{for(let i=0;i<14;i++)await Promise.resolve();};
const deferred=<T>()=>{let resolve!:(value:T)=>void;const promise=new Promise<T>(yes=>resolve=yes);return {promise,resolve};};
const item=(key:string)=>({key,scope:key});
afterEach(()=>{vi.useRealTimers();vi.restoreAllMocks();vi.unstubAllEnvs();vi.unstubAllGlobals();});

describe('consumer-owned query cancellation',()=>{
 it('one disconnected owner cannot cancel its remaining follower',async()=>{
  const source=deferred<number[]>(),reads=new InFlightScopeReads<string,number>(),a=new AbortController(),b=new AbortController();let signal:AbortSignal|undefined;
  const loader=()=>{signal=currentQuerySignal();return source.promise;};
  const first=reads.read([item('same')],loader,{signal:a.signal}),second=reads.read([item('same')],loader,{signal:b.signal});
  const rejected=expect(first).rejects.toThrow('QUERY_CANCELLED');await flush();a.abort();await rejected;
  expect(signal?.aborted).toBe(false);source.resolve([8]);expect(await second).toEqual([8]);expect((reads as any).pending.size).toBe(0);
 });
 it('aborts the actual work only when every consumer has departed',async()=>{
  const source=deferred<number[]>(),reads=new InFlightScopeReads<string,number>(),a=new AbortController(),b=new AbortController();let signal:AbortSignal|undefined;
  const loader=()=>{signal=currentQuerySignal();return source.promise;};
  const first=reads.read([item('same')],loader,{signal:a.signal}),second=reads.read([item('same')],loader,{signal:b.signal});
  const done=Promise.allSettled([first,second]);await flush();a.abort();expect(signal?.aborted).toBe(false);b.abort();
  expect(signal?.aborted).toBe(true);expect((await done).every(value=>value.status==='rejected')).toBe(true);
  source.resolve([1]);await flush();expect(await reads.read([item('same')],async()=>[9])).toEqual([9]);
 });
 it('withdraws a canceled queued scope and batches independent scopes within 20ms',async()=>{
  vi.useFakeTimers();const reads=new InFlightScopeReads<string,string>(undefined,{windowMs:20}),cancel=new AbortController();
  const load=vi.fn(async(scopes:string[])=>scopes);
  const abandoned=reads.read([item('abandoned')],load,{signal:cancel.signal});const rejected=expect(abandoned).rejects.toThrow('QUERY_CANCELLED');cancel.abort();await rejected;
  const a=reads.read([item('a')],load),b=reads.read([item('b'),item('a')],load);
  expect(load).not.toHaveBeenCalled();await vi.advanceTimersByTimeAsync(20);
  expect(await a).toEqual(['a']);expect(await b).toEqual(['b','a']);expect(load).toHaveBeenCalledExactlyOnceWith(['a','b']);
 });
 it('keeps reference and visible queues separate and bounds every transport batch',async()=>{
  vi.useFakeTimers();const reads=new InFlightScopeReads<string,string>(undefined,{windowMs:20,maxBatch:100}),visible=vi.fn(async(scopes:string[])=>scopes),reference=vi.fn(async(scopes:string[])=>scopes);
  const a=reads.read(Array.from({length:131},(_,i)=>item(String(i))),visible,{groupKey:'interactive'}),b=reads.read([item('0')],reference,{groupKey:'reference'});
  await vi.advanceTimersByTimeAsync(20);expect(await a).toHaveLength(131);expect(await b).toEqual(['0']);
  expect(visible.mock.calls.map(([scopes])=>scopes.length)).toEqual([100,31]);expect(reference).toHaveBeenCalledTimes(1);
 });
 it('client disconnects enter timing evidence exactly once and stop request work',()=>{
  const output=vi.spyOn(console,'info').mockImplementation(()=>undefined),request=Object.assign(new EventEmitter(),{path:'/api/metrics/summary',method:'GET',headers:{}}),response=Object.assign(new EventEmitter(),{statusCode:200,writableFinished:false,setHeader:vi.fn()});let signal:AbortSignal|undefined;
  requestTimingMiddleware(request as any,response as any,()=>{signal=currentQuerySignal();});response.emit('close');response.emit('finish');
  expect(signal?.aborted).toBe(true);expect(output).toHaveBeenCalledTimes(1);expect(JSON.parse(String(output.mock.calls[0][0]))).toMatchObject({status:499,dataStatus:'cancelled'});
 });
 it('explicit assessment POSTs remain measured queries with a total budget',()=>{
  const output=vi.spyOn(console,'info').mockImplementation(()=>undefined),request=Object.assign(new EventEmitter(),{path:'/api/metrics/manager-dashboard/refresh',method:'POST',headers:{}}),response=Object.assign(new EventEmitter(),{statusCode:200,writableFinished:true,setHeader:vi.fn(),json:vi.fn()});let signal:AbortSignal|undefined;
  requestTimingMiddleware(request as any,response as any,()=>{signal=currentQuerySignal();});response.json({rows:[{crmReadable:true}]});response.emit('finish');
  expect(signal).toBeDefined();expect(JSON.parse(String(output.mock.calls[0][0]))).toMatchObject({method:'POST',route:'/metrics/manager-dashboard/refresh',dataStatus:'complete'});
 });
 it('propagates actual shared-fetch cancellation and only opaque work IDs to the internal cancel route',async()=>{
  vi.useFakeTimers();vi.stubEnv('CRM_GATEWAY_MODE','gateway');vi.stubEnv('CRM_GATEWAY_URL','http://gateway.test');vi.stubEnv('CRM_GATEWAY_TOKEN','fixture-only');vi.stubEnv('CRM_GATEWAY_READ_MODE','direct');
  const pending=deferred<any>(),fetch=vi.fn((url:any,init:any)=>String(url).endsWith('/v1/cancel')?Promise.resolve({ok:true}):pending.promise);vi.stubGlobal('fetch',fetch);
  const client=new CrmGatewayClient(),a=new AbortController(),b=new AbortController(),scope={date:'2026-10-26',brand:'ZHENYAN' as const,crmEmployeeIds:['1234567890123456789'],bindingRequired:true};
  const read=(controller:AbortController)=>runQueryRequest({signal:controller.signal,deadline:Date.now()+50000},()=>client.customerSummaries([scope]));
  const first=read(a),second=read(b),done=Promise.allSettled([first,second]);await vi.advanceTimersByTimeAsync(20);await flush();
  expect(fetch).toHaveBeenCalledTimes(1);a.abort();await flush();expect(fetch).toHaveBeenCalledTimes(1);b.abort();await flush();
  const cancel=fetch.mock.calls.find(([url])=>String(url).endsWith('/v1/cancel'))!;expect(cancel).toBeDefined();
  const body=JSON.parse(cancel[1].body);expect(Object.keys(body)).toEqual(['work_id']);expect(body.work_id).toMatch(/^[a-f0-9-]{36}$/);
  expect((await done).every(value=>value.status==='rejected')).toBe(true);pending.resolve({ok:true,json:async()=>({results:[{rows:[{total_customers:0}]}]})});await flush();
 });
 it('applies one absolute request budget instead of resetting it for later chunks',()=>{
  vi.useFakeTimers();const controller=new AbortController();runQueryRequest({signal:controller.signal,deadline:Date.now()+1000},()=>{
   queryCheckpoint();vi.advanceTimersByTime(1001);expect(()=>queryCheckpoint()).toThrow('QUERY_BUDGET_EXCEEDED');
  });
 });
});
