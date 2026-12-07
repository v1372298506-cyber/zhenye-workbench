import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {CrmGatewayClient,type GatewayScope} from './crm-gateway';
import {withCrmPriority} from './crm-priority';

const scope:GatewayScope={startDate:'2024-01-01',endDate:'2026-09-30',brand:'YEMEI',crmEmployeeIds:['9007199254740993123'],bindingRequired:true};
const row={first_dispatch_customers:4,dispatch_rate_basis:'first-dispatched-v2',total_customers:8,valid_customers:6,dispatch_customers:5,deal_amount:1234.56,deal_orders:3,dispatch_deal_customers:2,deal_customers:3};
const response=(rows:any[]=[row])=>({ok:true,json:async()=>({results:rows.map(value=>({rows:[value]}))})});
const flush=async()=>{for(let i=0;i<10;i++)await Promise.resolve();};
describe('typed consumer projections',()=>{
  beforeEach(()=>{vi.stubEnv('CRM_GATEWAY_READ_MODE','direct');vi.stubEnv('CRM_GATEWAY_MODE','gateway');vi.stubEnv('CRM_GATEWAY_URL','http://gateway.test');vi.stubEnv('CRM_GATEWAY_TOKEN','fixture-token');});
  afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});
  it('requests exactly the six progress facts with all original scope restrictions',async()=>{
    const fetch=vi.fn().mockResolvedValue(response());vi.stubGlobal('fetch',fetch);
    const [value]=await new CrmGatewayClient().memberProgressSummaries([scope]);
    expect(fetch.mock.calls[0][0]).toBe('http://gateway.test/v1/member-progress-batch');
    const query=JSON.parse(fetch.mock.calls[0][1].body).queries[0];
    expect(query.measures).toEqual(['total_customers','valid_customers','dispatch_customers','deal_amount','deal_orders','dispatch_deal_customers']);
    expect(query.filters).toContainEqual({field:'crm_employee_ids',op:'eq',value:scope.crmEmployeeIds![0]});
    expect(query.filters).toContainEqual({field:'date_from',op:'eq',value:scope.startDate});
    expect(query.filters).toContainEqual({field:'brand',op:'eq',value:'YEMEI'});
    expect(value.values).toEqual({total_customers:8,valid_leads:6,dispatch_customers:5,gmv:1234.56,deal_orders:3,dispatch_deal_customers:2,valid_rate:75,first_dispatch_customers:4,dispatch_rate:50,rate_total_customers:8});
    expect(value.values).not.toHaveProperty('deal_customers');
  });
  it('reads history from its own full start through the closed cutoff with only two facts',async()=>{
    const fetch=vi.fn().mockResolvedValue(response([{dispatch_customers:5,deal_amount:1234.56}]));vi.stubGlobal('fetch',fetch);
    const [value]=await withCrmPriority('reference',()=>new CrmGatewayClient().historicalValueSummaries([scope]));
    expect(fetch.mock.calls[0][0]).toBe('http://gateway.test/v1/historical-value-batch');
    expect(fetch.mock.calls[0][1].headers['x-workbench-query-priority']).toBe('reference');
    expect(JSON.parse(fetch.mock.calls[0][1].body).queries[0].measures).toEqual(['dispatch_customers','deal_amount']);
    expect(value.values).toEqual({dispatch_customers:5,gmv:1234.56});expect(value.cacheTtlSeconds).toBe(0);
  });
  it.each([{}, {dispatch_customers:null,deal_amount:2},{dispatch_customers:'5',deal_amount:2},{dispatch_customers:1.5,deal_amount:2},{dispatch_customers:5,deal_amount:-1},{dispatch_customers:5,deal_amount:1.234},{dispatch_customers:true,deal_amount:2}])('keeps unavailable projected facts unknown: %s',async invalid=>{
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(response([invalid])));
    const [value]=await new CrmGatewayClient().historicalValueSummaries([scope]);expect(value.syncStatus).toBe('STALE');expect(value.values).toEqual({});
  });
  it('preserves legitimate zeros and does not discard a successful sibling',async()=>{
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(response([{dispatch_customers:0,deal_amount:0},{dispatch_customers:3}])));
    const values=await new CrmGatewayClient().historicalValueSummaries([scope,{...scope,crmEmployeeIds:['2']}]);
    expect(values.filter(value=>value.syncStatus==='SUCCESS')).toHaveLength(1);expect(values.filter(value=>value.syncStatus==='STALE')[0].values).toEqual({});
    expect(values.find(value=>value.syncStatus==='SUCCESS')!.values).toEqual({dispatch_customers:0,gmv:0});
  });
  it('coalesces overlapping history reads only while pending and separates priorities',async()=>{
    let release!:(value:any)=>void;const fetch=vi.fn().mockImplementation(()=>new Promise(resolve=>{release=resolve;}));vi.stubGlobal('fetch',fetch);
    const client=new CrmGatewayClient(),first=client.historicalValueSummaries([scope]),joined=client.historicalValueSummaries([{...scope}]);
    await flush();expect(fetch).toHaveBeenCalledTimes(1);release(response());await Promise.all([first,joined]);
    fetch.mockResolvedValue(response());await client.historicalValueSummaries([scope]);expect(fetch).toHaveBeenCalledTimes(2);
    await Promise.all([withCrmPriority('reference',()=>client.historicalValueSummaries([scope])),client.historicalValueSummaries([scope])]);expect(fetch).toHaveBeenCalledTimes(4);
    expect((client as any).cache.size).toBe(0);expect((client as any).lastGood.size).toBe(0);
  });
  it('does not let projected history or progress satisfy a full summary',async()=>{
    const fetch=vi.fn().mockResolvedValue(response());vi.stubGlobal('fetch',fetch);const client=new CrmGatewayClient();
    await Promise.all([client.historicalValueSummaries([scope]),client.memberProgressSummaries([scope]),client.summaries([scope])]);
    expect(fetch).toHaveBeenCalledTimes(3);expect(new Set(fetch.mock.calls.map(([path])=>path)).size).toBe(3);
  });
  it('never widens an unbound member to the whole brand',async()=>{
    const fetch=vi.fn();vi.stubGlobal('fetch',fetch);
    const [value]=await new CrmGatewayClient().memberProgressSummaries([{...scope,crmEmployeeIds:[]}]);
    expect(fetch).not.toHaveBeenCalled();expect(value.syncStatus).toBe('STALE');expect(value.values).toEqual({});
  });
});

