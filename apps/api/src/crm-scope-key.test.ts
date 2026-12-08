import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {summaryDateWindow,summaryScopeKey} from './crm-scope-key';
import {CrmGatewayClient} from './crm-gateway';
import {withCrmPriority} from './crm-priority';

describe('pending summary semantic date window',()=>{
  it('normalizes a day and its exact range but not a wider window',()=>{
    const day={date:'2026-10-20'};
    expect(summaryScopeKey(day)).toBe(summaryScopeKey({startDate:'2026-10-20',endDate:'2026-10-20'}));
    expect(summaryScopeKey(day)).not.toBe(summaryScopeKey({startDate:'2026-10-19',endDate:'2026-10-20'}));
  });
  it.each([
    ['2024-02','2024-02-29'],['2025-02','2025-02-28'],['2026-12','2026-12-31'],['0001-01','0001-01-31'],
  ])('normalizes the actual whole-month gateway window for %s',(month,endDate)=>{
    expect(summaryDateWindow({month})).toEqual({startDate:`${month}-01`,endDate});
    expect(summaryScopeKey({month})).toBe(summaryScopeKey({startDate:`${month}-01`,endDate}));
  });
  it('does not silently clamp a current/future month to the current date',()=>{
    expect(summaryScopeKey({month:'2026-10'})).not.toBe(summaryScopeKey({startDate:'2026-10-01',endDate:'2026-10-20'}));
  });
  it('uses the exact wire precedence for explicit ranges, days and months',()=>{
    const range={startDate:'2026-10-10',endDate:'2026-10-15'};
    expect(summaryScopeKey({...range,date:'2026-10-20',month:'2026-09'})).toBe(summaryScopeKey(range));
    expect(summaryScopeKey({date:'2026-10-20',month:'2026-09'})).toBe(summaryScopeKey({date:'2026-10-20'}));
    expect(summaryDateWindow({date:'',month:'2026-09'})).toBeUndefined();
    expect(summaryScopeKey({date:'',month:'2026-09'})).not.toBe(summaryScopeKey({month:'2026-09'}));
  });
  it.each(['2026-02-29','2026-10-32','2026-1-01','0000-01-01','not-a-date'])('does not reinterpret invalid day %s as a valid range',(date)=>{
    expect(summaryDateWindow({date})).toBeUndefined();
    expect(summaryScopeKey({date})).not.toBe(summaryScopeKey({date:'2026-03-01'}));
  });
  it.each(['2026-13','2026-00','0000-01','2026-1','invalid'])('keeps invalid month %s unparsed',(month)=>{
    expect(summaryDateWindow({month})).toBeUndefined();
  });
  it('does not normalize an invalid or reversed explicit range',()=>{
    expect(summaryDateWindow({startDate:'2026-10-20',endDate:'2026-10-01',date:'2026-10-20'})).toBeUndefined();
    expect(summaryDateWindow({startDate:'2026-02-29',endDate:'2026-03-01'})).toBeUndefined();
  });
  it('keeps brand, membership and required binding boundaries',()=>{
    const base={date:'2026-10-20',crmEmployeeIds:['9007199254740993','2'],bindingRequired:true,brand:'YEMEI' as const};
    expect(summaryScopeKey(base)).toBe(summaryScopeKey({...base,crmEmployeeIds:['2','9007199254740993','2']}));
    expect(summaryScopeKey(base)).not.toBe(summaryScopeKey({...base,brand:'ZHENYAN'}));
    expect(summaryScopeKey(base)).not.toBe(summaryScopeKey({...base,crmEmployeeIds:['2']}));
    expect(summaryScopeKey(base)).not.toBe(summaryScopeKey({...base,bindingRequired:false}));
    expect(summaryScopeKey({date:base.date,crmEmployeeIds:[],bindingRequired:true})).not.toBe(summaryScopeKey({date:base.date,crmEmployeeIds:[]}));
  });
});

