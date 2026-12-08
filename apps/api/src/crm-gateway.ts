import { dispatchRateFacts, funnelFacts } from './dispatch-rate';
import { performance } from 'node:perf_hooks';
import { currentRequestId, recordCrmCoalescedWait, recordCrmTiming } from './request-timing';
import { crmPriority } from './crm-priority';
import { InFlightScopeReads } from './crm-summary-flight';
import { summaryScopeKey } from './crm-scope-key';
import {currentQuerySignal,queryCheckpoint} from './query-lifecycle';
import {gatewayReadFetch} from './gateway-read-fetch';
import type {DispatchCityCounts} from './dispatch-city-coverage';

export type GatewayScope = { month?: string; date?: string; startDate?:string; endDate?:string; crmEmployeeIds?: string[]; bindingRequired?: boolean; allowCurrentSnapshot?: boolean; brand?:'ALL'|'ZHENYAN'|'YEMEI' };
type GatewayCycle = {cycle_days?:number|null;cycle_samples?:number|null};
type GatewayCycleRow = GatewayCycle & {metric_source?:string;cycle_projects?:Array<GatewayCycle&{name:string}>};
export type ProjectCycle = {name:string;days:number|null;samples:number|null};
const validatedCycle = ({cycle_days:days,cycle_samples:samples}:GatewayCycle) => {
  if(typeof samples!=='number'||!Number.isSafeInteger(samples)||samples<0)return null;
  if(samples===0)return days===null?{days,samples}:null;
  return typeof days==='number'&&Number.isFinite(days)&&days>=0?{days,samples}:null;
};
export const directCrmQueries = () => (process.env.CRM_GATEWAY_READ_MODE ?? 'direct') !== 'legacy-mirror';
const scopeKey = (scope:GatewayScope) => JSON.stringify({month:scope.month,date:scope.date,startDate:scope.startDate,endDate:scope.endDate,brand:scope.brand??'ZHENYAN',crmEmployeeIds:[...new Set(scope.crmEmployeeIds??[])].sort(),bindingRequired:!!scope.bindingRequired,allowCurrentSnapshot:!!scope.allowCurrentSnapshot});
const periodFor = (scope:GatewayScope) => scope.startDate&&scope.endDate?`${scope.startDate}~${scope.endDate}`:scope.date??scope.month??'';
// Finish the latest daily scopes before spending the request budget on older days.
const orderDispatchScopes=(first:GatewayScope,second:GatewayScope)=>
  (second.date??second.startDate??'').localeCompare(first.date??first.startDate??'');
const measuredScopeFlights=(operation:string,orderScopes?:typeof orderDispatchScopes)=>new InFlightScopeReads<GatewayScope,MetricSummary>(promise=>{
  const started=performance.now();recordCrmTiming(operation,'coalesced');
  return promise.finally(()=>recordCrmCoalescedWait(operation,performance.now()-started));
},{windowMs:()=>currentQuerySignal()?20:0,orderScopes});
const gatewayReadTimeout = () => Number(directCrmQueries()?process.env.CRM_DIRECT_TIMEOUT_MS??50000:process.env.CRM_GATEWAY_TIMEOUT_MS??8000);

