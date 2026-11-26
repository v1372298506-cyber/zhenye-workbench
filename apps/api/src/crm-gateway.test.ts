import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildGatewayQuery, CrmGatewayClient, syncWarning } from './crm-gateway';

it.each([
  ['OPEN_PLATFORM_SEARCH_CUSTOMER_PERMISSION_REQUIRED','客户读取权限'],
  ['OPEN_PLATFORM_SEARCH_DISPATCH_ITEMS_PERMISSION_REQUIRED','派单明细读取权限'],
  ['OPEN_PLATFORM_SEARCH_DEAL_ITEMS_PERMISSION_REQUIRED','成交明细读取权限'],
  ['OPEN_PLATFORM_QUERY_RETIRED_ENDPOINT','内嵌明细'],
])('explains v14 unavailable data safely: %s',(code,reason)=>{
  expect(syncWarning(code)).toContain(reason);
});
import {withCrmPriority} from './crm-priority';

it.each([
  ['BUSY','统计查询繁忙'],['SOURCE_CONFLICT','冲突版本'],['SOURCE_UNAVAILABLE','统计数据源'],
  ['INVALID_RESPONSE','不符合约定'],['CONFLICT','核对不一致'],['ZERO_DENOMINATOR','分母为零'],
  ['SCOPE_CHANGED','关联发生变化'],['SCOPE_UNVERIFIED','未能再次确认'],
])('explains v17 statistics failure without treating unknown as zero: %s',(reason,text)=>{
  expect(syncWarning(`OPEN_PLATFORM_QUERY_STATS_${reason}`)).toContain(text);
  expect(syncWarning(`OPEN_PLATFORM_QUERY_STATS_${reason}`)).toContain('待确认');
});

