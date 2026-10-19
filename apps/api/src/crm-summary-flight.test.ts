import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {InFlightScopeReads} from './crm-summary-flight';
import {CrmGatewayClient,type GatewayScope} from './crm-gateway';
import {withCrmPriority} from './crm-priority';

const deferred=<T>()=>{let resolve!:(value:T)=>void,reject!:(error:unknown)=>void;const promise=new Promise<T>((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
const flush=async()=>{for(let i=0;i<8;i++)await Promise.resolve();};
const row={total_customers:8,valid_customers:6,dispatch_customers:4,deal_amount:1200};
const item=(key:string)=>({key,scope:key});
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});

describe('pending scopes only',()=>{
  it('shares overlapping scopes between different batches and preserves order',async()=>{
    const flights=new InFlightScopeReads<string,number>(),a=deferred<number[]>();
    const first=vi.fn(()=>a.promise),second=vi.fn().mockResolvedValue([3]);
    const left=flights.read([item('a'),item('b')],first),right=flights.read([item('b'),item('c'),item('b')],second);
    await flush();expect(first).toHaveBeenCalledExactlyOnceWith(['a','b']);expect(second).toHaveBeenCalledExactlyOnceWith(['c']);
    a.resolve([1,2]);expect(await left).toEqual([1,2]);expect(await right).toEqual([2,3,2]);
    await flights.read([item('a')],second);expect(second).toHaveBeenCalledTimes(2);
  });
  it('releases all failed entries so a subsequent attempt can read again',async()=>{
    const flights=new InFlightScopeReads<string,number>(),source=deferred<number[]>();
    const first=flights.read([item('a')],()=>source.promise),joined=flights.read([item('a')],vi.fn());
    const done=Promise.allSettled([first,joined]);source.reject(Error('unavailable'));
    expect((await done).map(item=>item.status)).toEqual(['rejected','rejected']);
    expect(await flights.read([item('a')],async()=>[9])).toEqual([9]);
  });
  it('rejects mismatched batch lengths instead of attaching the wrong row',async()=>{
    const flights=new InFlightScopeReads<string,number>();
    await expect(flights.read([item('a'),item('b')],async()=>[1])).rejects.toThrow('INVALID_RESPONSE');
    expect(await flights.read([item('a')],async()=>[8])).toEqual([8]);
  });
});

describe('direct summary single/batch sharing',()=>{
  beforeEach(()=>{
    vi.stubEnv('CRM_GATEWAY_READ_MODE','direct');vi.stubEnv('CRM_GATEWAY_MODE','gateway');
    vi.stubEnv('CRM_GATEWAY_URL','http://gateway.test');vi.stubEnv('CRM_GATEWAY_TOKEN','test-token');
  });
  const scope:GatewayScope={startDate:'2026-10-12',endDate:'2026-10-18',brand:'YEMEI',crmEmployeeIds:['9007199254740993'],bindingRequired:true};
  it('shares a single read with an overlapping batch and sends only new scopes',async()=>{
    const slow=deferred<any>();
    const fetch=vi.fn((url:string,_init?:RequestInit)=>url.endsWith('/query')?slow.promise:Promise.resolve({ok:true,json:async()=>({results:[{rows:[{...row,total_customers:9}]}]})}));
    vi.stubGlobal('fetch',fetch);const client=new CrmGatewayClient();
    const single=client.summary(scope),batch=client.summaries([scope,{...scope,crmEmployeeIds:['2']}]);
    await flush();expect(fetch).toHaveBeenCalledTimes(2);
    const body=JSON.parse(String(fetch.mock.calls.find(([url])=>url.endsWith('query-batch'))![1]?.body));
    expect(body.queries).toHaveLength(1);expect(body.queries[0].filters.find((value:any)=>value.field==='crm_employee_ids').value).toBe('2');
    slow.resolve({ok:true,json:async()=>({rows:[row]})});
    expect((await single).values.total_customers).toBe(8);expect((await batch).map(value=>value.values.total_customers)).toEqual([8,9]);
    expect((client as any).summaryFlights.pending.size).toBe(0);
  });
  it('also shares a single scope whose batch was started first',async()=>{
    const slow=deferred<any>(),fetch=vi.fn(()=>slow.promise);vi.stubGlobal('fetch',fetch);const client=new CrmGatewayClient();
    const batch=client.summaries([scope]),single=client.summary({...scope,crmEmployeeIds:[...scope.crmEmployeeIds!]});
    await flush();expect(fetch).toHaveBeenCalledTimes(1);
    slow.resolve({ok:true,json:async()=>({results:[{rows:[row]}]})});
    expect((await batch)[0]).toEqual(await single);
  });
  it('never attaches a visible request to lower-priority reference work',async()=>{
    const fetch=vi.fn(async()=>({ok:true,json:async()=>({rows:[row]})}));vi.stubGlobal('fetch',fetch);const client=new CrmGatewayClient();
    await Promise.all([withCrmPriority('reference',()=>client.summary(scope)),client.summary(scope)]);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls.map((call:any)=>call[1].headers['x-workbench-query-priority']).sort()).toEqual(['interactive','reference']);
  });
  it('keeps brands, member ranges and binding-required reads separate',async()=>{
    const fetch=vi.fn(async()=>({ok:true,json:async()=>({rows:[row]})}));vi.stubGlobal('fetch',fetch);const client=new CrmGatewayClient();
    const results=await Promise.all([client.summary(scope),client.summary({...scope,brand:'ZHENYAN'}),client.summary({...scope,crmEmployeeIds:['2']}),client.summaries([{...scope,crmEmployeeIds:[],bindingRequired:true}])]);
    expect(fetch).toHaveBeenCalledTimes(3);expect((results[3] as any)[0].syncStatus).toBe('STALE');expect((results[3] as any)[0].values).toEqual({});
  });
  it('requeries completed or unavailable scopes and never caches CRM results',async()=>{
    const fetch=vi.fn().mockResolvedValueOnce({ok:false,status:503,json:async()=>({detail:'OPEN_PLATFORM_QUERY_DATA_NOT_READY'})}).mockResolvedValue({ok:true,json:async()=>({rows:[row]})});
    vi.stubGlobal('fetch',fetch);const client=new CrmGatewayClient();
    const failed=await client.summary(scope);expect(failed.syncStatus).toBe('STALE');expect(failed.values).toEqual({});
    expect((await client.summary(scope)).values.total_customers).toBe(8);await client.summary(scope);
    expect(fetch).toHaveBeenCalledTimes(3);expect((client as any).cache.size).toBe(0);expect((client as any).lastGood.size).toBe(0);
  });
  it('uses the light project path without changing the requested period or scope',async()=>{
    const value={gmv:12,deal_orders:1,dispatch_projects:[{name:'测试项目',dispatch_customers:2,share:100,deal_customers:1,deal_orders:1,gmv:12}]};
    const fetch=vi.fn(async(_url:string,_init?:RequestInit)=>({ok:true,json:async()=>value}));vi.stubGlobal('fetch',fetch);
    const result=await new CrmGatewayClient().dispatchProjects(scope);
    expect(fetch.mock.calls[0][0]).toBe('http://gateway.test/v1/dispatch-projects');
    expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toEqual({date_from:scope.startDate,date_to:scope.endDate,brand:'YEMEI',crm_employee_ids:scope.crmEmployeeIds});
    expect(result).toMatchObject(value);
  });
  it('rejects an incomplete project payload instead of substituting a zero or empty list',async()=>{
    const fetch=vi.fn(async()=>({ok:true,json:async()=>({gmv:12,dispatch_projects:[]})}));vi.stubGlobal('fetch',fetch);
    await expect(new CrmGatewayClient().dispatchProjects(scope)).rejects.toThrow('缺少必需字段');expect(fetch).toHaveBeenCalledTimes(1);
  });
});
