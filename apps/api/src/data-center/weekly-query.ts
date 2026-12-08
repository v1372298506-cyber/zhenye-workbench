import type { CrmGatewayClient, GatewayScope } from '../crm-gateway';
import { withCrmPriority } from '../crm-priority';
import { readWeeklySections } from '../crm-read-plan';
import { beijingMemberDate, hasMissingDispatchBinding, memberInPeriod, shanghaiDate, shiftDate, shiftMonth } from '../report-period';
import type { StoredMember, WorkbenchStore } from '../store';
import { consistentAverageOrderValue, groupWeeklyDispatchProjects, prorateReportGoals, reliableSummaryValue, weeklyRate } from '../weekly-report';

type WeeklyScope = {
  brand: NonNullable<GatewayScope['brand']>;
  scope: GatewayScope;
  startDate: string;
  endDate: string;
  teamId?: string | null;
  departmentId?: string;
};
type OutcomeScope = {scope: GatewayScope; hasUnbound: boolean};

export async function readWeeklyReport({
  brand, scope, startDate, endDate, teamId, departmentId, userId, teamIds, section, includeSummary, operators, departmentTargets, projected,
}: WeeklyScope & {
  userId?: string;
  teamIds: Set<string>;
  section: 'week' | 'month' | 'all';
  includeSummary?: string;
  operators: StoredMember[];
  departmentTargets: boolean;
  projected?: boolean;
}, store: Pick<WorkbenchStore, 'goals' | 'brandGoals' | 'dailyReports'>, crm: Pick<CrmGatewayClient, 'summary' | 'summaries'>&Partial<Pick<CrmGatewayClient,'reader'>>) {
  const month = endDate.slice(0,7);
  const monthStart = `${month}-01`;
  const monthEnd = [endDate, shiftDate(shiftMonth(month,1)+'-01',-1)].sort()[0];
  const unboundOperatorCount = operators.filter(hasMissingDispatchBinding).length;
  const projectReadSkipped = scope.bindingRequired && !scope.crmEmployeeIds?.length;

  // Projects load from their own endpoint after the report summary.
  const freshness = endDate === shanghaiDate() ? {allowCurrentSnapshot:true} : {};
  const {week, monthData} = await readWeeklySections(
    crm, {startDate,endDate,...scope,...freshness}, {startDate:monthStart,endDate:monthEnd,...scope,...freshness}, section,projected,
  );
  const resolveGoals = (goalMonth: string, memberIds: Set<string>) => {
    const target = (metric: string) => {
      const forMetric = store.goals.filter(goal=>goal.month===goalMonth&&goal.metricCode===metric);
      const individual = () => forMetric.reduce((sum,goal)=>goal.scope==='USER'&&memberIds.has(goal.userId??'')?sum+goal.target:sum,0);
      if(userId)return individual();
      const teamTarget=forMetric.reduce((sum,goal)=>goal.scope==='TEAM'&&teamIds.has(goal.teamId??'')?sum+goal.target:sum,0);
      if(departmentTargets)return teamTarget;
      const brandTarget=brand==='ALL'||teamId?0:store.brandGoals.find(goal=>goal.month===goalMonth&&goal.brand===brand&&goal.metricCode===metric)?.target??0;
      return brandTarget||teamTarget||individual();
    };
    return {gmv:target('gmv'),firstDispatchCustomers:target('first_dispatch_customers')};
  };
  const memberIds = new Set(operators.map(member=>member.id));
  const goals = resolveGoals(month, memberIds);
  const bundled = includeSummary === 'true' && section === 'week' && startDate === monthStart && endDate === monthEnd;
  const monthFacts = monthData ?? (bundled ? week : undefined);
  const monthly = monthFacts ? {
    gmv: reliableSummaryValue(monthFacts,'gmv'),
    firstDispatchCustomers: reliableSummaryValue(monthFacts,'first_dispatch_customers'),
    syncStatus: monthFacts.syncStatus, warning: monthFacts.warning, syncedAt: monthFacts.syncedAt,
    dataAsOf: monthFacts.dataAsOf, currentSnapshot: monthFacts.currentSnapshot,
  } : undefined;
  const reportScope = {brand,startDate,endDate,month,teamId:teamId??null,...(departmentId?{departmentId}:{})};
  if (section === 'month') return {...reportScope,goals,monthData:monthly};
  if (!week) return {error:'WEEKLY_SUMMARY_UNAVAILABLE'};

  const periodGoals = prorateReportGoals(startDate,endDate,(goalMonth,start,end) =>
    startDate.slice(0,7) === month
      ? goals
      : resolveGoals(goalMonth,new Set(operators.filter(member=>memberInPeriod(member,start,end)).map(member=>member.id))),
  );

  const inRange = (date: string) => date >= startDate && date <= endDate;
  const memberDateInRange = (timestamp?: string | null) => {
    const date = beijingMemberDate(timestamp);
    return !!date && inRange(date);
  };
  const reports = store.dailyReports.filter(item => memberIds.has(item.userId) && inRange(item.date));
  const privateMessages = reports.reduce((sum,item) => sum + item.privateMessages,0);
  const contentCount = reports.reduce((sum,item) =>
    sum + (item.accountDetails ?? []).reduce((subtotal,account) => subtotal + Number(account.contentCount ?? 0),0),0);
  const memberCount = operators.length;
  const joined = operators.filter(member => memberDateInRange(member.joinedAt)).length;
  const left = operators.filter(member => memberDateInRange(member.leftAt)).length;
  const perMember = (count: number) => memberCount ? Math.round(count / memberCount * 100) / 100 : 0;

  const count = (metric: string) => Number(week.values[metric] ?? 0);
  const totalCustomers = count('total_customers');
  const validLeads = count('valid_leads');
  const dispatchCustomers = count('dispatch_customers');
  const dealCustomers = count('deal_customers');
  const arrivalCustomers = week.values.arrival_customers ?? null;
  const projectSyncStatus = projectReadSkipped ? 'STALE' : week.source === 'CRM_MOCK' ? 'MOCK' : unboundOperatorCount ? 'PARTIAL' : 'PENDING';
  const projectWarning = projectReadSkipped ? '本组成员尚未绑定 CRM 员工 ID，无法确认本期实际派单项目。'
    : unboundOperatorCount ? `${unboundOperatorCount} 名组员尚未绑定 CRM 员工 ID，项目占比仅覆盖已绑定成员的实际派单。` : undefined;
  const coreOutcomes = week.metricSource === 'OPEN_PLATFORM_QUERY' && week.syncStatus === 'SUCCESS' && !week.warning ? {
    dispatchDealRate: weeklyRate(count('dispatch_deal_customers'),dispatchCustomers),
    averageOrderValue: consistentAverageOrderValue(count('gmv'),count('deal_orders')),
  } : undefined;

  return {
    ...reportScope, syncStatus: week.syncStatus, syncedAt: week.syncedAt,
    cacheValidUntil: week.cacheValidUntil, cacheTtlSeconds: week.cacheTtlSeconds,
    warning: week.warning, funnelWarning: week.funnelWarning,
    metricSource: week.metricSource, dataAsOf: week.dataAsOf, currentSnapshot: week.currentSnapshot,
    projectSyncStatus, projectWarning, goals, periodGoals, coreOutcomes, monthData: monthly,
    ...(includeSummary === 'true' ? {summary:week} : {}),
    week: {
      memberCount, joined, left, netGrowth: joined-left, privateMessages, contentCount,
      workloadPerMember: perMember(privateMessages+contentCount),
      totalCustomers, validLeads, validRate: weeklyRate(validLeads,totalCustomers),
      customersPerMember: perMember(totalCustomers), validPerMember: perMember(validLeads),
      dispatchCustomers, dispatchPerMember: perMember(dispatchCustomers),
      firstDispatchCustomers: week.values.first_dispatch_customers ?? null, dispatchRate: week.values.dispatch_rate ?? null,
      wechatPassRate: week.values.wechat_pass_rate ?? null, arrivalCustomers,
      arrivalRate: arrivalCustomers !== null && dispatchCustomers > 0 ? weeklyRate(arrivalCustomers,dispatchCustomers) : null,
      arrivalDealRate: arrivalCustomers !== null && arrivalCustomers > 0 ? weeklyRate(dealCustomers,arrivalCustomers) : null,
      gmv: reliableSummaryValue(week,'gmv'), dealCustomers, dealOrders:null, dispatchDealRate:null, averageOrderValue:null, projects:[],
    },
  };
}