describe('CRM gateway adapter', () => {
  it('accepts the documented count-only project shape without inventing a tenant',async()=>{
    vi.stubEnv('CRM_GATEWAY_READ_MODE','direct');vi.stubEnv('CRM_GATEWAY_URL','http://fixture.invalid');vi.stubEnv('CRM_GATEWAY_TOKEN','fixture-only');
    const projects=[{tenant_id:null,project_id:'1',name:'项目',dispatch_customers:2}];
    const fetchMock=vi.fn().mockResolvedValue({ok:true,json:async()=>({metric_source:'OPEN_PLATFORM_QUERY',dispatch_projects:projects})});vi.stubGlobal('fetch',fetchMock);
    const client=new CrmGatewayClient();
    expect(await client.dispatchProjectCounts({startDate:'2026-11-01',endDate:'2026-11-24',brand:'ZHENYAN'})).toEqual(projects);
    projects[0].dispatch_customers=null as any;
    await expect(client.dispatchProjectCounts({startDate:'2026-11-01',endDate:'2026-11-24',brand:'ZHENYAN'})).rejects.toThrow('INVALID_RESPONSE');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it('explains provider rate-limit cooldown without implying empty CRM data',()=>{
    expect(syncWarning('OPEN_PLATFORM_RATE_LIMITED')).toContain('冷却时间');
    expect(syncWarning('OPEN_PLATFORM_RATE_LIMITED')).toContain('不用 0 代替');
  });
  beforeEach(()=>vi.stubEnv('CRM_GATEWAY_READ_MODE','legacy-mirror'));
  afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});
  it('propagates internal priority and does not retry a full/expired queue',async()=>{
    vi.stubEnv('CRM_GATEWAY_READ_MODE','direct');vi.stubEnv('CRM_GATEWAY_MODE','gateway');vi.stubEnv('CRM_GATEWAY_URL','http://gateway.test');vi.stubEnv('CRM_GATEWAY_TOKEN','test-token');
    const fetchMock=vi.fn().mockResolvedValue({ok:false,status:503,json:async()=>({detail:'OPEN_PLATFORM_QUERY_QUEUE_TIMEOUT'})});vi.stubGlobal('fetch',fetchMock);
    const result=await withCrmPriority('reference',()=>new CrmGatewayClient().summary({date:'2026-10-14',crmEmployeeIds:['1'],bindingRequired:true}));
    expect(fetchMock).toHaveBeenCalledTimes(1);expect(fetchMock.mock.calls[0][1].headers['x-workbench-query-priority']).toBe('reference');
    expect(result.values).toEqual({});expect(result.syncStatus).toBe('STALE');expect(result.warning).toContain('排队等待超时');
  });
  it('keeps the core summary usable when the provider returns a partial metrics warning',async()=>{
    vi.stubEnv('CRM_GATEWAY_READ_MODE','direct');
    vi.stubEnv('CRM_GATEWAY_MODE','gateway');
    vi.stubEnv('CRM_GATEWAY_URL','http://gateway.test');
    vi.stubEnv('CRM_GATEWAY_TOKEN','fixture-only');
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,json:async()=>({rows:[{
      total_customers:12,valid_customers:9,dispatch_customers:5,deal_customers:1,deal_amount:3000,
      first_dispatch_customers:null,funnel_warning:'附加指标暂不可用：OPEN_PLATFORM_DATA_UNAVAILABLE',
    }]})}));
    const result=await new CrmGatewayClient().summary({date:'2026-11-25',brand:'ALL'});
    expect(result.syncStatus).toBe('SUCCESS');
    expect(result.warning).toBeUndefined();
    expect(result.funnelWarning).toContain('数据源暂时不可用');
    expect(result.values.gmv).toBe(3000);
    expect(result.values.first_dispatch_customers).toBeUndefined();
  });
  it('uses only whitelisted semantic measures', () => {
    expect(buildGatewayQuery({ month:'2026-08', crmEmployeeIds:['1836329200961851392'] })).toEqual({
      version:'1.0', dimensions:[],
      measures:['total_customers','valid_customers','dispatch_customers','new_customer_dispatch_customers','dispatch_organizations','deal_customers','deal_organizations','deal_amount'],
      filters:[{field:'month',op:'eq',value:'2026-08'},{field:'crm_employee_ids',op:'eq',value:'1836329200961851392'}],
      limit:1,
    });
  });
  it('returns deterministic mock metrics without credentials', async () => {
    process.env.CRM_GATEWAY_MODE='mock';
    const result=await new CrmGatewayClient().summary({month:'2026-08'},2);
    expect(result.values).toEqual({valid_leads:116,deal_customers:14,gmv:105360});
    expect(result.syncStatus).toBe('MOCK');
  });
  it('builds the exact validation range and includes the selected brand', () => {
    expect(buildGatewayQuery({startDate:'2026-08-01',endDate:'2026-08-25',brand:'YEMEI'}).filters).toEqual([
      {field:'date_from',op:'eq',value:'2026-08-01'},
      {field:'date_to',op:'eq',value:'2026-08-25'},
      {field:'brand',op:'eq',value:'YEMEI'},
    ]);
  });
  it('shares and caches concurrent CRM summary reads for five minutes', async () => {
    const originalFetch=globalThis.fetch,originalMode=process.env.CRM_GATEWAY_MODE,originalUrl=process.env.CRM_GATEWAY_URL,originalToken=process.env.CRM_GATEWAY_TOKEN;
    process.env.CRM_GATEWAY_MODE='gateway';process.env.CRM_GATEWAY_URL='http://gateway.test';process.env.CRM_GATEWAY_TOKEN='test-token';
    const fetchMock=vi.fn().mockResolvedValue({ok:true,json:async()=>({rows:[{total_customers:8,valid_customers:6,dispatch_customers:4,new_customer_dispatch_customers:2,deal_customers:1,deal_amount:1200}]})});
    globalThis.fetch=fetchMock as unknown as typeof fetch;
    try {
      const client=new CrmGatewayClient(),scope={month:'2026-08'};
      const [first,second]=await Promise.all([client.summary(scope),client.summary(scope)]);
      expect(first.values.total_customers).toBe(8);expect(first.values.new_customer_dispatch_customers).toBe(2);expect(second.values.total_customers).toBe(8);expect(fetchMock).toHaveBeenCalledTimes(1);
      await client.summary(scope);expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.fetch=originalFetch;
      process.env.CRM_GATEWAY_MODE=originalMode;process.env.CRM_GATEWAY_URL=originalUrl;process.env.CRM_GATEWAY_TOKEN=originalToken;
    }
  });
  it('retries a transient gateway 503 so a new weekly range is not rendered empty', async () => {
    const originalFetch=globalThis.fetch,originalMode=process.env.CRM_GATEWAY_MODE,originalUrl=process.env.CRM_GATEWAY_URL,originalToken=process.env.CRM_GATEWAY_TOKEN;
    process.env.CRM_GATEWAY_MODE='gateway';process.env.CRM_GATEWAY_URL='http://gateway.test';process.env.CRM_GATEWAY_TOKEN='test-token';
    const fetchMock=vi.fn()
      .mockResolvedValueOnce({ok:false,status:503,json:async()=>({detail:'OPEN_PLATFORM_DATA_UNAVAILABLE'})})
      .mockResolvedValueOnce({ok:true,json:async()=>({rows:[{total_customers:12,valid_customers:9,dispatch_customers:5,new_customer_dispatch_customers:3,deal_customers:1,deal_amount:3000}]})});
    globalThis.fetch=fetchMock as unknown as typeof fetch;
    try {
      const result=await new CrmGatewayClient().summary({startDate:'2026-10-01',endDate:'2026-10-11',brand:'ZHENYAN'});
      expect(result.syncStatus).toBe('SUCCESS');
      expect(result.values.total_customers).toBe(12);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      globalThis.fetch=originalFetch;
      process.env.CRM_GATEWAY_MODE=originalMode;process.env.CRM_GATEWAY_URL=originalUrl;process.env.CRM_GATEWAY_TOKEN=originalToken;
    }
  });
  it('does not replace an unavailable real CRM response with mock business data', async () => {
    const originalFetch=globalThis.fetch,originalMode=process.env.CRM_GATEWAY_MODE,originalUrl=process.env.CRM_GATEWAY_URL,originalToken=process.env.CRM_GATEWAY_TOKEN;
    process.env.CRM_GATEWAY_MODE='gateway';process.env.CRM_GATEWAY_URL='http://gateway.test';process.env.CRM_GATEWAY_TOKEN='test-token';
    globalThis.fetch=vi.fn().mockRejectedValue(new Error('gateway offline')) as unknown as typeof fetch;
    try {
      const result=await new CrmGatewayClient().summary({month:'2026-08'});
      expect(result.syncStatus).toBe('STALE');
      expect(result.source).toBe('CRM_GATEWAY');
      expect(result.values).toEqual({});
    } finally {
      globalThis.fetch=originalFetch;
      process.env.CRM_GATEWAY_MODE=originalMode;process.env.CRM_GATEWAY_URL=originalUrl;process.env.CRM_GATEWAY_TOKEN=originalToken;
    }
  });
  it('labels an in-progress CRM sync instead of exposing a raw 503', async () => {
    const originalFetch=globalThis.fetch,originalMode=process.env.CRM_GATEWAY_MODE,originalUrl=process.env.CRM_GATEWAY_URL,originalToken=process.env.CRM_GATEWAY_TOKEN;
    process.env.CRM_GATEWAY_MODE='gateway';process.env.CRM_GATEWAY_URL='http://gateway.test';process.env.CRM_GATEWAY_TOKEN='test-token';
    globalThis.fetch=vi.fn().mockResolvedValue({ok:false,status:503,json:async()=>({detail:'CRM_PRIORITY_SYNCING:dispatch_items'})}) as unknown as typeof fetch;
    try {
      const result=await new CrmGatewayClient().summary({month:'2026-09'});
      expect(result.syncStatus).toBe('STALE');
      expect(result.values).toEqual({});
      expect(result.warning).toBe('CRM 客户与派单已同步，正在同步派单项目；获客方向、项目结构与成交指标暂不展示。');
    } finally {
      globalThis.fetch=originalFetch;
      process.env.CRM_GATEWAY_MODE=originalMode;process.env.CRM_GATEWAY_URL=originalUrl;process.env.CRM_GATEWAY_TOKEN=originalToken;
    }
  });
  it('uses a human-facing message for an upstream data-source 503 in secondary reads', async () => {
    const originalFetch=globalThis.fetch,originalMode=process.env.CRM_GATEWAY_MODE,originalUrl=process.env.CRM_GATEWAY_URL,originalToken=process.env.CRM_GATEWAY_TOKEN;
    process.env.CRM_GATEWAY_MODE='gateway';process.env.CRM_GATEWAY_URL='http://gateway.test';process.env.CRM_GATEWAY_TOKEN='test-token';
    globalThis.fetch=vi.fn().mockResolvedValue({ok:false,status:503,json:async()=>({detail:'OPEN_PLATFORM_DATA_UNAVAILABLE'})}) as unknown as typeof fetch;
    try {
      await expect(new CrmGatewayClient().deepDive({month:'2026-09'})).rejects.toThrow('CRM 数据源暂时不可用，系统会自动重试；请稍后刷新查看。');
    } finally {
      globalThis.fetch=originalFetch;
      process.env.CRM_GATEWAY_MODE=originalMode;process.env.CRM_GATEWAY_URL=originalUrl;process.env.CRM_GATEWAY_TOKEN=originalToken;
    }
  });
  it('uses the compact history endpoint for historical values and labels an incomplete customer index', async () => {
    const originalFetch=globalThis.fetch,originalMode=process.env.CRM_GATEWAY_MODE,originalUrl=process.env.CRM_GATEWAY_URL,originalToken=process.env.CRM_GATEWAY_TOKEN;
    process.env.CRM_GATEWAY_MODE='gateway';process.env.CRM_GATEWAY_URL='http://gateway.test';process.env.CRM_GATEWAY_TOKEN='test-token';
    const fetchMock=vi.fn().mockResolvedValue({ok:false,status:503,json:async()=>({detail:'CRM_CUSTOMER_INDEX_SYNCING:customers'})});
    globalThis.fetch=fetchMock as unknown as typeof fetch;
    try {
      const result=await new CrmGatewayClient().historicalSummary({startDate:'2026-01-01',endDate:'2026-01-31',brand:'ZHENYAN'});
      expect(fetchMock.mock.calls[0]?.[0]).toBe('http://gateway.test/v1/historical-summary');
      expect(result.syncStatus).toBe('STALE');
      expect(result.values).toEqual({});
      expect(result.warning).toBe('CRM 正在建立客户渠道关联，用于准确归属跨月派单与成交；完成后会自动展示完整数据。');
    } finally {
      globalThis.fetch=originalFetch;
      process.env.CRM_GATEWAY_MODE=originalMode;process.env.CRM_GATEWAY_URL=originalUrl;process.env.CRM_GATEWAY_TOKEN=originalToken;
    }
  });
  it('queries 12 members across four dates with one batch and preserves brand scopes',async()=>{
    vi.stubEnv('CRM_GATEWAY_READ_MODE','direct');vi.stubEnv('CRM_GATEWAY_MODE','gateway');vi.stubEnv('CRM_GATEWAY_URL','http://gateway.test');vi.stubEnv('CRM_GATEWAY_TOKEN','test-token');
    const fetchMock=vi.fn(async(_url:string,init:RequestInit)=>{
      const body=JSON.parse(String(init.body));
      expect(body.queries).toHaveLength(48);
      expect(body.queries.every((item:any)=>item.filters.some((filter:any)=>filter.field==='brand'&&filter.value==='ZHENYAN'))).toBe(true);
      return {ok:true,json:async()=>({results:body.queries.map(()=>({rows:[{total_customers:8,valid_customers:6,dispatch_customers:4,deal_amount:1200}]}))})};
    });
    vi.stubGlobal('fetch',fetchMock);
    const scopes=Array.from({length:12},(_,member)=>Array.from({length:4},(_,day)=>({date:`2026-10-${10+day}`,brand:'ZHENYAN' as const,crmEmployeeIds:[String(1000+member)],bindingRequired:true}))).flat();
    const result=await new CrmGatewayClient().summaries(scopes);
    expect(fetchMock).toHaveBeenCalledTimes(1);expect(fetchMock.mock.calls[0][0]).toBe('http://gateway.test/v1/query-batch');
    expect(result).toHaveLength(48);expect(result.every(row=>row.values.valid_leads===6&&row.cacheTtlSeconds===0)).toBe(true);
  });
  it('shares an in-flight batch with reordered scopes but reads again after it finishes',async()=>{
    vi.stubEnv('CRM_GATEWAY_READ_MODE','direct');vi.stubEnv('CRM_GATEWAY_MODE','gateway');vi.stubEnv('CRM_GATEWAY_URL','http://gateway.test');vi.stubEnv('CRM_GATEWAY_TOKEN','test-token');
    const fetchMock=vi.fn(async(_url:string,init:RequestInit)=>({ok:true,json:async()=>({results:JSON.parse(String(init.body)).queries.map((query:any)=>({rows:[{total_customers:Number(query.filters.find((filter:any)=>filter.field==='crm_employee_ids').value),valid_customers:0,dispatch_customers:0,deal_amount:0}]}))})}));
    vi.stubGlobal('fetch',fetchMock);
    const client=new CrmGatewayClient(),a={date:'2026-10-13',crmEmployeeIds:['1']},b={date:'2026-10-13',crmEmployeeIds:['2']};
    const [first,second]=await Promise.all([client.summaries([a,b]),client.summaries([b,a])]);
    expect(first.map(row=>row.values.total_customers)).toEqual([1,2]);expect(second.map(row=>row.values.total_customers)).toEqual([2,1]);
    expect(fetchMock).toHaveBeenCalledTimes(1);await client.summaries([a,b]);expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it('keeps partial batch failures out of business zeroes and does not send unbound members',async()=>{
    vi.stubEnv('CRM_GATEWAY_READ_MODE','direct');vi.stubEnv('CRM_GATEWAY_MODE','gateway');vi.stubEnv('CRM_GATEWAY_URL','http://gateway.test');vi.stubEnv('CRM_GATEWAY_TOKEN','test-token');
    const fetchMock=vi.fn().mockResolvedValue({ok:true,json:async()=>({results:[{error:{status:503,detail:'OPEN_PLATFORM_QUERY_DATA_NOT_READY'}},{rows:[{total_customers:8,valid_customers:6,dispatch_customers:4,deal_amount:1200}]}]})});
    vi.stubGlobal('fetch',fetchMock);
    const result=await new CrmGatewayClient().summaries([{date:'2026-10-13',crmEmployeeIds:['1']},{date:'2026-10-13',crmEmployeeIds:['2']},{date:'2026-10-13',crmEmployeeIds:[],bindingRequired:true}]);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).queries).toHaveLength(2);
    expect(result[0].syncStatus).toBe('STALE');expect(result[0].values).toEqual({});expect(result[1].values.valid_leads).toBe(6);expect(result[2].warning).toContain('尚未绑定');expect(result[2].values).toEqual({});expect(result[2].syncStatus).toBe('STALE');
  });
  it('does not retry known missing capabilities, missing history, or timeouts',async()=>{
    vi.stubEnv('CRM_GATEWAY_READ_MODE','direct');vi.stubEnv('CRM_GATEWAY_MODE','gateway');vi.stubEnv('CRM_GATEWAY_URL','http://gateway.test');vi.stubEnv('CRM_GATEWAY_TOKEN','test-token');
    const fetchMock=vi.fn().mockResolvedValue({ok:false,status:503,json:async()=>({detail:'CRM_HISTORY_SYNCING'})});vi.stubGlobal('fetch',fetchMock);
    await new CrmGatewayClient().historicalSummary({startDate:'2009-01-01',endDate:'2026-09-30'});expect(fetchMock).toHaveBeenCalledTimes(1);
    fetchMock.mockClear().mockResolvedValue({ok:false,status:503,json:async()=>({detail:'OPEN_PLATFORM_QUERY_NOT_CONFIGURED'})});
    const missing=await new CrmGatewayClient().summary({month:'2026-10'});expect(fetchMock).toHaveBeenCalledTimes(1);expect(missing.warning).toContain('经营汇总查询');
    fetchMock.mockClear().mockRejectedValue(new DOMException('TIMEOUT','TimeoutError'));
    await new CrmGatewayClient().summary({month:'2026-10'});expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it('never reuses a saved CRM value when a subsequent direct read fails',async()=>{
    vi.stubEnv('CRM_GATEWAY_READ_MODE','direct');vi.stubEnv('CRM_GATEWAY_MODE','gateway');vi.stubEnv('CRM_GATEWAY_URL','http://gateway.test');vi.stubEnv('CRM_GATEWAY_TOKEN','test-token');
    const fetchMock=vi.fn().mockResolvedValueOnce({ok:true,json:async()=>({rows:[{total_customers:8,valid_customers:6,dispatch_customers:4,deal_amount:1200}]})}).mockResolvedValueOnce({ok:false,status:503,json:async()=>({detail:'OPEN_PLATFORM_QUERY_DATA_NOT_READY'})});vi.stubGlobal('fetch',fetchMock);
    const client=new CrmGatewayClient();expect((await client.summary({month:'2026-10'})).values.valid_leads).toBe(6);
    expect((await client.summary({month:'2026-10'})).values).toEqual({});expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it('loads historical member references in one query without a local history cutoff',async()=>{
    vi.stubEnv('CRM_GATEWAY_READ_MODE','direct');vi.stubEnv('CRM_GATEWAY_MODE','gateway');vi.stubEnv('CRM_GATEWAY_URL','http://gateway.test');vi.stubEnv('CRM_GATEWAY_TOKEN','test-token');
    const fetchMock=vi.fn(async(_url:string,init:RequestInit)=>({ok:true,json:async()=>({results:JSON.parse(String(init.body)).queries.map(()=>({rows:[{dispatch_customers:100,deal_customers:20,deal_orders:25,dispatch_deal_customers:20,deal_amount:50000}]}))})}));vi.stubGlobal('fetch',fetchMock);
    const result=await new CrmGatewayClient().historicalSummaries([{startDate:'2009-01-01',endDate:'2026-09-30',crmEmployeeIds:['1']},{startDate:'2024-01-01',endDate:'2026-09-30',crmEmployeeIds:['2']}]);
    expect(fetchMock.mock.calls[0][0]).toBe('http://gateway.test/v1/historical-summary-batch');expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body)).queries[0].filters[0].value).toBe('2009-01-01');expect(result[0].values.gmv).toBe(50000);expect(result[0].values).not.toHaveProperty('total_customers');
  });
});