describe('fast member progress without the first-dispatch-rate scan',()=>{
  beforeEach(()=>{vi.stubEnv('CRM_GATEWAY_READ_MODE','direct');vi.stubEnv('CRM_GATEWAY_MODE','gateway');vi.stubEnv('CRM_GATEWAY_URL','http://gateway.test');vi.stubEnv('CRM_GATEWAY_TOKEN','fixture-token');});
  afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});
  it('uses the core projection and does not invent a first-dispatch rate',async()=>{
    const fetch=vi.fn().mockResolvedValue(response([{total_customers:8,valid_customers:6,dispatch_customers:5,deal_amount:1234.56,deal_orders:3,dispatch_deal_customers:2}]));vi.stubGlobal('fetch',fetch);
    const [value]=await new CrmGatewayClient().facts('member_progress_core',[scope]);
    expect(fetch.mock.calls[0][0]).toBe('http://gateway.test/v1/facts-batch/member_progress_core');
    expect(value.values).toMatchObject({total_customers:8,valid_leads:6,dispatch_customers:5,gmv:1234.56});
    expect(value.values.first_dispatch_customers).toBeUndefined();
  });
});
describe('fast sales summary',()=>{
  beforeEach(()=>{vi.stubEnv('CRM_GATEWAY_READ_MODE','direct');vi.stubEnv('CRM_GATEWAY_MODE','gateway');vi.stubEnv('CRM_GATEWAY_URL','http://gateway.test');vi.stubEnv('CRM_GATEWAY_TOKEN','fixture-token');});
  afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});
  it('reads only customer, order and amount aggregates',async()=>{
    const fetch=vi.fn().mockResolvedValue(response([{deal_customers:3,deal_amount:1234.56,deal_orders:3}]));vi.stubGlobal('fetch',fetch);
    const [value]=await new CrmGatewayClient().facts('sales_core',[scope]);
    expect(fetch.mock.calls[0][0]).toBe('http://gateway.test/v1/facts-batch/sales_core');
    expect(value.values).toEqual({deal_customers:3,gmv:1234.56,deal_orders:3});
  });
});
