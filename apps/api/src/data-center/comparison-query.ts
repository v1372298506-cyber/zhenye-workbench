import type { CrmGatewayClient, GatewayScope } from '../crm-gateway';
import type { StoredDailyReport, StoredDepartment, StoredMember, StoredTeam } from '../store';
import { brandForMember, brandForTeam } from '../crm-brand-scope';
import { withCrmPriority } from '../crm-priority';
import { rankDispatchProjects } from '../dispatch-project-ranking';
import { dispatchCityCoverage } from '../dispatch-city-coverage';
import { historicalValueAverage, type HistoricalValueRow } from '../historical-dispatch-value';
import { comparisonMetrics } from '../member-comparison';
import { beijingMemberDate, hasMissingDispatchBinding, isCurrentTeamMember, memberInPeriod, shiftDate } from '../report-period';

type ComparisonCrm = Pick<CrmGatewayClient, 'facts' | 'dispatchProjectCountsBatch' | 'dispatchCitiesBatch' | 'dealFilingBreakdowns' | 'dispatchCycleSummaries'>;
type ComparisonContext = {
  crm: ComparisonCrm;
  departments: StoredDepartment[];
  dailyReports: StoredDailyReport[];
  readHistory: (members: StoredMember[], cutoff: string) => Promise<Array<HistoricalValueRow & {memberId:string}>>;
};

type ComparisonQuery = {
  teams: StoredTeam[];
  members: StoredMember[];
  startDate: string;
  endDate: string;
  section: string;
  requestedIds: string;
};

async function comparisonProjectRankings<Row extends {scope:GatewayScope}>(crm:ComparisonCrm, targets:Row[]) {
  const bound=targets.filter(({scope})=>!!scope.crmEmployeeIds?.length);
  const results=await withCrmPriority('reference',()=>crm.dispatchProjectCountsBatch(bound.map(({scope})=>scope)));
  const byTarget=new Map(bound.map((target,index)=>[target,results[index]]));
  return targets.map(target=>{
    const rows=byTarget.get(target);
    if(!target.scope.crmEmployeeIds?.length)return {...target,projects:null,status:'UNBOUND' as const};
    if(rows){
      try{return {...target,projects:rankDispatchProjects(rows),status:'SUCCESS' as const};}
      catch{/* An invalid total leaves just this row unavailable. */}
    }
    return {...target,projects:null,status:'UNAVAILABLE' as const};
  });
}

async function comparisonCityCoverage<Row extends {scope:GatewayScope; partial?:boolean}>(crm:ComparisonCrm, targets:Row[]) {
  const bound=targets.filter(({scope})=>!!scope.crmEmployeeIds?.length);
  const results=await withCrmPriority('reference',()=>crm.dispatchCitiesBatch(bound.map(({scope})=>scope)));
  const byTarget=new Map(bound.map((target,index)=>[target,results[index]]));
  return targets.map(target=>{
    const raw=byTarget.get(target);
    if(raw){
      try{return {...target,cityReport:dispatchCityCoverage(raw,!!target.partial,false),status:'LOADED' as const};}
      catch{/* A malformed city result affects only this row. */}
    }
    return {...target,cityReport:null,status:target.scope.crmEmployeeIds?.length?'UNAVAILABLE' as const:'UNBOUND' as const};
  });
}

async function comparisonDealBreakdown<Row extends {scope:GatewayScope}>(crm:ComparisonCrm, targets:Row[]) {
  const bound = targets.filter(({scope}) => !!scope.crmEmployeeIds?.length);
  const results = bound.length
    ? await withCrmPriority('reference', () => crm.dealFilingBreakdowns(bound.map(({scope}) => scope))) : [];
  const byTarget = new Map(bound.map((target,index) => [target,results[index]]));
  return targets.map(target => ({
    ...target,
    ...(byTarget.get(target) ?? {sameMonthFiledGmv:null,otherMonthFiledGmv:null}),
  }));
}

