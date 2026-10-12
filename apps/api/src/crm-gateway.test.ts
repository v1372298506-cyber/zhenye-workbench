import { describe, expect, it, vi } from 'vitest';
import { buildGatewayQuery, CrmGatewayClient } from './crm-gateway';

describe('CRM gateway adapter', () => {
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
});
