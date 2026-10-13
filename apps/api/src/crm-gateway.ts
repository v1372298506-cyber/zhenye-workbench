import { performance } from 'node:perf_hooks';
import { currentRequestId, recordCrmCoalescedWait, recordCrmTiming } from './request-timing';

export type GatewayScope = { month?: string; date?: string; startDate?:string; endDate?:string; crmEmployeeIds?: string[]; bindingRequired?: boolean; brand?:'ALL'|'ZHENYAN'|'YEMEI' };

const gatewayHeaders = (token:string) => ({
  'content-type':'application/json', authorization:`Bearer ${token}`,
  ...(currentRequestId() ? { 'x-request-id':currentRequestId()! } : {}),
});

export type MetricSummary = {
  month: string;
  source: 'CRM_GATEWAY' | 'CRM_MOCK';
  syncStatus: 'SUCCESS' | 'STALE' | 'MOCK';
  syncedAt: string;
  /** The response may be safely reused until this time; it is not a new CRM query on every page visit. */
  cacheValidUntil?: string;
  cacheTtlSeconds?: number;
  /** OA 汇总接口开通后，四项首页指标会明确标识为 OA 同口径来源。 */
  metricSource?: 'OA_CHANNEL_SUMMARY' | 'WORKBENCH_DERIVED';
  /** CRM OA 返回的数据截点，区别于工作台本次读取时间。 */
  dataAsOf?: string;
  values: Record<string, number>;
  warning?: string;
};
export type CycleMetrics = {cycle_days?:number|null;cycle_samples?:number;cycle_buckets?:number[]};
export type DeepDiveProject = CycleMetrics & {name:string;dispatch_customers:number;share:number;deal_customers:number;deal_orders:number;gmv:number;focus?:'MAJOR'|'REGENERATIVE';children?:DeepDiveProject[]};
export type OrganizationTypeBreakdown = {id:string;name:string;path:string;dispatch_organizations:number;dispatch_customers:number;deal_organizations:number;deal_customers:number;gmv:number};
export type DeepDive = CycleMetrics & { deal_orders:number; deal_customers:number; deal_organizations:number; dispatch_organizations:number; gmv:number; average_order_value:number; new_customer_dispatch_customers:number; dispatch_projects:DeepDiveProject[]; deal_projects:Array<CycleMetrics & {name:string;deal_orders:number;deal_customers:number;gmv:number}>; organization_types:OrganizationTypeBreakdown[]; warning?:string; syncedAt?:string; cacheValidUntil?:string; cacheTtlSeconds?:number };
export type RecentDeal = { id:string; amount:number; createdAt:string; dealDate:string; organization:string; projects:string; cycleDays:number };
export type CrmEmployee = { crmEmployeeId:string; createdAt:string };

export function buildGatewayQuery(scope: GatewayScope) {
  const filters: Array<{ field: string; op: 'eq'; value: string }> = scope.startDate&&scope.endDate?[{field:'date_from',op:'eq',value:scope.startDate},{field:'date_to',op:'eq',value:scope.endDate}]:[{ field: scope.date ? 'date' : 'month', op: 'eq', value: scope.date ?? scope.month ?? '' }];
  if (scope.crmEmployeeIds?.length) filters.push({ field: 'crm_employee_ids', op: 'eq', value: scope.crmEmployeeIds.join(',') });
  if(scope.brand)filters.push({field:'brand',op:'eq',value:scope.brand});
  return {
    version: '1.0',
    dimensions: [],
    measures: ['total_customers', 'valid_customers', 'dispatch_customers', 'new_customer_dispatch_customers', 'dispatch_organizations', 'deal_customers', 'deal_organizations', 'deal_amount'],
    filters,
    limit: 1,
  };
}