const gatewayHeaders = (token:string) => ({
  'content-type':'application/json', authorization:`Bearer ${token}`,
  'x-workbench-query-priority':crmPriority(),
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
  metricSource?: 'OA_CHANNEL_SUMMARY' | 'WORKBENCH_DERIVED' | 'OPEN_PLATFORM_QUERY';
  /** CRM OA 返回的数据截点，区别于工作台本次读取时间。 */
  dataAsOf?: string;
  currentSnapshot?: boolean;
  values: Record<string, number>;
  warning?: string;
  funnelWarning?: string;
};
export type MemberProgressMetric='total_customers'|'valid_leads'|'dispatch_customers'|'gmv'|'deal_orders'|'dispatch_deal_customers'|'valid_rate'|'dispatch_rate'|'first_dispatch_customers';
export type MemberProgressSummary=Omit<MetricSummary,'values'>&{values:Partial<Record<MemberProgressMetric,number>>};
export type HistoricalValueSummary=Omit<MetricSummary,'values'>&{values:Partial<Record<'dispatch_customers'|'gmv',number>>};
type SummaryProfile='comparison'|'customer_quality'|'deal_filing_breakdown'|'dispatch_goal'|'member_progress'|'member_progress_core'|'member_progress_rate'|'summary_core'|'sales_core'|'historical_value'|'customer_count'|'management'|'performance'|'ranking'|'trend'|'weekly_report'|'weekly_month';
const dealFilingFields = {same_month_filed_deal_amount:'sameMonthFiledGmv',other_month_filed_deal_amount:'otherMonthFiledGmv'} as const;
export const customerQualityStars=['first_dispatch_quality_1_customers','first_dispatch_quality_2_customers','first_dispatch_quality_3_customers','first_dispatch_quality_4_customers'] as const;
export const customerQualityTotal='first_dispatch_quality_total_customers';
const qualityFields=Object.fromEntries([...customerQualityStars,customerQualityTotal].map(field=>[field,field]));
const weeklyReportFields={total_customers:'total_customers',valid_customers:'valid_leads',dispatch_customers:'dispatch_customers',
  deal_customers:'deal_customers',deal_amount:'gmv',deal_orders:'deal_orders',dispatch_deal_customers:'dispatch_deal_customers'} as const;
const funnelProfiles=new Set<SummaryProfile>(['comparison','weekly_report']);
const firstDispatchProfiles=new Set<SummaryProfile>(['comparison','member_progress','ranking','trend','management','weekly_report','weekly_month']);
const projectedFields={customer_quality:qualityFields,comparison:{total_customers:'total_customers',valid_customers:'valid_leads',dispatch_customers:'dispatch_customers',deal_customers:'deal_customers',deal_amount:'gmv',deal_orders:'deal_orders'},deal_filing_breakdown:dealFilingFields,dispatch_goal:{first_dispatch_customers:'first_dispatch_customers'},
  weekly_report:weeklyReportFields,weekly_month:{deal_amount:'gmv'},
  member_progress_rate:{first_dispatch_customers:'first_dispatch_customers',dispatch_rate_total_customers:'rate_total_customers'},
  member_progress:{total_customers:'total_customers',valid_customers:'valid_leads',dispatch_customers:'dispatch_customers',deal_amount:'gmv',deal_orders:'deal_orders',dispatch_deal_customers:'dispatch_deal_customers'},member_progress_core:{total_customers:'total_customers',valid_customers:'valid_leads',dispatch_customers:'dispatch_customers',deal_amount:'gmv',deal_orders:'deal_orders',dispatch_deal_customers:'dispatch_deal_customers'},summary_core:{total_customers:'total_customers',valid_customers:'valid_leads',dispatch_customers:'dispatch_customers',new_customer_dispatch_customers:'new_customer_dispatch_customers',dispatch_organizations:'dispatch_organizations',deal_customers:'deal_customers',deal_amount:'gmv',deal_orders:'deal_orders',deal_organizations:'deal_organizations',dispatch_deal_customers:'dispatch_deal_customers'},sales_core:{deal_customers:'deal_customers',deal_amount:'gmv',deal_orders:'deal_orders'},historical_value:{dispatch_customers:'dispatch_customers',deal_amount:'gmv'},customer_count:{total_customers:'total_customers'},management:{total_customers:'total_customers',valid_customers:'valid_leads',dispatch_customers:'dispatch_customers'},performance:{valid_customers:'valid_leads',dispatch_customers:'dispatch_customers',deal_amount:'gmv'},ranking:{total_customers:'total_customers',valid_customers:'valid_leads',dispatch_customers:'dispatch_customers',deal_customers:'deal_customers',deal_amount:'gmv'},trend:{total_customers:'total_customers',valid_customers:'valid_leads',dispatch_customers:'dispatch_customers',deal_customers:'deal_customers',deal_amount:'gmv',dispatch_deal_customers:'dispatch_deal_customers'}} as const;
export type CycleMetrics = {cycle_days?:number|null;cycle_samples?:number;cycle_buckets?:number[]};
export type DeepDiveProject = CycleMetrics & {name:string;dispatch_customers:number;share:number;deal_customers:number;deal_orders:number;gmv:number;focus?:'MAJOR'|'REGENERATIVE';children?:DeepDiveProject[]};
export type OrganizationTypeBreakdown = {id:string;name:string;path:string;dispatch_organizations:number;dispatch_customers:number;deal_organizations:number;deal_customers:number;gmv:number};
export type DeepDive = CycleMetrics & { deal_orders:number; deal_customers:number; deal_organizations:number; dispatch_organizations:number; gmv:number; average_order_value:number; new_customer_dispatch_customers:number; dispatch_projects:DeepDiveProject[]; deal_projects:Array<CycleMetrics & {name:string;deal_orders:number;deal_customers:number;gmv:number}>; organization_types:OrganizationTypeBreakdown[]; warning?:string; syncedAt?:string; cacheValidUntil?:string; cacheTtlSeconds?:number };
type DispatchProjectSummary=Pick<DeepDive,'deal_orders'|'gmv'|'dispatch_projects'|'warning'|'syncedAt'|'cacheValidUntil'|'cacheTtlSeconds'>;
type DispatchProjectCount = {project_id:string|null;tenant_id:string|null;name:string;dispatch_customers:number};
const dispatchProjectRows = (body:any): DispatchProjectCount[] | null =>
  body?.metric_source==='OPEN_PLATFORM_QUERY'&&Array.isArray(body.dispatch_projects)&&body.dispatch_projects.every((row:any)=>
    row&&typeof row.name==='string'&&row.name.trim()&&(row.tenant_id===null||typeof row.tenant_id==='string')
    &&(row.project_id===null||typeof row.project_id==='string'&&/^[1-9]\d*$/.test(row.project_id))
    &&Number.isSafeInteger(row.dispatch_customers)&&row.dispatch_customers>=0) ? body.dispatch_projects : null;

const dispatchCityRows = (body:Partial<DispatchCityCounts>|null|undefined):DispatchCityCounts|null => {
  const count=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0;
  if(!body||!Array.isArray(body.cities)||body.cities.length>373
    || !(body.total_dispatch_customers===null||count(body.total_dispatch_customers))
    || !body.cities.every(row=>row&&typeof row.city_name==='string'&&row.city_name.trim()
      && (row.unresolved===true ? row.city_code===null && row.city_name==='城市待确认'
        : row.unresolved===false && typeof row.city_code==='string' && /^[1-9]\d{5}$/.test(row.city_code))
      && count(row.dispatch_customers))
    || new Set(body.cities.map(row=>row.city_code)).size!==body.cities.length) return null;
  return {cities:body.cities,total_dispatch_customers:body.total_dispatch_customers};
};
const dispatchCityScope=(scope:GatewayScope)=>({date_from:scope.startDate,date_to:scope.endDate,
  brand:scope.brand??'ZHENYAN',crm_employee_ids:scope.crmEmployeeIds??[]});

export type RecentDeal = { id:string; amount:number; createdAt:string; dealDate:string; organization:string; projects:string; cycleDays:number };
export type CrmEmployee = { crmEmployeeId:string; createdAt:string };

export function buildGatewayQuery(scope: GatewayScope) {
  const filters: Array<{ field: string; op: 'eq'; value: string }> = scope.startDate&&scope.endDate?[{field:'date_from',op:'eq',value:scope.startDate},{field:'date_to',op:'eq',value:scope.endDate}]:[{ field: scope.date ? 'date' : 'month', op: 'eq', value: scope.date ?? scope.month ?? '' }];
  if (scope.crmEmployeeIds?.length) filters.push({ field: 'crm_employee_ids', op: 'eq', value: scope.crmEmployeeIds.join(',') });
  if(scope.brand)filters.push({field:'brand',op:'eq',value:scope.brand});
  return {
    version: '1.0',
    ...(scope.allowCurrentSnapshot ? {allow_current_snapshot:true} : {}),
    dimensions: [],
    measures: ['total_customers', 'valid_customers', 'dispatch_customers', 'new_customer_dispatch_customers', 'dispatch_organizations', 'deal_customers', 'deal_organizations', 'deal_amount'],
    filters,
    limit: 1,
  };
}

const toNumber = (value: unknown) => Number.isFinite(Number(value)) ? Number(value) : 0;
export const syncWarning = (detail: string) => {
  const [code, object] = detail.split(':', 2);
  const statisticsReasons:Record<string,string>={
    CLASSIFICATION_UNKNOWN:'来源或分类无法判定',SOURCE_CONFLICT:'数据源存在冲突版本',
    SOURCE_NOT_READY:'统计来源尚未就绪',SOURCE_UNAVAILABLE:'统计数据源暂时不可用',
    CONTRACT_NOT_VERIFIED:'当前统计口径或来源组合尚未核定',DEPENDENCY_UNAVAILABLE:'依赖指标暂不可用',
    ZERO_DENOMINATOR:'统计分母为零，无法计算',ATTRIBUTION_INCOMPLETE:'渠道归属资料不完整',SOURCE_VALUE_INVALID:'统计金额或数值异常',
    INVALID_RESPONSE:'统计结果缺字段、时间范围或格式不符合约定',CONFLICT:'统计人数与明细核对不一致',
    SCOPE_CHANGED:'查询期间员工或品牌渠道关联发生变化，请刷新后重试',SCOPE_UNVERIFIED:'统计返回后未能再次确认员工与品牌渠道范围',
  };
  if(code==='OPEN_PLATFORM_QUERY_ANALYTICS_SCOPE_LIMIT')return '当前渠道过多且无法安全合并为分类范围，请联系接口方核对聚合范围限制；未简单相加去重人数。';
  if(code==='OPEN_PLATFORM_QUERY_STATS_BUSY')return '开放平台统计查询繁忙，请稍后重试；不会将此次繁忙当作全站五分钟限流，当前数值待确认。';
  if(code.startsWith('OPEN_PLATFORM_QUERY_STATS_'))return `开放平台${statisticsReasons[code.slice('OPEN_PLATFORM_QUERY_STATS_'.length)]??'统计暂不可用'}；当前数值待确认，不用 0 代替。`;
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
  if (code === 'OPEN_PLATFORM_QUERY_NOT_CONFIGURED' || code === 'OPEN_PLATFORM_QUERY_REQUIRED') return '开放平台实时查询接口尚未配置；需要平台提供经营汇总查询能力。';
  if (code === 'OPEN_PLATFORM_QUERY_INVALID_RESPONSE') return '开放平台查询结果缺少必需字段或格式不完整，请联系接口方核对。';
  if (code === 'OPEN_PLATFORM_QUERY_HISTORY_NOT_AVAILABLE') return '开放平台未覆盖请求的历史范围，请由平台补充历史查询能力。';
  if (code === 'OPEN_PLATFORM_QUERY_OPERATION_NOT_SUPPORTED' || code === 'OPEN_PLATFORM_HTTP_404' || code === 'OPEN_PLATFORM_HTTP_501') return '开放平台尚未提供当前查询能力，请联系接口方补充。';
  if (code === 'OPEN_PLATFORM_QUERY_EMPLOYEE_SCOPE_UNVERIFIED') return '本次未完成 CRM 员工授权核对，请单独刷新该团队的数据。';
  if (code === 'OPEN_PLATFORM_QUERY_OUTSIDE_SCOPE' || code === 'OPEN_PLATFORM_QUERY_EMPLOYEE_NOT_FOUND') return '开放平台未授权当前员工范围，或该 CRM 员工不存在，请核对关联。';
  if (code === 'OPEN_PLATFORM_QUERY_EMPLOYEE_UNLINKED') return 'CRM 员工 ID 尚未关联任何渠道，请在开放平台维护员工与渠道关联。';
  if (code === 'OPEN_PLATFORM_QUERY_DATA_NOT_READY' || code === 'OPEN_PLATFORM_QUERY_ITEM_UNAVAILABLE') return '开放平台当前范围的数据暂未就绪，请稍后重试。';
  if (code === 'OPEN_PLATFORM_QUERY_BUSY') return '开放平台查询正在排队，请稍后重试。';
  if (code === 'OPEN_PLATFORM_QUERY_QUEUE_FULL') return '当前查询较多，队列已满；请稍后手动重试，当前不展示未确认数值。';
  if (code === 'OPEN_PLATFORM_QUERY_QUEUE_TIMEOUT') return '当前查询排队等待超时，请稍后重试；未使用不完整统计。';
  if (code === 'OPEN_PLATFORM_RATE_LIMITED') return '开放平台触发限流，系统会按接口返回的冷却时间停止重复请求；请稍后重试，不要频繁刷新。当前数值仍待确认，不用 0 代替。';
  if (code === 'OPEN_PLATFORM_QUERY_TIMEOUT') return '开放平台查询超时，本次未确认完整数据，请稍后重试。';
  if (code === 'OPEN_PLATFORM_SEARCH_QUERY_BUDGET') return '开放平台明细查询已达到等待或分页上限；当前结果不完整，未作为完整统计展示。';
  if (code === 'OPEN_PLATFORM_SEARCH_CUSTOMER_PERMISSION_REQUIRED') return '开放平台未返回客户关联资料，请核对客户读取权限；当前客户归属与统计待确认，不用 0 代替。';
  if (code === 'OPEN_PLATFORM_SEARCH_DISPATCH_ITEMS_PERMISSION_REQUIRED') return '开放平台未返回派单项目明细，请核对派单明细读取权限；项目占比暂不展示，不按 0 处理。';
  if (code === 'OPEN_PLATFORM_SEARCH_DEAL_ITEMS_PERMISSION_REQUIRED') return '开放平台未返回成交项目明细，请核对成交明细读取权限；成交项目分析暂不展示，不按 0 处理。';
  if (code === 'OPEN_PLATFORM_QUERY_RETIRED_ENDPOINT') return '开放平台已撤除独立项目明细入口，需通过派单或成交主查询读取内嵌明细。';
  if (code === 'OPEN_PLATFORM_SEARCH_RELATION_UNAVAILABLE') return '开放平台返回的客户或派单关联不完整，请核查关联记录或数据就绪情况；当前数值待确认，不用 0 代替。';
  if (code === 'OPEN_PLATFORM_SEARCH_AMBIGUOUS_RECORD') return '开放平台返回同 ID 的冲突版本，无法确认最新记录，请由接口方核查。';
  if (code === 'OPEN_PLATFORM_SEARCH_INVALID_CURSOR') return '开放平台分页游标未向前推进，请由接口方核查。';
  if (code === 'OPEN_PLATFORM_SEARCH_FILTER_NOT_APPLIED') return '开放平台返回了筛选范围外的记录，本次未使用这些数据，请由接口方核查筛选条件。';
  if (detail === 'The operation was aborted due to timeout' || detail === 'TIMEOUT') return '开放平台查询超时，请稍后重试；本次数据未确认。';
  if (code === 'CRM_PRIORITY_SYNC_REQUIRED') return 'CRM 近期数据尚未完成首次同步，当前暂不展示 CRM 指标。';
  if (code === 'OPEN_PLATFORM_DATA_UNAVAILABLE' || detail === 'gateway status 503') return directCrmQueries()?'CRM 数据源暂时不可用；请稍后刷新当前模块重试。本次数值待确认，不用 0 代替。':'CRM 数据源暂时不可用，系统会自动重试；请稍后刷新查看。';
  if (code === 'OPEN_PLATFORM_ACCESS_DENIED') return 'CRM 开放平台尚未完成数据授权；请核对对象权限、服务器出口 IP 与数据范围。';
  if (code === 'OPEN_PLATFORM_UNREACHABLE' || code === 'OPEN_PLATFORM_SYNC_FAILED' || code === 'OPEN_PLATFORM_REFRESH_FAILED') return directCrmQueries()?'暂时无法读取 CRM 开放平台；请稍后刷新当前模块重试。本次数值待确认，不用 0 代替。':'CRM 数据同步暂时不可用，系统会自动重试；请稍后刷新查看。';
  return `数据网关暂不可用：${detail}`;
};
const optionalFactsWarning = (row:Record<string,unknown>) => {
  const warning=row.funnel_warning??row.dispatch_rate_warning;
  if (typeof warning!=='string' || !warning) return undefined;
  const code=warning.match(/：(OPEN_PLATFORM_[A-Z0-9_]+)$/)?.[1];
  return code ? syncWarning(code) : '开放平台未确认所选范围的部分首次派单、微信或到院数据。';
};

class GatewayReadError extends Error {
  readonly retryable:boolean;
  constructor(detail:string,status:number){
    super(detail);
    this.retryable=[502,503,504].includes(status)&&!detail.startsWith('CRM_')&&!detail.startsWith('OPEN_PLATFORM_QUERY_')&&!detail.startsWith('OPEN_PLATFORM_SEARCH_')&&!['OPEN_PLATFORM_NOT_CONFIGURED','OPEN_PLATFORM_ACCESS_DENIED'].includes(detail);
  }
}
const gatewayFailure = async (response: Response) => {
  const payload = await response.json().catch(() => null) as {detail?:unknown}|null;
  return new GatewayReadError(typeof payload?.detail === 'string' ? payload.detail : `gateway status ${response.status}`,response.status);
};

/**
 * One interactive direct read must not silently repeat an expensive source scan.
 * Localized UI retry is explicit; legacy recovery keeps its bounded retries.
 * An unavailable source still returns stale/unknown, never invented numbers.
 */
const retryGatewayRead = async <T>(read:()=>Promise<T>, attempts=directCrmQueries()?1:3):Promise<T> => {
  let lastError: unknown;
  for(let attempt=0;attempt<attempts;attempt++){
    try{return await read();}
    catch(error){
      lastError=error;
      if(error instanceof GatewayReadError&&!error.retryable||error instanceof Error&&['AbortError','TimeoutError'].includes(error.name))break;
      if(attempt===attempts-1) break;
      await new Promise((resolve)=>setTimeout(resolve, 250*(attempt+1)));
    }
  }
  throw lastError;
};

export class CrmGatewayClient {
  private lastGood = new Map<string, MetricSummary>();
  private cache = new Map<string,{expiresAt:number;cachedAt:string;value:unknown}>();
  private inFlight = new InFlightScopeReads<()=>Promise<unknown>,unknown>();
  private summaryFlights=new InFlightScopeReads<GatewayScope,MetricSummary>(promise=>{
    const started=performance.now();recordCrmTiming('summary-scope','coalesced');
    return promise.finally(()=>recordCrmCoalescedWait('summary-scope',performance.now()-started));
  },{windowMs:()=>currentQuerySignal()?20:0});
  private leadFlights=measuredScopeFlights('lead-scope');
  private historyFlights=measuredScopeFlights('history-scope');
  private memberProgressFlights=measuredScopeFlights('member-progress-scope');
  private historicalValueFlights=measuredScopeFlights('historical-value-scope');
  private customerCountFlights=measuredScopeFlights('customer-count-scope');
  private profileFlights=new Map<SummaryProfile,ReturnType<typeof measuredScopeFlights>>();
  private readonly metricCacheMs = Math.max(30_000,Number(process.env.CRM_GATEWAY_CACHE_TTL_MS??300_000));
  private readonly employeeCacheMs = Math.max(60_000,Number(process.env.CRM_EMPLOYEE_CACHE_TTL_MS??86_400_000));

  private async cached<T>(key:string,ttlMs:number,load:()=>Promise<T>):Promise<T>{
    const now=Date.now(),cached=this.cache.get(key);
    const operation=key.split(':',1)[0]||'crm';
    if(cached&&cached.expiresAt>now){recordCrmTiming(operation,'hit');return cached.value as T;}
    queryCheckpoint();const startedAt=performance.now(),groupKey=crmPriority(),joined=this.inFlight.has(key,groupKey);
    if(joined)recordCrmTiming(operation,'coalesced');
    try{
      const values=await this.inFlight.read([{key,scope:load}],loads=>Promise.all(loads.map(async read=>{
        const began=performance.now();try{const value=await read();const now=Date.now();if(ttlMs>0)this.cache.set(key,{value,expiresAt:now+ttlMs,cachedAt:new Date(now).toISOString()});recordCrmTiming(operation,'miss',performance.now()-began);return value;}
        catch(error){recordCrmTiming(operation,'miss',performance.now()-began,true);throw error;}
      })),{groupKey});return values[0] as T;
    }finally{if(joined)recordCrmCoalescedWait(operation,performance.now()-startedAt);}
  }

  async health() {
    const started=Date.now();const url=process.env.CRM_GATEWAY_URL;
    if((process.env.CRM_GATEWAY_MODE??'mock')!=='gateway')return {status:'MOCK' as const,latencyMs:0,checkedAt:new Date().toISOString()};
    if(!url)return {status:'UNCONFIGURED' as const,latencyMs:0,checkedAt:new Date().toISOString()};
    try{const response=await fetch(`${url.replace(/\/$/,'')}/health`,{signal:AbortSignal.timeout(3000)});const payload=await response.json().catch(()=>null) as {status?:string}|null;return {status:payload?.status==='unconfigured'?'UNCONFIGURED' as const:response.ok?'HEALTHY' as const:'UNHEALTHY' as const,latencyMs:Date.now()-started,checkedAt:new Date().toISOString()};}catch{return {status:'UNHEALTHY' as const,latencyMs:Date.now()-started,checkedAt:new Date().toISOString()};}
  }

  async summary(scope: GatewayScope, mockSeed = 1, requestedCacheMs = this.metricCacheMs): Promise<MetricSummary> {
    if(!this.shareDirectSummary(scope))return this.readSummary(scope,mockSeed,requestedCacheMs);
    const values=await this.summaryFlights.read([{key:this.summaryFlightKey(scope),scope}],
      owned=>owned.length===1?Promise.all(owned.map(item=>this.readSummary(item,mockSeed,requestedCacheMs))):this.batchSummaries(owned,mockSeed,requestedCacheMs,false),{groupKey:crmPriority()});
    return this.summaryForScope(values[0],scope);
  }

  private shareDirectSummary(scope?:GatewayScope){
    return directCrmQueries()&&process.env.CRM_GATEWAY_MODE==='gateway'&&!!process.env.CRM_GATEWAY_URL&&!!process.env.CRM_GATEWAY_TOKEN&&!(scope?.bindingRequired&&!scope.crmEmployeeIds?.length);
  }
  private summaryFlightKey(scope:GatewayScope){return `${crmPriority()}:${summaryScopeKey(scope)}`;}
  private summaryForScope(value:MetricSummary,scope:GatewayScope):MetricSummary{
    // Equal wire windows can have different presentation labels. Do not leak
    // the owner's month/day label into another consumer's range metadata.
    const month=periodFor(scope);
    return value.month===month?value:{...value,month,values:{...value.values}};
  }

  private async readSummary(scope: GatewayScope, mockSeed: number, requestedCacheMs: number): Promise<MetricSummary> {
    const period=scope.startDate&&scope.endDate?`${scope.startDate}~${scope.endDate}`:scope.date??scope.month??'';
    const cacheMs=directCrmQueries()?0:Math.max(this.metricCacheMs,requestedCacheMs);
    const mode = process.env.CRM_GATEWAY_MODE ?? 'mock';
    const key = scopeKey(scope);
    if (mode !== 'gateway') return this.mock(period, mockSeed);
    if (scope.bindingRequired && !scope.crmEmployeeIds?.length) {
      return { month:period, source:'CRM_GATEWAY', syncStatus:directCrmQueries()?'STALE':'SUCCESS', syncedAt:new Date().toISOString(), cacheTtlSeconds:0, values:directCrmQueries()?{}:{ total_customers:0, valid_leads:0, dispatch_customers:0, new_customer_dispatch_customers:0, valid_rate:0, dispatch_rate:0, deal_customers:0, gmv:0 }, warning:'尚未绑定 CRM 员工ID' };
    }

    const url = process.env.CRM_GATEWAY_URL;
    const token = process.env.CRM_GATEWAY_TOKEN;
    if (!url || !token) return this.staleOrMock(key, period, mockSeed, '数据网关尚未配置');

    try {
      return await this.cached(`summary:${directCrmQueries()?`${crmPriority()}:`:''}${key}`,cacheMs,async()=>{
      const response = await retryGatewayRead(()=>gatewayReadFetch(`${url.replace(/\/$/, '')}/v1/query`, {
        method: 'POST',
        headers: gatewayHeaders(token),
        body: JSON.stringify(buildGatewayQuery(scope)),
        signal: AbortSignal.timeout(gatewayReadTimeout()),
      }).then(async(response)=>{
        if (!response.ok) throw await gatewayFailure(response);
        return response;
      }));
      const payload = await response.json() as { rows?: Array<Record<string, unknown>> };
      const row = payload.rows?.[0] ?? {};
      if(directCrmQueries()&&!['total_customers','valid_customers','dispatch_customers','deal_amount'].every(field=>row[field]!=null&&Number.isFinite(Number(row[field]))&&Number(row[field])>=0))throw new GatewayReadError('OPEN_PLATFORM_QUERY_INVALID_RESPONSE',502);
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
        metricSource: row.metric_source === 'OPEN_PLATFORM_QUERY'?'OPEN_PLATFORM_QUERY':row.metric_source === 'OA_CHANNEL_SUMMARY' ? 'OA_CHANNEL_SUMMARY' : 'WORKBENCH_DERIVED',
        dataAsOf: typeof row.data_as_of === 'string' ? row.data_as_of : undefined,
        ...(row.current_snapshot === true ? {currentSnapshot:true} : {}),
        values: {
          total_customers: total,
          valid_leads: valid,
          dispatch_customers: dispatched,
          new_customer_dispatch_customers: toNumber(row.new_customer_dispatch_customers),
          dispatch_organizations: toNumber(row.dispatch_organizations),
          valid_rate: total ? Math.round(valid / total * 10_000) / 100 : 0,
          ...dispatchRateFacts(row),...funnelFacts(row),
          deal_customers: toNumber(row.deal_customers),
          deal_organizations: toNumber(row.deal_organizations),
          ...(row.deal_orders !== undefined ? {deal_orders:toNumber(row.deal_orders)} : {}),
          ...(row.dispatch_deal_customers !== undefined ? {dispatch_deal_customers:toNumber(row.dispatch_deal_customers)} : {}),
          gmv: toNumber(row.deal_amount),
        },
        warning: typeof row.warning === 'string' ? row.warning : undefined,
        funnelWarning: optionalFactsWarning(row),
      };
      if(!directCrmQueries())this.lastGood.set(key, result);
      return result;
      });
    } catch (error) {
      return this.staleOrMock(key, period, mockSeed, syncWarning(error instanceof Error ? error.message : 'unknown error'));
    }
  }

  /** One provider query for member/date scopes; direct mode retains no result. */
  async summaries(scopes:GatewayScope[],mockSeed=1,requestedCacheMs=this.metricCacheMs):Promise<MetricSummary[]> {
    if(this.shareDirectSummary()){
      const values=await this.summaryFlights.read(scopes.map(scope=>({key:this.summaryFlightKey(scope),scope})),
        owned=>this.batchSummaries(owned,mockSeed,requestedCacheMs,false),{groupKey:crmPriority()});
      return values.map((value,index)=>this.summaryForScope(value,scopes[index]));
    }
    return this.batchSummaries(scopes,mockSeed,requestedCacheMs,false);
  }
  async historicalSummaries(scopes:Array<Required<Pick<GatewayScope,'startDate'|'endDate'>>&GatewayScope>):Promise<MetricSummary[]> {
    if(!this.shareDirectSummary())return this.batchSummaries(scopes,1,86_400_000,true);
    const values=await this.historyFlights.read(scopes.map(scope=>({key:this.summaryFlightKey(scope),scope})),
      owned=>this.batchSummaries(owned,1,0,true),{groupKey:crmPriority()});
    return values.map((value,index)=>this.summaryForScope(value,scopes[index]));
  }
  /** Valid leads only. Separate pending keys cannot satisfy a full summary. */
  async leadSummaries(scopes:GatewayScope[],mockSeed=1):Promise<MetricSummary[]> {
    if(!this.shareDirectSummary())return (await this.summaries(scopes,mockSeed)).map((value):MetricSummary=>({...value,values:value.values.valid_leads===undefined?{}:{valid_leads:value.values.valid_leads}}));
    const values=await this.leadFlights.read(scopes.map(scope=>({key:this.summaryFlightKey(scope),scope})),
      owned=>this.batchSummaries(owned,mockSeed,0,false,true),{groupKey:crmPriority()});
    return values.map((value,index)=>this.summaryForScope(value,scopes[index]));
  }
  async memberProgressSummaries(scopes:GatewayScope[],mockSeed=4):Promise<MemberProgressSummary[]> {
    return this.projectedSummaries(scopes,'member_progress',mockSeed);
  }
  async historicalValueSummaries(scopes:GatewayScope[]):Promise<HistoricalValueSummary[]> {
    return this.projectedSummaries(scopes,'historical_value',1);
  }
  async dealFilingBreakdowns(scopes:GatewayScope[]) {
    const unavailable = {sameMonthFiledGmv:null,otherMonthFiledGmv:null};
    if (!this.shareDirectSummary()) return scopes.map(() => unavailable);
    const results = await this.projectedSummaries(scopes,'deal_filing_breakdown',1);
    return results.map(result => {
      const {sameMonthFiledGmv,otherMonthFiledGmv}=result.values;
      if (result.syncStatus!=='SUCCESS' || result.metricSource!=='OPEN_PLATFORM_QUERY' || result.warning
        || sameMonthFiledGmv===undefined || otherMonthFiledGmv===undefined) return unavailable;
      return {sameMonthFiledGmv,otherMonthFiledGmv};
    });
  }
  async customerSummaries(scopes:GatewayScope[]):Promise<MetricSummary[]> {
    return this.projectedSummaries(scopes,'customer_count',1);
  }
  private readonly qualityCache = new Map<string,{value:MetricSummary;expiresAt:number}>();

  async dispatchQuality(scopes:GatewayScope[], refresh=false) {
    const keys=scopes.map(scope=>summaryScopeKey(scope));
    const now=Date.now();
    const values=keys.map(key=>!refresh&&((this.qualityCache.get(key)?.expiresAt??0)>now)
      ? this.qualityCache.get(key)?.value : undefined);
    const pending=scopes.flatMap((scope,index)=>values[index]?[]:[{scope,index}]);
    if (!pending.length) return values;
    const loaded=await this.facts('customer_quality',pending.map(item=>item.scope));
    for (const [offset,{index}] of pending.entries()) {
      const value=loaded[offset];
      values[index]=value;
      const key=keys[index];
      if (value?.syncStatus!=='SUCCESS'||value.warning||!Number.isSafeInteger(value.values[customerQualityTotal])) {
        if (refresh) this.qualityCache.delete(key);
        continue;
      }
      this.qualityCache.delete(key);
      this.qualityCache.set(key,{value,expiresAt:Date.now()+60_000});
      if(this.qualityCache.size>512) this.qualityCache.delete(this.qualityCache.keys().next().value!);
    }
    return values;
  }

  facts(profile:SummaryProfile,scopes:GatewayScope[],seed=1){return this.projectedSummaries(scopes,profile,seed);}
  reader(profile:SummaryProfile){return {
    summary:(scope:GatewayScope,seed=1)=>this.facts(profile,[scope],seed).then(rows=>rows[0]),
    summaries:(scopes:GatewayScope[],seed=1)=>this.facts(profile,scopes,seed),
  };}
  private async projectedSummaries(scopes:GatewayScope[],profile:SummaryProfile,mockSeed:number):Promise<MetricSummary[]> {
    if(!this.shareDirectSummary()){
      const values=profile==='historical_value'?await this.historicalSummaries(scopes as Array<Required<Pick<GatewayScope,'startDate'|'endDate'>>&GatewayScope>):await this.summaries(scopes,mockSeed);
      const allowed=new Set<string>(Object.values(projectedFields[profile]));
      if(funnelProfiles.has(profile)){for(const key of ['wechat_passed_customers','wechat_pass_rate','arrival_customers'])allowed.add(key);}
      if(profile==='member_progress_rate')allowed.add('dispatch_rate');
      if(firstDispatchProfiles.has(profile)){allowed.add('first_dispatch_customers');allowed.add('valid_rate');allowed.add('dispatch_rate');allowed.add('rate_total_customers');}
      return values.map(value=>({...value,values:Object.fromEntries(Object.entries(value.values).filter(([field])=>allowed.has(field)))}));
    }
    let flights=profile==='member_progress'?this.memberProgressFlights:profile==='customer_count'?this.customerCountFlights:profile==='historical_value'?this.historicalValueFlights:this.profileFlights.get(profile);
    if(!flights){flights=measuredScopeFlights('profile-scope',profile==='dispatch_goal'?orderDispatchScopes:undefined);this.profileFlights.set(profile,flights);}
    const values=await flights.read(scopes.map(scope=>({key:this.summaryFlightKey(scope),scope})),owned=>this.batchSummaries(owned,mockSeed,0,profile==='historical_value',false,profile),{groupKey:crmPriority()});
    return values.map((value,index)=>this.summaryForScope(value,scopes[index]));
  }
  private async batchSummaries(scopes:GatewayScope[],mockSeed:number,requestedCacheMs:number,historical:boolean,leadsOnly=false,profile?:SummaryProfile):Promise<MetricSummary[]> {
    if(!scopes.length)return [];
    const mode=process.env.CRM_GATEWAY_MODE??'mock',url=process.env.CRM_GATEWAY_URL,token=process.env.CRM_GATEWAY_TOKEN;
    const single=(scope:GatewayScope)=>historical?this.historicalSummary(scope as Required<Pick<GatewayScope,'startDate'|'endDate'>>&GatewayScope,mockSeed):this.summary(scope,mockSeed,requestedCacheMs);
    if(mode!=='gateway'||!url||!token)return Promise.all(scopes.map(single));
    const ttl=directCrmQueries()?0:Math.max(this.metricCacheMs,requestedCacheMs);
    const values=new Map<string,MetricSummary>(),missing=new Map<string,GatewayScope>();
    for(const scope of scopes){
      const key=scopeKey(scope),hit=leadsOnly||profile?undefined:this.cache.get(`${historical?'historical-summary':'summary'}:${key}`);
      if(scope.bindingRequired&&!scope.crmEmployeeIds?.length)values.set(key,await single(scope));
      else if(hit&&hit.expiresAt>Date.now()){recordCrmTiming('summary','hit');values.set(key,hit.value as MetricSummary);}
      else missing.set(key,scope);
    }
    const entries=[...missing.entries()].sort(([a,first],[b,second])=>
      (profile==='dispatch_goal'?orderDispatchScopes(first,second):0)||a.localeCompare(b));
    for(let offset=0;offset<entries.length;offset+=100){
      queryCheckpoint();
      const path=profile==='member_progress'?'member-progress-batch':profile==='historical_value'?'historical-value-batch':profile==='customer_count'?'customer-count-batch':profile?`facts-batch/${profile}`:leadsOnly?'lead-summary-batch':historical?'historical-summary-batch':'query-batch';
      const batch=entries.slice(offset,offset+100),key=`${path}:${directCrmQueries()?`${crmPriority()}:`:''}${batch.map(([key])=>key).join('|')}`;
      try{
        const loaded=await this.cached(key,0,async()=>{
          const response=await retryGatewayRead(()=>gatewayReadFetch(`${url.replace(/\/$/,'')}/v1/${path}`,{method:'POST',headers:gatewayHeaders(token),body:JSON.stringify({queries:batch.map(([,scope])=>({...buildGatewayQuery(scope),...(profile?{measures:Object.keys(projectedFields[profile])}:leadsOnly?{measures:['valid_customers']}:{})}))}),signal:AbortSignal.timeout(gatewayReadTimeout())}).then(async response=>{if(!response.ok)throw await gatewayFailure(response);return response;}));
          const payload=await response.json() as {results?:Array<{rows?:Array<Record<string,unknown>>;error?:{status:number;detail:string}}>};
          if(!Array.isArray(payload.results)||payload.results.length!==batch.length)throw new GatewayReadError('OPEN_PLATFORM_QUERY_INVALID_RESPONSE',502);
          return payload.results;
        });
        for(let index=0;index<batch.length;index++){
          const [itemKey,scope]=batch[index],item=loaded[index];
          if(item.error){values.set(itemKey,this.staleOrMock(itemKey,periodFor(scope),mockSeed,syncWarning(item.error.detail)));continue;}
          const row=item.rows?.[0];
          const rateOnly=profile==='member_progress_rate';
          const required=rateOnly?['first_dispatch_customers']:profile?Object.keys(projectedFields[profile]):leadsOnly?['valid_customers']:historical?['dispatch_customers','deal_customers','deal_orders','deal_amount']:['total_customers','valid_customers','dispatch_customers','deal_amount'];
          if(!row||(rateOnly&&row.dispatch_rate_basis!=='first-dispatched-v2')||!required.every(field=>row[field]!=null&&Number.isFinite(Number(row[field]))&&Number(row[field])>=0)){
            values.set(itemKey,this.staleOrMock(itemKey,periodFor(scope),mockSeed,syncWarning('OPEN_PLATFORM_QUERY_INVALID_RESPONSE')));continue;
          }
          const total=toNumber(row.total_customers),valid=toNumber(row.valid_customers),dispatched=toNumber(row.dispatch_customers);
          const result:MetricSummary={month:periodFor(scope),source:'CRM_GATEWAY',syncStatus:'SUCCESS',syncedAt:new Date().toISOString(),cacheTtlSeconds:ttl/1000,cacheValidUntil:new Date(Date.now()+ttl).toISOString(),metricSource:row.metric_source==='OPEN_PLATFORM_QUERY'?'OPEN_PLATFORM_QUERY':row.metric_source==='OA_CHANNEL_SUMMARY'?'OA_CHANNEL_SUMMARY':'WORKBENCH_DERIVED',dataAsOf:typeof row.data_as_of==='string'?row.data_as_of:undefined,...(row.current_snapshot===true?{currentSnapshot:true}:{}),warning:typeof row.warning==='string'?row.warning:undefined,funnelWarning:optionalFactsWarning(row),values:{total_customers:total,valid_leads:valid,dispatch_customers:dispatched,new_customer_dispatch_customers:toNumber(row.new_customer_dispatch_customers),dispatch_organizations:toNumber(row.dispatch_organizations),valid_rate:total?Math.round(valid/total*10_000)/100:0,...dispatchRateFacts(row),...funnelFacts(row),deal_customers:toNumber(row.deal_customers),deal_organizations:toNumber(row.deal_organizations),deal_orders:toNumber(row.deal_orders),dispatch_deal_customers:toNumber(row.dispatch_deal_customers),gmv:toNumber(row.deal_amount)}};
          if(historical)result.values={dispatch_customers:dispatched,deal_customers:toNumber(row.deal_customers),deal_orders:toNumber(row.deal_orders),dispatch_deal_customers:toNumber(row.dispatch_deal_customers),gmv:toNumber(row.deal_amount)};
          if(leadsOnly){
            if(typeof row.valid_customers!=='number'||!Number.isSafeInteger(row.valid_customers)){
              values.set(itemKey,this.staleOrMock(itemKey,periodFor(scope),mockSeed,syncWarning('OPEN_PLATFORM_QUERY_INVALID_RESPONSE')));continue;
            }
            result.values={valid_leads:valid};
          }
          if(profile){
            if(!required.every(field=>typeof row[field]==='number'&&((field==='deal_amount'||Object.hasOwn(dealFilingFields,field))?Number.isSafeInteger(Math.round(Number(row[field])*100))&&Math.abs(Number(row[field])*100-Math.round(Number(row[field])*100))<0.00001:Number.isSafeInteger(row[field])))){
              values.set(itemKey,this.staleOrMock(itemKey,periodFor(scope),mockSeed,syncWarning('OPEN_PLATFORM_QUERY_INVALID_RESPONSE')));continue;
            }
            result.values=rateOnly?dispatchRateFacts({...row,dispatch_rate_total_customers:row.dispatch_rate_total_customers}):
              Object.fromEntries(Object.entries(projectedFields[profile]).map(([field,target])=>[target,Number(row[field])]));
            if(profile==='member_progress'||profile==='summary_core'||profile==='weekly_report')Object.assign(result.values,{valid_rate:total?Math.round(valid/total*10_000)/100:0});
            if(firstDispatchProfiles.has(profile))Object.assign(result.values,dispatchRateFacts(row));
            if(funnelProfiles.has(profile))Object.assign(result.values,funnelFacts(row));
          }
          if(profile==='customer_quality'&&customerQualityStars.reduce((total,field)=>total+result.values[field],0)>result.values[customerQualityTotal]){
            values.set(itemKey,this.staleOrMock(itemKey,periodFor(scope),mockSeed,syncWarning('OPEN_PLATFORM_QUERY_STATS_CONFLICT')));
            continue;
          }
          values.set(itemKey,result);
          if(ttl>0&&!profile&&!result.warning){this.cache.set(`${historical?'historical-summary':'summary'}:${itemKey}`,{value:result,expiresAt:Date.now()+ttl,cachedAt:result.syncedAt});this.lastGood.set(itemKey,result);}
        }
      }catch(error){for(const [itemKey,scope] of batch)values.set(itemKey,this.staleOrMock(itemKey,periodFor(scope),mockSeed,syncWarning(error instanceof Error?error.message:'unknown error')));}
    }
    return scopes.map(scope=>values.get(scopeKey(scope))!);
  }

  async historicalSummary(scope: Required<Pick<GatewayScope,'startDate'|'endDate'>> & GatewayScope, mockSeed = 1): Promise<MetricSummary> {
    const period=`${scope.startDate}~${scope.endDate}`;
    const key=`historical-summary:${scopeKey(scope)}`;
    const mode=process.env.CRM_GATEWAY_MODE??'mock';
    if(mode!=='gateway')return this.mock(period,mockSeed);
    if(scope.bindingRequired&&!scope.crmEmployeeIds?.length)return {month:period,source:'CRM_GATEWAY',syncStatus:'SUCCESS',syncedAt:new Date().toISOString(),cacheTtlSeconds:0,values:{},warning:'尚未绑定 CRM 员工ID'};
    const url=process.env.CRM_GATEWAY_URL,token=process.env.CRM_GATEWAY_TOKEN;
    if(!url||!token)return this.staleOrMock(key,period,mockSeed,'数据网关尚未配置');
    const ttl=directCrmQueries()?0:86_400_000;
    try{return await this.cached(key,ttl,async()=>{
      const response=await retryGatewayRead(()=>gatewayReadFetch(`${url.replace(/\/$/,'')}/v1/historical-summary`,{method:'POST',headers:gatewayHeaders(token),body:JSON.stringify({date_from:scope.startDate,date_to:scope.endDate,brand:scope.brand??'ZHENYAN',crm_employee_ids:scope.crmEmployeeIds??[]}),signal:AbortSignal.timeout(directCrmQueries()?gatewayReadTimeout():Math.max(20_000,Number(process.env.CRM_GATEWAY_TIMEOUT_MS??20_000)))}).then(async(response)=>{if(!response.ok)throw await gatewayFailure(response);return response;}));
      const payload=await response.json() as {rows?:Array<Record<string,unknown>>};const row=payload.rows?.[0]??{};
      if(directCrmQueries()&&!['dispatch_customers','deal_customers','deal_orders','deal_amount'].every(field=>row[field]!=null&&Number.isFinite(Number(row[field]))&&Number(row[field])>=0))throw new GatewayReadError('OPEN_PLATFORM_QUERY_INVALID_RESPONSE',502);
      const result:MetricSummary={month:period,source:'CRM_GATEWAY',syncStatus:'SUCCESS',syncedAt:new Date().toISOString(),cacheValidUntil:new Date(Date.now()+ttl).toISOString(),cacheTtlSeconds:ttl/1000,dataAsOf:typeof row.data_as_of==='string'?row.data_as_of:undefined,values:{dispatch_customers:toNumber(row.dispatch_customers),deal_customers:toNumber(row.deal_customers),deal_orders:toNumber(row.deal_orders),dispatch_deal_customers:toNumber(row.dispatch_deal_customers),gmv:toNumber(row.deal_amount)},warning:typeof row.warning==='string'?row.warning:undefined};
      if(!directCrmQueries())this.lastGood.set(key,result);return result;
    });}catch(error){return this.staleOrMock(key,period,mockSeed,syncWarning(error instanceof Error?error.message:'unknown error'));}
  }

  async deepDive(scope: GatewayScope): Promise<DeepDive> {
    return this.readDeepDive(scope);
  }

  async salesAnalysis(scope: GatewayScope): Promise<DeepDive> {
    return this.readDeepDive(scope,false,false);
  }

  async dispatchProjects(scope:GatewayScope):Promise<DispatchProjectSummary> {
    return this.readDeepDive(scope,true);
  }

  async dispatchCities(scope:GatewayScope):Promise<DispatchCityCounts> {
    const url=process.env.CRM_GATEWAY_URL,token=process.env.CRM_GATEWAY_TOKEN;
    if(scope.bindingRequired&&!scope.crmEmployeeIds?.length)throw new Error('待绑定 CRM 员工 ID');
    if(!url||!token)throw new Error('CRM 数据网关尚未配置');
    return this.cached(`dispatch-cities:${crmPriority()}:${summaryScopeKey(scope)}`,0,async()=>{
      const response=await gatewayReadFetch(`${url.replace(/\/$/,'')}/v1/dispatch-cities`,{
        method:'POST', headers:gatewayHeaders(token),
        body:JSON.stringify(dispatchCityScope(scope)),
        signal:AbortSignal.timeout(gatewayReadTimeout()),
      });
      if(!response.ok)throw await gatewayFailure(response);
      const result=dispatchCityRows(await response.json());
      if(!result)throw new GatewayReadError('OPEN_PLATFORM_QUERY_INVALID_RESPONSE',502);
      return result;
    });
  }

  async dispatchCitiesBatch(scopes:GatewayScope[]):Promise<Array<DispatchCityCounts|null>> {
    const url=process.env.CRM_GATEWAY_URL,token=process.env.CRM_GATEWAY_TOKEN;
    if(!scopes.length)return [];
    if(!url||!token||!directCrmQueries())return scopes.map(()=>null);
    const key=`dispatch-cities-batch:${crmPriority()}:${JSON.stringify(scopes.map(summaryScopeKey))}`;
    try {
      return await this.cached(key,0,async()=>{
        const response=await gatewayReadFetch(`${url.replace(/\/$/,'')}/v1/dispatch-cities-batch?include_total=false`,{
          method:'POST',headers:gatewayHeaders(token),body:JSON.stringify(scopes.map(dispatchCityScope)),
          signal:AbortSignal.timeout(gatewayReadTimeout()),
        });
        if(!response.ok)throw await gatewayFailure(response);
        const payload=await response.json() as {results?:Array<{rows?:DispatchCityCounts[]}>};
        if(!Array.isArray(payload.results)||payload.results.length!==scopes.length)throw new GatewayReadError('OPEN_PLATFORM_QUERY_INVALID_RESPONSE',502);
        return payload.results.map(result=>dispatchCityRows(result?.rows?.[0]));
      });
    }catch{return scopes.map(()=>null);}
  }

  async dispatchProjectCounts(scope:GatewayScope):Promise<DispatchProjectCount[]> {
    const url=process.env.CRM_GATEWAY_URL,token=process.env.CRM_GATEWAY_TOKEN;
    if(scope.bindingRequired&&!scope.crmEmployeeIds?.length)throw new Error('待绑定 CRM 员工 ID');
    if(!url||!token)throw new Error('CRM 数据网关尚未配置');
    return this.cached(`dispatch-project-counts:${crmPriority()}:${summaryScopeKey(scope)}`,0,async()=>{
      const response=await gatewayReadFetch(`${url.replace(/\/$/,'')}/v1/dispatch-project-counts`,{method:'POST',headers:gatewayHeaders(token),body:JSON.stringify({date_from:scope.startDate,date_to:scope.endDate,brand:scope.brand??'ZHENYAN',crm_employee_ids:scope.crmEmployeeIds??[]}),signal:AbortSignal.timeout(gatewayReadTimeout())});
      if(!response.ok)throw await gatewayFailure(response);
      const rows=dispatchProjectRows(await response.json());
      if(!rows)throw new Error('OPEN_PLATFORM_QUERY_INVALID_RESPONSE');
      return rows;
    });
  }

  async dispatchProjectCountsBatch(scopes:GatewayScope[]):Promise<Array<DispatchProjectCount[]|null>> {
    const url=process.env.CRM_GATEWAY_URL,token=process.env.CRM_GATEWAY_TOKEN;
    if(!scopes.length)return [];
    if(!url||!token||!directCrmQueries())return scopes.map(()=>null);
    const key=`dispatch-project-counts-batch:${crmPriority()}:${JSON.stringify(scopes.map(summaryScopeKey))}`;
    try {
      return await this.cached(key,0,async()=>{
        const body=scopes.map(scope=>({date_from:scope.startDate,date_to:scope.endDate,brand:scope.brand??'ZHENYAN',crm_employee_ids:scope.crmEmployeeIds??[]}));
        const response=await gatewayReadFetch(`${url.replace(/\/$/,'')}/v1/dispatch-project-counts-batch`,{
          method:'POST',headers:gatewayHeaders(token),body:JSON.stringify(body),signal:AbortSignal.timeout(gatewayReadTimeout()),
        });
        if(!response.ok)throw await gatewayFailure(response);
        const payload=await response.json();
        if(!Array.isArray(payload.results)||payload.results.length!==body.length)throw new Error('OPEN_PLATFORM_QUERY_INVALID_RESPONSE');
        return payload.results.map((result:any)=>dispatchProjectRows(result?.rows?.[0]));
      });
    } catch {
      return scopes.map(()=>null);
    }
  }

  async dispatchCycleSummaries(scopes:GatewayScope[]):Promise<Array<{days:number|null;samples:number}|null>> {
    return (await this.readDispatchCycles(scopes)).map(row=>row?validatedCycle(row):null);
  }

  async dispatchProjectCycles(scope:GatewayScope):Promise<ProjectCycle[]|null> {
    const [result]=await this.readDispatchCycles([scope],true);
    const projects=result?.cycle_projects;
    if(!Array.isArray(projects)||projects.some(row=>!row||typeof row.name!=='string'||!row.name.trim()))return null;
    return projects.map(row=>({name:row.name,...(validatedCycle(row)??{days:null,samples:null})}));
  }

  private async readDispatchCycles(scopes:GatewayScope[],includeProjects=false):Promise<Array<GatewayCycleRow|null>> {
    const url=process.env.CRM_GATEWAY_URL,token=process.env.CRM_GATEWAY_TOKEN;
    if(!scopes.length)return [];
    if(!url||!token||!directCrmQueries()||process.env.CRM_GATEWAY_MODE!=='gateway')return scopes.map(()=>null);
    const key=`dispatch-cycle:${includeProjects}:${crmPriority()}:${JSON.stringify(scopes.map(summaryScopeKey))}`;
    try {
      return await this.cached(key,0,async()=>{
        const query=includeProjects?'cycle_only=true&include_cycle_projects=true':'cycle_only=true';
        const response=await gatewayReadFetch(`${url.replace(/\/$/,'')}/v1/dispatch-project-counts-batch?${query}`,{
          method:'POST',headers:gatewayHeaders(token),body:JSON.stringify(scopes.map(dispatchCityScope)),
          signal:AbortSignal.timeout(gatewayReadTimeout()),
        });
        if(!response.ok)throw await gatewayFailure(response);
        const payload=await response.json() as {results?:Array<{rows?:GatewayCycleRow[]}>};
        if(!Array.isArray(payload.results)||payload.results.length!==scopes.length)throw Error('OPEN_PLATFORM_QUERY_INVALID_RESPONSE');
        return payload.results.map(item=>{
          const row=item?.rows?.[0];
          return row?.metric_source==='OPEN_PLATFORM_QUERY'?row:null;
        });
      });
    }catch{return scopes.map(()=>null);}
  }

  async dispatchDistribution(scope:GatewayScope):Promise<{dispatch_customers:number;new_customer_dispatch_customers:number;dispatch_projects:Array<{name:string;dispatch_customers:number;share:number}>;syncedAt:string}> {
    const url=process.env.CRM_GATEWAY_URL,token=process.env.CRM_GATEWAY_TOKEN;
    if(scope.bindingRequired&&!scope.crmEmployeeIds?.length)throw new Error('待绑定 CRM 员工 ID');
    if(!url||!token)throw new Error('CRM 数据网关尚未配置');
    return this.cached(`dispatch-distribution:${crmPriority()}:${summaryScopeKey(scope)}`,0,async()=>{
      const response=await gatewayReadFetch(`${url.replace(/\/$/,'')}/v1/dispatch-distribution`,{method:'POST',headers:gatewayHeaders(token),body:JSON.stringify({month:scope.month,date:scope.date,date_from:scope.startDate,date_to:scope.endDate,brand:scope.brand??'ZHENYAN',crm_employee_ids:scope.crmEmployeeIds??[]}),signal:AbortSignal.timeout(gatewayReadTimeout())});
      if(!response.ok)throw new Error(syncWarning((await gatewayFailure(response)).message));
      const payload=await response.json() as {dispatch_customers:number;new_customer_dispatch_customers:number;dispatch_projects:Array<{name:string;dispatch_customers:number;share:number}>;warning?:string};
      const count=(n:unknown)=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
      if(payload.warning)throw new Error(payload.warning);
      if(!count(payload.dispatch_customers)||!count(payload.new_customer_dispatch_customers)||payload.new_customer_dispatch_customers>payload.dispatch_customers||!Array.isArray(payload.dispatch_projects)||!payload.dispatch_projects.every(row=>typeof row.name==='string'&&count(row.dispatch_customers)&&Number.isFinite(row.share)&&row.share>=0)||payload.dispatch_projects.reduce((sum,row)=>sum+row.dispatch_customers,0)!==payload.dispatch_customers)throw new Error(syncWarning('OPEN_PLATFORM_QUERY_INVALID_RESPONSE'));
      return {...payload,syncedAt:new Date().toISOString()};
    });
  }

  private readDeepDive(scope:GatewayScope):Promise<DeepDive>;
  private readDeepDive(scope:GatewayScope,dispatchOnly:false,includeOrganizations:false):Promise<DeepDive>;
  private readDeepDive(scope:GatewayScope,dispatchOnly:true):Promise<DispatchProjectSummary>;
  private async readDeepDive(scope:GatewayScope,dispatchOnly=false,includeOrganizations=true):Promise<DeepDive|DispatchProjectSummary> {
    const empty={deal_orders:0,deal_customers:0,deal_organizations:0,dispatch_organizations:0,gmv:0,average_order_value:0,new_customer_dispatch_customers:0,dispatch_projects:[],deal_projects:[],organization_types:[]};
    const url=process.env.CRM_GATEWAY_URL;const token=process.env.CRM_GATEWAY_TOKEN;
    if((scope.bindingRequired&&!scope.crmEmployeeIds?.length)||!url||!token)return empty;
    // 项目归因与历史派单价值需要扫描较长周期；不要被首页摘要的短超时提前中断。
    const operation=dispatchOnly?'dispatch-projects':'deep-dive',key=`${includeOrganizations?operation:'sales-analysis'}:${JSON.stringify(scope)}`,ttl=directCrmQueries()?0:this.metricCacheMs;
    try{
      const value=await this.cached(key,ttl,async()=>{
        const response=await retryGatewayRead(()=>gatewayReadFetch(`${url.replace(/\/$/,'')}/v1/${operation}`,{method:'POST',headers:gatewayHeaders(token),body:JSON.stringify({month:scope.month,date:scope.date,date_from:scope.startDate,date_to:scope.endDate,brand:scope.brand??'ZHENYAN',crm_employee_ids:scope.crmEmployeeIds??[],...(!includeOrganizations?{include_organizations:false}:{})}),signal:AbortSignal.timeout(directCrmQueries()?gatewayReadTimeout():Math.max(20_000,Number(process.env.CRM_GATEWAY_TIMEOUT_MS??20_000)))}).then(async(response)=>{if(!response.ok)throw await gatewayFailure(response);return response;}));
        const payload=await response.json() as DeepDive;
        if(!dispatchOnly)return payload;
        const number=(value:unknown,integer=false)=>typeof value==='number'&&Number.isFinite(value)&&value>=0&&(!integer||Number.isInteger(value));
        if(!number(payload.gmv)||!number(payload.deal_orders,true)||!Array.isArray(payload.dispatch_projects)||!payload.dispatch_projects.every(row=>row&&typeof row.name==='string'&&number(row.dispatch_customers,true)&&number(row.share)&&number(row.deal_customers,true)&&number(row.deal_orders,true)&&number(row.gmv)))throw new GatewayReadError('OPEN_PLATFORM_QUERY_INVALID_RESPONSE',502);
        return {gmv:payload.gmv,deal_orders:payload.deal_orders,dispatch_projects:payload.dispatch_projects,warning:payload.warning};
      });
      const cached=this.cache.get(key);return {...value,syncedAt:cached?.cachedAt??new Date().toISOString(),cacheValidUntil:cached?new Date(cached.expiresAt).toISOString():undefined,cacheTtlSeconds:ttl/1000};
    }
    catch(error){throw new Error(syncWarning(error instanceof Error?error.message:'unknown error'));}
  }

  async recentDeals(scope:GatewayScope):Promise<RecentDeal[]> {
    const url=process.env.CRM_GATEWAY_URL;const token=process.env.CRM_GATEWAY_TOKEN;
    if((scope.bindingRequired&&!scope.crmEmployeeIds?.length)||!url||!token)throw new GatewayReadError('CRM_BINDING_OR_CONFIGURATION_REQUIRED',503);
    const key=`recent-deals:${JSON.stringify(scope)}`;return this.cached(key,directCrmQueries()?0:this.metricCacheMs,async()=>{const response=await gatewayReadFetch(`${url.replace(/\/$/,'')}/v1/recent-deals`,{method:'POST',headers:gatewayHeaders(token),body:JSON.stringify({month:scope.month,brand:scope.brand??'ZHENYAN',crm_employee_ids:scope.crmEmployeeIds??[],limit:8}),signal:AbortSignal.timeout(gatewayReadTimeout())});if(!response.ok)throw await gatewayFailure(response);const payload=await response.json() as {deals?:RecentDeal[]};if(!Array.isArray(payload.deals))throw new GatewayReadError('OPEN_PLATFORM_QUERY_INVALID_RESPONSE',502);return payload.deals;});
  }

  async employees(crmEmployeeIds:string[]):Promise<CrmEmployee[]> {
    const url=process.env.CRM_GATEWAY_URL;const token=process.env.CRM_GATEWAY_TOKEN;if(!crmEmployeeIds.length||!url||!token||(process.env.CRM_GATEWAY_MODE??'mock')!=='gateway')return [];
    const ids=[...new Set(crmEmployeeIds)].sort();return this.cached(`employees:${ids.join(',')}`,directCrmQueries()?0:this.employeeCacheMs,async()=>{const response=await gatewayReadFetch(`${url.replace(/\/$/,'')}/v1/employees`,{method:'POST',headers:gatewayHeaders(token),body:JSON.stringify({crm_employee_ids:ids}),signal:AbortSignal.timeout(gatewayReadTimeout())});if(!response.ok)throw await gatewayFailure(response);const payload=await response.json() as {employees?:Array<{crm_employee_id:string;created_at:string}>};return (payload.employees??[]).map((item)=>({crmEmployeeId:item.crm_employee_id,createdAt:item.created_at}));});
  }

  private staleOrMock(key: string, month: string, seed: number, warning: string): MetricSummary {
    const cached = directCrmQueries()?undefined:this.lastGood.get(key);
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