export async function readWeeklyReportCycle(selection: OutcomeScope, crm: Pick<CrmGatewayClient, 'dispatchCycleSummaries'>) {
  if(selection.hasUnbound)return {syncStatus:'UNBOUND',days:null,samples:null};
  const [cycle]=await withCrmPriority('reference',()=>crm.dispatchCycleSummaries([selection.scope]));
  return cycle?{syncStatus:'SUCCESS',...cycle}:{syncStatus:'UNAVAILABLE',days:null,samples:null};
}

export async function readWeeklyReportDealBreakdown(selection: OutcomeScope, crm: Pick<CrmGatewayClient, 'dealFilingBreakdowns'>) {
  if(selection.hasUnbound)return {syncStatus:'UNBOUND',sameMonthFiledGmv:null};
  const [amount]=await withCrmPriority('reference',()=>crm.dealFilingBreakdowns([selection.scope]));
  const sameMonthFiledGmv=amount?.sameMonthFiledGmv??null;
  return {syncStatus:sameMonthFiledGmv===null?'UNAVAILABLE':'SUCCESS',sameMonthFiledGmv};
}

export async function readWeeklyReportProjects({
  brand, scope, startDate, endDate, teamId, unboundOperatorCount, includeOutcomes,
}: WeeklyScope & {unboundOperatorCount: number; includeOutcomes: string},
crm: Pick<CrmGatewayClient, 'dispatchDistribution' | 'dispatchProjects'>) {
  const base={brand,startDate,endDate,teamId:teamId??null};
  if(scope.bindingRequired&&!scope.crmEmployeeIds?.length)return {...base,projectSyncStatus:'STALE' as const,projectWarning:'本组成员尚未绑定 CRM 员工 ID，无法确认本期实际派单项目。',projects:[],dealOrders:null,dispatchDealRate:null,averageOrderValue:null};
  if((process.env.CRM_GATEWAY_MODE??'mock')!=='gateway')return {...base,projectSyncStatus:'MOCK' as const,projectWarning:'当前为模拟数据，未读取真实 CRM 派单项目。',projects:[],dealOrders:null,dispatchDealRate:null,averageOrderValue:null};
  if(!process.env.CRM_GATEWAY_URL||!process.env.CRM_GATEWAY_TOKEN)return {...base,projectSyncStatus:'STALE' as const,projectWarning:'CRM 数据网关尚未配置，暂不能确认派单项目。',projects:[],dealOrders:null,dispatchDealRate:null,averageOrderValue:null};
  try{
    if(includeOutcomes!=='true'){
      const distribution=await crm.dispatchDistribution({startDate,endDate,...scope});
      const mask=(rows:ReturnType<typeof groupWeeklyDispatchProjects>):any[]=>rows.map(row=>({...row,dealCustomers:null,dealOrders:null,gmv:null,cycleDays:null,cycleSamples:null,...(row.children?{children:mask(row.children)}:{})}));
      return {...base,projectSyncStatus:unboundOperatorCount?'PARTIAL':'SUCCESS',projectWarning:unboundOperatorCount?`${unboundOperatorCount} 名组员尚未绑定 CRM 员工 ID，项目占比仅覆盖已绑定成员。`:undefined,projects:mask(groupWeeklyDispatchProjects(distribution.dispatch_projects)),outcomesPending:true,dealOrders:null,dispatchDealRate:null,averageOrderValue:null};
    }
    const projects=await crm.dispatchProjects({startDate,endDate,...scope});
    const projectWarning=projects.warning??(unboundOperatorCount?`${unboundOperatorCount} 名组员尚未绑定 CRM 员工 ID，项目占比仅覆盖已绑定成员的实际派单。`:undefined);
    const projectSyncStatus=projects.warning?'STALE':unboundOperatorCount?'PARTIAL':'SUCCESS';
    const dispatchDealCustomers=projects.dispatch_projects.reduce((sum,project)=>sum+Number(project.deal_customers??0),0);
    return {...base,projectSyncStatus,projectWarning,projects:groupWeeklyDispatchProjects(projects.dispatch_projects),dealOrders:projects.deal_orders,dispatchDealRate:weeklyRate(dispatchDealCustomers,Number(projects.dispatch_projects.reduce((sum,project)=>sum+Number(project.dispatch_customers??0),0))),averageOrderValue:consistentAverageOrderValue(projects.gmv,projects.deal_orders)};
  }catch{
    return {...base,projectSyncStatus:'STALE' as const,projectWarning:'CRM 派单项目接口请求失败或超时；周报汇总不受影响，请稍后重试。',projects:[],dealOrders:null,dispatchDealRate:null,averageOrderValue:null};
  }
}