const toNumber = (value: unknown) => Number.isFinite(Number(value)) ? Number(value) : 0;
export const syncWarning = (detail: string) => {
  const [code, object] = detail.split(':', 2);
  const priorityReason: Record<string,string> = {
    preparing: 'CRM 正在准备近期数据映射，当前暂不展示 CRM 指标。',
    customers: 'CRM 正在同步近期客户数据，客资、派单与成交指标暂不展示。',
    dispatches: 'CRM 客户数据已同步，正在同步派单数据；派单、成交与项目结构暂不展示。',
    dispatch_items: 'CRM 客户与派单已同步，正在同步派单项目；获客方向、项目结构与成交指标暂不展示。',
    deals: 'CRM 客户与派单数据已同步，正在同步成交数据；成交指标暂不展示。',
    deal_items: 'CRM 核心成交数据已同步，正在同步成交项目；项目结构与成交归因暂不展示。',
  };
  if (code === 'CRM_PRIORITY_SYNCING') return priorityReason[object] ?? 'CRM 正在同步近期数据，当前暂不展示 CRM 指标。';
  if (code === 'CRM_SYNC_PAUSED_RATE_LIMIT') return `CRM 接口限流，${priorityReason[object] ?? '当前数据同步已暂停'}；系统会按限流规则自动重试。`;
  if (code === 'CRM_CUSTOMER_INDEX_SYNCING') return 'CRM 正在建立客户渠道关联，用于准确归属跨月派单与成交；完成后会自动展示完整数据。';
  if (code === 'CRM_CUSTOMER_INDEX_PAUSED_RATE_LIMIT') return 'CRM 正在建立客户渠道关联时触发限流；系统会自动续传，当前不展示可能归属不完整的数据。';
  if (code === 'CRM_HISTORY_SYNCING') return '当前查询需要更早的 CRM 历史数据；近期看板不受影响，历史价值与成交周期暂不展示。';
  if (code === 'CRM_PRIORITY_SYNC_REQUIRED') return 'CRM 近期数据尚未完成首次同步，当前暂不展示 CRM 指标。';
  if (code === 'OPEN_PLATFORM_DATA_UNAVAILABLE' || detail === 'gateway status 503') return 'CRM 数据源暂时不可用，系统会自动重试；请稍后刷新查看。';
  if (code === 'OPEN_PLATFORM_ACCESS_DENIED') return 'CRM 开放平台尚未完成数据授权；请核对对象权限、服务器出口 IP 与数据范围。';
  if (code === 'OPEN_PLATFORM_UNREACHABLE' || code === 'OPEN_PLATFORM_SYNC_FAILED' || code === 'OPEN_PLATFORM_REFRESH_FAILED') return 'CRM 数据同步暂时不可用，系统会自动重试；请稍后刷新查看。';
  return `数据网关暂不可用：${detail}`;
};
const gatewayFailure = async (response: Response) => {
  const payload = await response.json().catch(() => null) as {detail?:unknown}|null;
  return typeof payload?.detail === 'string' ? payload.detail : `gateway status ${response.status}`;
};

/**
 * The gateway serves a local CRM mirror.  During a short SQLite write window or
 * an upstream transient failure it can briefly reply 503, while the following
 * request succeeds.  A dashboard must not turn that momentary blip into an
 * empty weekly report.  Retrying is deliberately small and only covers
 * recoverable transport/status failures; an unavailable source still returns
 * the existing explicit stale state rather than invented numbers.
 */
const retryGatewayRead = async <T>(read:()=>Promise<T>, attempts=3):Promise<T> => {
  let lastError: unknown;
  for(let attempt=0;attempt<attempts;attempt++){
    try{return await read();}
    catch(error){
      lastError=error;
      if(attempt===attempts-1) break;
      await new Promise((resolve)=>setTimeout(resolve, 250*(attempt+1)));
    }
  }
  throw lastError;
};

export class CrmGatewayClient {
  private lastGood = new Map<string, MetricSummary>();
  private cache = new Map<string,{expiresAt:number;cachedAt:string;value:unknown}>();
  private inFlight = new Map<string,Promise<unknown>>();
  private readonly metricCacheMs = Math.max(30_000,Number(process.env.CRM_GATEWAY_CACHE_TTL_MS??300_000));
  private readonly employeeCacheMs = Math.max(60_000,Number(process.env.CRM_EMPLOYEE_CACHE_TTL_MS??86_400_000));

