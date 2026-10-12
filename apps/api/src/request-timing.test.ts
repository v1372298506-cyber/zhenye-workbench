import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { recordCrmTiming, requestTimingMiddleware } from './request-timing';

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
    });
    response.emit('finish');

    expect(headers['X-Request-ID']).toBe(request.headers['x-request-id']);
    const event=JSON.parse(String(output.mock.calls[0][0]));
    expect(event).toMatchObject({event:'workbench_request_timing',requestId:request.headers['x-request-id'],route:'/metrics/data-center',status:200});
    expect(event.crm['deep-dive']).toMatchObject({calls:1,misses:1,totalMs:123.5});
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
});