export async function readTeamComparison(
  {teams,members,startDate,endDate,section,requestedIds}:ComparisonQuery, context:ComparisonContext,
) {
  const {crm,departments,dailyReports,readHistory}=context;
  let selected = teams;
  if (section !== 'performance') {
    if (typeof requestedIds !== 'string') return {error:'INVALID_SCOPE'};
    const ids = new Set(requestedIds.split(',').filter(Boolean));
    if (!ids.size || ids.size > 10) return {error:'INVALID_SCOPE'};
    selected = teams.filter(team => ids.has(team.id));
    if (ids.size !== selected.length) return {error:'OUTSIDE_SCOPE'};
  }
  const byTeam = new Map(selected.map(team => [team.id,[] as StoredMember[]]));
  for (const member of members) {
    if (!member.teamId || member.role === 'SUPER_ADMIN') continue;
    const eligible = section === 'history' ? isCurrentTeamMember(member) : memberInPeriod(member,startDate,endDate);
    if (eligible) byTeam.get(member.teamId)?.push(member);
  }
  if (section === 'history') {
    const cutoff = shiftDate(`${endDate.slice(0,7)}-01`,-1);
    const memberValues = await withCrmPriority('reference', () => readHistory([...byTeam.values()].flat(),cutoff));
    const historyByMember = new Map(memberValues.map(value => [value.memberId,value]));
    const values = selected.map(team => ({
      teamId:team.id,
      ...historicalValueAverage((byTeam.get(team.id) ?? []).flatMap(member => {
        const value = historyByMember.get(member.id);
        return value ? [value] : [];
      }),cutoff),
    }));
    return {section,groupBy:'team',endDate:cutoff,values};
  }
  const targets = selected.map(team => {
    const members = byTeam.get(team.id) ?? [];
    const crmEmployeeIds = [...new Set(members.flatMap(member => member.crmEmployeeId ? [member.crmEmployeeId] : []))];
    const scope = {startDate,endDate,brand:brandForTeam(teams,team.id),crmEmployeeIds,bindingRequired:true};
    return {team,members,scope};
  });
  if (section === 'cycle') {
    const eligible=targets.filter(({scope,members})=>scope.crmEmployeeIds.length&&!members.some(member=>!member.crmEmployeeId));
    const cycles=await withCrmPriority('reference',()=>crm.dispatchCycleSummaries(eligible.map(({scope})=>scope)));
    const byTeam=new Map(eligible.map(({team},index)=>[team.id,cycles[index]]));
    return {section,groupBy:'team',values:targets.map(({team,members})=>{
      const cycle=byTeam.get(team.id);
      return {teamId:team.id,days:cycle?.days??null,samples:cycle?.samples??null,
        syncStatus:cycle?'SUCCESS':members.some(member=>!member.crmEmployeeId)?'UNBOUND':'UNAVAILABLE'};
    })};
  }
  if (section === 'deal-breakdown') {
    const rows = await comparisonDealBreakdown(crm,targets);
    const values = rows.map(({team,sameMonthFiledGmv,otherMonthFiledGmv}) =>
      ({teamId:team.id,sameMonthFiledGmv,otherMonthFiledGmv}));
    return {section,groupBy:'team',values};
  }
  if (section === 'projects') {
    const rows=await comparisonProjectRankings(crm,targets);
    const values=rows.map(({team,projects,status})=>({teamId:team.id,projects,status}));
    return {section,groupBy:'team',values};
  }
  if (section === 'cities') {
    const rows=await comparisonCityCoverage(crm,targets.map(target=>({...target,
      partial:target.members.some(hasMissingDispatchBinding),
    })));
    const values=rows.map(({team,cityReport,status})=>({teamId:team.id,cityReport,status}));
    return {section,groupBy:'team',values};
  }

  // Each CRM scope contains one team's distinct channels, even if several
  // employees are attached to the same channel.
  const bound = targets.filter(({scope}) => scope.crmEmployeeIds.length > 0);
  const summaries = bound.length ? await crm.facts('comparison',bound.map(({scope}) => scope)) : [];
  const summaryByTeam = new Map(bound.map(({team},index) => [team.id,summaries[index]]));
  const operatorTeam = new Map(targets.flatMap(({team,members}) =>
    members.filter(member => member.role === 'OPERATOR').map(member => [member.id,team.id] as const)));
  const messages = new Map<string,number>();
  for (const report of dailyReports) {
    const teamId = operatorTeam.get(report.userId);
    if (teamId && report.date >= startDate && report.date <= endDate) {
      messages.set(teamId,(messages.get(teamId) ?? 0) + report.privateMessages);
    }
  }
  const rows = targets.map(({team,members,scope}) => {
    const summary = summaryByTeam.get(team.id);
    const unboundOperators = members.filter(member => member.role === 'OPERATOR' && !member.crmEmployeeId).length;
    const warning = !scope.crmEmployeeIds.length ? '团队暂无已绑定的 CRM 员工 ID' : summary?.warning ?? summary?.funnelWarning;
    return {
      id:team.id,teamId:team.id,name:team.name,memberCount:members.length,syncStatus:summary?.syncStatus ?? 'STALE',warning,
      ...(unboundOperators && !warning ? {coverageNote:`${unboundOperators} 名组员待绑定 CRM`} : {}),
      ...comparisonMetrics(summary,messages.get(team.id) ?? 0),
    };
  });
  return {section,groupBy:'team',startDate,endDate,teams:comparisonTeamDirectory(teams,departments),rows,updatedAt:new Date().toISOString()};
}