  private async cached<T>(key:string,ttlMs:number,load:()=>Promise<T>):Promise<T>{
    const now=Date.now(),cached=this.cache.get(key);
    const operation=key.split(':',1)[0]||'crm';
    if(cached&&cached.expiresAt>now){recordCrmTiming(operation,'hit');return cached.value as T;}
    const ongoing=this.inFlight.get(key);if(ongoing){const startedAt=performance.now();recordCrmTiming(operation,'coalesced');try{return await ongoing as Promise<T>;}finally{recordCrmCoalescedWait(operation,performance.now()-startedAt);}}
    const startedAt=performance.now();
    const request=load().then((value)=>{const now=Date.now();this.cache.set(key,{value,expiresAt:now+ttlMs,cachedAt:new Date(now).toISOString()});recordCrmTiming(operation,'miss',performance.now()-startedAt);return value;},(error)=>{recordCrmTiming(operation,'miss',performance.now()-startedAt,true);throw error;}).finally(()=>this.inFlight.delete(key));
    this.inFlight.set(key,request);return request;
  }

  async health() {
    const started=Date.now();const url=process.env.CRM_GATEWAY_URL;
    if((process.env.CRM_GATEWAY_MODE??'mock')!=='gateway')return {status:'MOCK' as const,latencyMs:0,checkedAt:new Date().toISOString()};
    if(!url)return {status:'UNCONFIGURED' as const,latencyMs:0,checkedAt:new Date().toISOString()};
    try{const response=await fetch(`${url.replace(/\/$/,'')}/health`,{signal:AbortSignal.timeout(3000)});const payload=await response.json().catch(()=>null) as {status?:string}|null;return {status:payload?.status==='unconfigured'?'UNCONFIGURED' as const:response.ok?'HEALTHY' as const:'UNHEALTHY' as const,latencyMs:Date.now()-started,checkedAt:new Date().toISOString()};}catch{return {status:'UNHEALTHY' as const,latencyMs:Date.now()-started,checkedAt:new Date().toISOString()};}
  }

  async summary(scope: GatewayScope, mockSeed = 1, requestedCacheMs = this.metricCacheMs): Promise<MetricSummary> {
    const period=scope.startDate&&scope.endDate?`${scope.startDate}~${scope.endDate}`:scope.date??scope.month??'';
    const cacheMs=Math.max(this.metricCacheMs,requestedCacheMs);
    const mode = process.env.CRM_GATEWAY_MODE ?? 'mock';
    const key = JSON.stringify(scope);
    if (mode !== 'gateway') return this.mock(period, mockSeed);
    if (scope.bindingRequired && !scope.crmEmployeeIds?.length) {
      return { month:period, source:'CRM_GATEWAY', syncStatus:'SUCCESS', syncedAt:new Date().toISOString(), cacheTtlSeconds:0, values:{ total_customers:0, valid_leads:0, dispatch_customers:0, new_customer_dispatch_customers:0, valid_rate:0, dispatch_rate:0, deal_customers:0, gmv:0 }, warning:'尚未绑定 CRM 员工ID' };
    }

    const url = process.env.CRM_GATEWAY_URL;
    const token = process.env.CRM_GATEWAY_TOKEN;
    if (!url || !token) return this.staleOrMock(key, period, mockSeed, '数据网关尚未配置');

    try {
      return await this.cached(`summary:${key}`,cacheMs,async()=>{
      const response = await retryGatewayRead(()=>fetch(`${url.replace(/\/$/, '')}/v1/query`, {
        method: 'POST',
        headers: gatewayHeaders(token),
        body: JSON.stringify(buildGatewayQuery(scope)),
        signal: AbortSignal.timeout(Number(process.env.CRM_GATEWAY_TIMEOUT_MS ?? 8000)),
      }).then(async(response)=>{
        if (!response.ok) throw new Error(await gatewayFailure(response));
        return response;
      }));
      const payload = await response.json() as { rows?: Array<Record<string, unknown>> };
      const row = payload.rows?.[0] ?? {};
      const total = toNumber(row.total_customers);
      const valid = toNumber(row.valid_customers);
      const dispatched = toNumber(row.dispatch_customers);
      const result: MetricSummary = {
        month: period,
        source: 'CRM_GATEWAY',
        syncStatus: 'SUCCESS',
        syncedAt: new Date().toISOString(),
        cacheValidUntil: new Date(Date.now()+cacheMs).toISOString(),
        cacheTtlSeconds: Math.round(cacheMs/1000),
        metricSource: row.metric_source === 'OA_CHANNEL_SUMMARY' ? 'OA_CHANNEL_SUMMARY' : 'WORKBENCH_DERIVED',
        dataAsOf: typeof row.data_as_of === 'string' ? row.data_as_of : undefined,
        values: {
          total_customers: total,
          valid_leads: valid,
          dispatch_customers: dispatched,
          new_customer_dispatch_customers: toNumber(row.new_customer_dispatch_customers),
          dispatch_organizations: toNumber(row.dispatch_organizations),
          valid_rate: total ? Math.round(valid / total * 10_000) / 100 : 0,
          dispatch_rate: total ? Math.round(dispatched / total * 10_000) / 100 : 0,
          deal_customers: toNumber(row.deal_customers),
          deal_organizations: toNumber(row.deal_organizations),
          ...(row.deal_orders !== undefined ? {deal_orders:toNumber(row.deal_orders)} : {}),
          ...(row.dispatch_deal_customers !== undefined ? {dispatch_deal_customers:toNumber(row.dispatch_deal_customers)} : {}),
          gmv: toNumber(row.deal_amount),
        },
        warning: typeof row.warning === 'string' ? row.warning : undefined,
      };
      this.lastGood.set(key, result);
      return result;
      });
    } catch (error) {
      return this.staleOrMock(key, period, mockSeed, syncWarning(error instanceof Error ? error.message : 'unknown error'));
    }
  }