describe('direct summary date aliases share pending work, not results',()=>{
  const row={total_customers:8,valid_customers:6,dispatch_customers:4,deal_amount:1200};
  const identity={brand:'YEMEI' as const,crmEmployeeIds:['9007199254740993'],bindingRequired:true};
  const deferred=<T>()=>{let resolve!:(value:T)=>void;const promise=new Promise<T>(yes=>{resolve=yes;});return {promise,resolve};};
  const flush=async()=>{for(let i=0;i<8;i++)await Promise.resolve();};
  beforeEach(()=>{
    vi.stubEnv('CRM_GATEWAY_READ_MODE','direct');vi.stubEnv('CRM_GATEWAY_MODE','gateway');
    vi.stubEnv('CRM_GATEWAY_URL','http://gateway.test');vi.stubEnv('CRM_GATEWAY_TOKEN','test-token');
  });
  afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});

  it('turns two day/range aliases into one read and preserves each response label',async()=>{
    const slow=deferred<any>(),fetch=vi.fn(()=>slow.promise);vi.stubGlobal('fetch',fetch);
    const client=new CrmGatewayClient();
    const a=client.summary({...identity,date:'2026-10-20'});
    const b=client.summary({...identity,startDate:'2026-10-20',endDate:'2026-10-20'});
    await flush();expect(fetch).toHaveBeenCalledTimes(1);
    slow.resolve({ok:true,json:async()=>({rows:[row]})});
    const [day,range]=await Promise.all([a,b]);
    expect(day.month).toBe('2026-10-20');expect(range.month).toBe('2026-10-20~2026-10-20');
    expect(day.values).toEqual(range.values);
    range.values.valid_leads=999;expect(day.values.valid_leads).toBe(6);
    await client.summary({...identity,date:'2026-10-20'});expect(fetch).toHaveBeenCalledTimes(2);
    expect((client as any).cache.size).toBe(0);expect((client as any).lastGood.size).toBe(0);
  });

  it('deduplicates month aliases inside a batch and lets a single range join',async()=>{
    const slow=deferred<any>(),fetch=vi.fn((_url:string,_init:RequestInit)=>slow.promise);vi.stubGlobal('fetch',fetch);
    const client=new CrmGatewayClient();
    const batch=client.summaries([{...identity,month:'2024-02'},{...identity,startDate:'2024-02-01',endDate:'2024-02-29'}]);
    const single=client.summary({...identity,startDate:'2024-02-01',endDate:'2024-02-29'});
    await flush();expect(fetch).toHaveBeenCalledTimes(1);
    const body=JSON.parse(String(fetch.mock.calls[0][1].body));expect(body.queries).toHaveLength(1);
    slow.resolve({ok:true,json:async()=>({results:[{rows:[row]}]})});
    const values=await batch;
    expect(values.map(value=>value.month)).toEqual(['2024-02','2024-02-01~2024-02-29']);
    expect((await single).month).toBe('2024-02-01~2024-02-29');
    expect((client as any).summaryFlights.pending.size).toBe(0);
  });

  it('keeps a display snapshot separate from a complete-window read in one batch',async()=>{
    const cutoff='2026-10-20T13:56:00+08:00';
    const fetch=vi.fn(async(_url:string,init:RequestInit)=>{
      const {queries}=JSON.parse(String(init.body));
      return {ok:true,json:async()=>({results:queries.map((query:{allow_current_snapshot?:boolean})=>
        query.allow_current_snapshot
          ? {rows:[{...row,metric_source:'OPEN_PLATFORM_QUERY',data_as_of:cutoff,current_snapshot:true}]}
          : {error:{status:502,detail:'OPEN_PLATFORM_QUERY_STATS_INVALID_RESPONSE'}})})};
    });
    vi.stubGlobal('fetch',fetch);
    const client=new CrmGatewayClient();
    const day={...identity,date:'2026-10-20'};
    const [display,strict]=await client.summaries([{...day,allowCurrentSnapshot:true},day]);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(display).toMatchObject({currentSnapshot:true,dataAsOf:cutoff,values:{dispatch_customers:4}});
    expect(strict).toMatchObject({syncStatus:'STALE',values:{}});
  });

  it('shares the same effective day even if unused month fields differ',async()=>{
    const slow=deferred<any>(),fetch=vi.fn(()=>slow.promise);vi.stubGlobal('fetch',fetch);
    const client=new CrmGatewayClient();
    const a=client.summary({...identity,date:'2026-10-20',month:'2026-09'});
    const b=client.summary({...identity,date:'2026-10-20',month:'2026-08'});
    await flush();expect(fetch).toHaveBeenCalledTimes(1);
    slow.resolve({ok:true,json:async()=>({rows:[row]})});
    expect((await Promise.all([a,b])).map(value=>value.month)).toEqual(['2026-10-20','2026-10-20']);
  });

  it('retains priority, brand, member and binding isolation for aliases',async()=>{
    const fetch=vi.fn(async()=>({ok:true,json:async()=>({rows:[row]})}));vi.stubGlobal('fetch',fetch);
    const client=new CrmGatewayClient(),day={...identity,date:'2026-10-20'};
    await Promise.all([
      client.summary(day),
      withCrmPriority('reference',()=>client.summary({...identity,startDate:'2026-10-20',endDate:'2026-10-20'})),
      client.summary({...day,brand:'ZHENYAN'}),client.summary({...day,crmEmployeeIds:['2']}),
      client.summary({...day,bindingRequired:false}),
      client.summary({...day,crmEmployeeIds:[],bindingRequired:true}),
    ]);
    expect(fetch).toHaveBeenCalledTimes(5);
    expect(fetch.mock.calls.map((call:any)=>call[1].headers['x-workbench-query-priority'])).toContain('reference');
  });

  it('preserves alias labels on unavailable responses and retries only on a new read',async()=>{
    const fetch=vi.fn().mockResolvedValueOnce({ok:false,status:503,json:async()=>({detail:'OPEN_PLATFORM_QUERY_DATA_NOT_READY'})}).mockResolvedValue({ok:true,json:async()=>({rows:[row]})});
    vi.stubGlobal('fetch',fetch);const client=new CrmGatewayClient();
    const result=await Promise.all([client.summary({...identity,month:'2026-09'}),client.summary({...identity,startDate:'2026-09-01',endDate:'2026-09-30'})]);
    expect(fetch).toHaveBeenCalledTimes(1);expect(result.map(value=>value.month)).toEqual(['2026-09','2026-09-01~2026-09-30']);
    expect(result.every(value=>value.syncStatus==='STALE'&&Object.keys(value.values).length===0)).toBe(true);
    await client.summary({...identity,startDate:'2026-09-01',endDate:'2026-09-30'});expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('does not merge an invalid date with a different valid window',async()=>{
    const fetch=vi.fn(async()=>({ok:true,json:async()=>({rows:[row]})}));vi.stubGlobal('fetch',fetch);
    const client=new CrmGatewayClient();
    await Promise.all([client.summary({...identity,date:'2026-02-29'}),client.summary({...identity,date:'2026-03-01'})]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('does not let an invalid empty wire date follow a valid month',async()=>{
    const fetch=vi.fn(async(_url:string,init:RequestInit)=>{
      const body=JSON.parse(String(init.body));
      return body.filters.some((field:any)=>field.field==='month'&&field.value==='')?
        {ok:false,status:400,json:async()=>({detail:'OPEN_PLATFORM_QUERY_INVALID_SCOPE'})}:
        {ok:true,status:200,json:async()=>({rows:[row]})};
    });
    vi.stubGlobal('fetch',fetch);const client=new CrmGatewayClient();
    const [invalid,valid]=await Promise.all([client.summary({...identity,date:'',month:'2026-09'}),client.summary({...identity,month:'2026-09'})]);
    expect(fetch).toHaveBeenCalledTimes(2);expect(invalid.syncStatus).toBe('STALE');expect(invalid.values).toEqual({});
    expect(valid.syncStatus).toBe('SUCCESS');expect(valid.values.valid_leads).toBe(6);
  });

  it('does not amplify a failed direct source read into three automatic scans',async()=>{
    const fetch=vi.fn().mockResolvedValueOnce({ok:false,status:503,json:async()=>({detail:'OPEN_PLATFORM_DATA_UNAVAILABLE'})}).mockResolvedValue({ok:true,json:async()=>({rows:[row]})});
    vi.stubGlobal('fetch',fetch);const client=new CrmGatewayClient();
    const unavailable=await client.summary({...identity,date:'2026-10-20'});
    expect(fetch).toHaveBeenCalledTimes(1);expect(unavailable.syncStatus).toBe('STALE');expect(unavailable.values).toEqual({});
    expect(unavailable.warning).toContain('刷新当前模块');expect(unavailable.warning).not.toContain('自动重试');
    expect((await client.summary({...identity,date:'2026-10-20'})).values.valid_leads).toBe(6);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('does not automatically repeat a direct transport failure or secondary scan',async()=>{
    const fetch=vi.fn().mockRejectedValue(new TypeError('fetch failed'));vi.stubGlobal('fetch',fetch);
    const client=new CrmGatewayClient();
    expect((await client.summary({...identity,date:'2026-10-20'})).values).toEqual({});
    expect(fetch).toHaveBeenCalledTimes(1);fetch.mockReset().mockResolvedValue({ok:false,status:503,json:async()=>({detail:'OPEN_PLATFORM_DATA_UNAVAILABLE'})});
    await expect(client.deepDive({...identity,date:'2026-10-20'})).rejects.toThrow('刷新当前模块');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