function comparisonTeamDirectory(teams:StoredTeam[],departments:StoredDepartment[]) {
  return teams.map(team => ({
    id:team.id,name:team.name,brand:team.brand,departmentId:team.departmentId ?? null,
    departmentName:departments.find(department => department.id === team.departmentId)?.name ?? '未分配部门',
  }));
}
export async function readMemberComparison(
  {teams,members,startDate,endDate,section,requestedIds}:ComparisonQuery, context:ComparisonContext,
) {
  const {crm,departments,dailyReports,readHistory}=context;
  if (section !== 'performance') {
    if (typeof requestedIds !== 'string') return {error:'INVALID_SCOPE'};
    const ids = new Set(requestedIds.split(',').filter(Boolean));
    if (!ids.size || ids.size > 10) return {error:'INVALID_SCOPE'};
    const selected = members.filter(member => ids.has(member.id));
    if (ids.size !== selected.length) return {error:'OUTSIDE_SCOPE'};
    if (section === 'history') {
      const cutoff = shiftDate(`${endDate.slice(0,7)}-01`,-1);
      const values = await withCrmPriority('reference', () => readHistory(selected,cutoff));
      return {section,endDate:cutoff,values};
    }
    const targets = selected.map(member => ({
      memberId:member.id,
      scope:{
        startDate,endDate,brand:brandForMember(teams,member),
        crmEmployeeIds:member.crmEmployeeId ? [member.crmEmployeeId] : [],bindingRequired:true,
      },
    }));
    if (section === 'deal-breakdown') {
      const rows = await comparisonDealBreakdown(crm,targets);
      const values = rows.map(({memberId,sameMonthFiledGmv,otherMonthFiledGmv}) =>
        ({memberId,sameMonthFiledGmv,otherMonthFiledGmv}));
      return {section,values};
    }
    if (section === 'cities') {
      const rows=await comparisonCityCoverage(crm,targets);
      const values=rows.map(({memberId,cityReport,status})=>({memberId,cityReport,status}));
      return {section,values};
    }
    const rows=await comparisonProjectRankings(crm,targets);
    const values=rows.map(({memberId,projects,status})=>({memberId,projects,status}));
    return {section,values};
  }
  const bound=members.filter(member=>member.crmEmployeeId);
  // One scope batch, allowing the gateway's native employee grouping. Never
  // call the full weekly report for each row or sum member DISTINCT totals.
  const facts=await crm.facts('comparison',bound.map(member=>({startDate,endDate,brand:brandForMember(teams,member),crmEmployeeIds:[member.crmEmployeeId!],bindingRequired:true})));
  const byId=new Map(bound.map((member,index)=>[member.id,facts[index]]));
  const messages=new Map<string,number>();
  for(const report of dailyReports)if(report.date>=startDate&&report.date<=endDate)messages.set(report.userId,(messages.get(report.userId)??0)+report.privateMessages);
  return {section,startDate,endDate,teams:comparisonTeamDirectory(teams,departments),rows:members.map(member=>{
    const summary=byId.get(member.id),team=teams.find(team=>team.id===member.teamId);
    return {id:member.id,name:member.name,username:member.username,role:member.role,teamId:team!.id,joinedAt:beijingMemberDate(member.joinedAt),syncStatus:summary?.syncStatus??'STALE',warning:!member.crmEmployeeId?'待绑定 CRM 员工 ID':summary?.warning??summary?.funnelWarning,...comparisonMetrics(summary,messages.get(member.id)??0)};
  }),updatedAt:new Date().toISOString()};
}