  async historicalSummary(scope: Required<Pick<GatewayScope,'startDate'|'endDate'>> & GatewayScope, mockSeed = 1): Promise<MetricSummary> {
    const period=`${scope.startDate}~${scope.endDate}`;
    const key=`historical-summary:${JSON.stringify(scope)}`;
    const mode=process.env.CRM_GATEWAY_MODE??'mock';
    if(mode!=='gateway')return this.mock(period,mockSeed);
    if(scope.bindingRequired&&!scope.crmEmployeeIds?.length)return {month:period,source:'CRM_GATEWAY',syncStatus:'SUCCESS',syncedAt:new Date().toISOString(),cacheTtlSeconds:0,values:{},warning:'尚未绑定 CRM 员工ID'};
    const url=process.env.CRM_GATEWAY_URL,token=process.env.CRM_GATEWAY_TOKEN;
    if(!url||!token)return this.staleOrMock(key,period,mockSeed,'数据网关尚未配置');
    try{return await this.cached(key,86_400_000,async()=>{
      const response=await retryGatewayRead(()=>fetch(`${url.replace(/\/$/,'')}/v1/historical-summary`,{method:'POST',headers:gatewayHeaders(token),body:JSON.stringify({date_from:scope.startDate,date_to:scope.endDate,brand:scope.brand??'ZHENYAN',crm_employee_ids:scope.crmEmployeeIds??[]}),signal:AbortSignal.timeout(Math.max(20_000,Number(process.env.CRM_GATEWAY_TIMEOUT_MS??20_000)))}).then(async(response)=>{if(!response.ok)throw new Error(await gatewayFailure(response));return response;}));
      const payload=await response.json() as {rows?:Array<Record<string,unknown>>};const row=payload.rows?.[0]??{};
      const result:MetricSummary={month:period,source:'CRM_GATEWAY',syncStatus:'SUCCESS',syncedAt:new Date().toISOString(),cacheValidUntil:new Date(Date.now()+86_400_000).toISOString(),cacheTtlSeconds:86_400,values:{dispatch_customers:toNumber(row.dispatch_customers),deal_customers:toNumber(row.deal_customers),deal_orders:toNumber(row.deal_orders),dispatch_deal_customers:toNumber(row.dispatch_deal_customers),gmv:toNumber(row.deal_amount)},warning:typeof row.warning==='string'?row.warning:undefined};
      this.lastGood.set(key,result);return result;
    });}catch(error){return this.staleOrMock(key,period,mockSeed,syncWarning(error instanceof Error?error.message:'unknown error'));}
  }

