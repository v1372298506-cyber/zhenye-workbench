import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { queryDataStatus, recordCrmCoalescedWait, recordCrmTiming, recordQueryStage, requestTimingMiddleware } from './request-timing';

describe('request timing middleware',()=>{
  afterEach(()=>vi.restoreAllMocks());

  it('correlates CRM cache spans while excluding query strings and payload identifiers',()=>{
    const output=vi.spyOn(console,'info').mockImplementation(()=>undefined);
    const headers:Record<string,string>={};
    const response=Object.assign(new EventEmitter(),{statusCode:200,setHeader:(key:string,value:string)=>{headers[key]=value;}});
    const request={path:'/api/metrics/data-center',method:'GET',headers:{'x-request-id':'01234567-89ab-cdef-0123-456789abcdef'}};
    requestTimingMiddleware(request as never,response as never,()=>{
      recordCrmTiming('deep-dive','miss',123.45);
      recordCrmTiming('summary','hit');
      recordCrmTiming('deep-dive','coalesced');
      recordCrmCoalescedWait('deep-dive',456.78);
    });
    response.emit('finish');

    expect(headers['X-Request-ID']).toBe(request.headers['x-request-id']);
    const event=JSON.parse(String(output.mock.calls[0][0]));
    expect(event).toMatchObject({event:'workbench_request_timing',requestId:request.headers['x-request-id'],route:'/metrics/data-center',status:200});
    expect(event.crm['deep-dive']).toMatchObject({calls:2,misses:1,coalesced:1,totalMs:123.5,coalescedWaitMs:456.8});
    expect(event.crm.summary).toMatchObject({calls:1,cacheHits:1});
    expect(JSON.stringify(event)).not.toContain('crm_employee_ids');
  });

  it('does not emit request timing for non-metrics endpoints',()=>{
    const output=vi.spyOn(console,'info').mockImplementation(()=>undefined);
    const next=vi.fn();
    requestTimingMiddleware({path:'/api/auth/login',method:'POST',headers:{}} as never,{} as never,next);
    expect(next).toHaveBeenCalledOnce();
    expect(output).not.toHaveBeenCalled();
  });
  it('observes own-data queries and database timing without retaining response values',()=>{
    const output=vi.spyOn(console,'info').mockImplementation(()=>undefined);
    const response=Object.assign(new EventEmitter(),{statusCode:200,setHeader:vi.fn(),json:vi.fn()});
    requestTimingMiddleware({path:'/api/learning-library/resources/private-title',method:'GET',headers:{}} as never,response as never,()=>{
      recordQueryStage('database',12.34);response.json({body:'private-content'});
    });response.emit('finish');
    const event=JSON.parse(String(output.mock.calls[0][0]));
    expect(event).toMatchObject({route:'/learning-library/resources/:id',queryKind:'json',dataStatus:'complete',stages:{database:{calls:1,totalMs:12.3,failures:0}}});
    expect(JSON.stringify(event)).not.toContain('private-title');expect(JSON.stringify(event)).not.toContain('private-content');
  });
  it('does not count an HTTP 200 with missing CRM data as complete success',()=>{
    expect(queryDataStatus({summary:{syncStatus:'SUCCESS'},rows:[{syncStatus:'STALE',warning:'private-error'}]},true)).toBe('partial');
    expect(queryDataStatus({error:'FORBIDDEN'},false)).toBe('unavailable');
    expect(queryDataStatus({syncStatus:'MOCK',values:{gmv:1}},true)).toBe('demo');
    expect(queryDataStatus({syncStatus:'SUCCESS',values:{gmv:0}},true)).toBe('complete');
    expect(queryDataStatus({title:'Private',body:{error:'User training text'}},false)).toBe('complete');
  });
});