  async deepDive(scope: GatewayScope): Promise<DeepDive> {
    const empty={deal_orders:0,deal_customers:0,deal_organizations:0,dispatch_organizations:0,gmv:0,average_order_value:0,new_customer_dispatch_customers:0,dispatch_projects:[],deal_projects:[],organization_types:[]};
    const url=process.env.CRM_GATEWAY_URL;const token=process.env.CRM_GATEWAY_TOKEN;
    if((scope.bindingRequired&&!scope.crmEmployeeIds?.length)||!url||!token)return empty;
    // 项目归因与历史派单价值需要扫描较长周期；不要被首页摘要的短超时提前中断。
    const key=`deep-dive:${JSON.stringify(scope)}`;const value=await this.cached(key,this.metricCacheMs,async()=>{const response=await retryGatewayRead(()=>fetch(`${url.replace(/\/$/,'')}/v1/deep-dive`,{method:'POST',headers:gatewayHeaders(token),body:JSON.stringify({month:scope.month,date:scope.date,date_from:scope.startDate,date_to:scope.endDate,brand:scope.brand??'ZHENYAN',crm_employee_ids:scope.crmEmployeeIds??[]}),signal:AbortSignal.timeout(Math.max(20_000,Number(process.env.CRM_GATEWAY_TIMEOUT_MS??20_000)))}).then(async(response)=>{if(!response.ok)throw new Error(syncWarning(await gatewayFailure(response)));return response;}));return response.json() as Promise<DeepDive>;});const cached=this.cache.get(key);return {...value,syncedAt:cached?.cachedAt??new Date().toISOString(),cacheValidUntil:cached?new Date(cached.expiresAt).toISOString():undefined,cacheTtlSeconds:this.metricCacheMs/1000};
  }

  async recentDeals(scope:GatewayScope):Promise<RecentDeal[]> {
    const url=process.env.CRM_GATEWAY_URL;const token=process.env.CRM_GATEWAY_TOKEN;
    if((scope.bindingRequired&&!scope.crmEmployeeIds?.length)||!url||!token)return [];
    const key=`recent-deals:${JSON.stringify(scope)}`;return this.cached(key,this.metricCacheMs,async()=>{const response=await fetch(`${url.replace(/\/$/,'')}/v1/recent-deals`,{method:'POST',headers:gatewayHeaders(token),body:JSON.stringify({month:scope.month,brand:scope.brand??'ZHENYAN',crm_employee_ids:scope.crmEmployeeIds??[],limit:8}),signal:AbortSignal.timeout(Number(process.env.CRM_GATEWAY_TIMEOUT_MS??20000))});if(!response.ok)throw new Error(syncWarning(await gatewayFailure(response)));const payload=await response.json() as {deals?:RecentDeal[]};return payload.deals??[];});
  }

  async employees(crmEmployeeIds:string[]):Promise<CrmEmployee[]> {
    const url=process.env.CRM_GATEWAY_URL;const token=process.env.CRM_GATEWAY_TOKEN;if(!crmEmployeeIds.length||!url||!token||(process.env.CRM_GATEWAY_MODE??'mock')!=='gateway')return [];
    const ids=[...new Set(crmEmployeeIds)].sort();return this.cached(`employees:${ids.join(',')}`,this.employeeCacheMs,async()=>{const response=await fetch(`${url.replace(/\/$/,'')}/v1/employees`,{method:'POST',headers:gatewayHeaders(token),body:JSON.stringify({crm_employee_ids:ids}),signal:AbortSignal.timeout(Number(process.env.CRM_GATEWAY_TIMEOUT_MS??8000))});if(!response.ok)throw new Error(syncWarning(await gatewayFailure(response)));const payload=await response.json() as {employees?:Array<{crm_employee_id:string;created_at:string}>};return (payload.employees??[]).map((item)=>({crmEmployeeId:item.crm_employee_id,createdAt:item.created_at}));});
  }

  private staleOrMock(key: string, month: string, seed: number, warning: string): MetricSummary {
    const cached = this.lastGood.get(key);
    // In real gateway mode a failed query must never turn into invented zeroes or mock business data.
    // A last successful response is explicitly marked stale; otherwise callers receive no metric values.
    return cached ? { ...cached, syncStatus: 'STALE', warning } : { month, source:'CRM_GATEWAY', syncStatus:'STALE', syncedAt:new Date().toISOString(), cacheTtlSeconds:0, values:{}, warning };
  }

  private mock(month: string, seed: number): MetricSummary {
    return {
      month,
      source: 'CRM_MOCK',
      syncStatus: 'MOCK',
      syncedAt: new Date(Date.now() - 3 * 60_000).toISOString(),
      cacheTtlSeconds: 0,
      values: { valid_leads: 58 * seed, deal_customers: 7 * seed, gmv: 52680 * seed },
    };
  }
}
