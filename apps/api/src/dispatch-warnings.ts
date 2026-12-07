import {visibleTeamsFor} from './access-scope';
import {departmentAdminScope} from './department-access';
import type {StoredDepartment,StoredGoal,StoredMember,StoredTeam} from './store';
import {yesterdayLeadCompletion,type LeadCompletionDay} from './yesterday-lead-completion';

export type DispatchWarningRow={
  memberId:string;
  missedDays:number|null;
  yesterday:number|null;
  target:number;
  sevenDayCount:number|null;
  belowTarget:boolean;
  pending?:boolean;
  history?:LeadCompletionDay[];
  sourceEmployeeId?:string;
  sourceBrand?:string;
  rollingEligible?:boolean;
  monthCount?:number|null;
};
export type DispatchWarningKind='YESTERDAY'|'MISSED_2'|'MISSED_3'|'LOW_7';
export type DispatchWarningDay={
  teamId:string; sourceDate:string; rows:DispatchWarningRow[];
  pendingCount:number; retryable:boolean; checkedAt:Date;
};
export const dispatchWarningLabels:Record<DispatchWarningKind,string>={
  YESTERDAY:'昨日未完成',
  MISSED_2:'连续 2 天未完成',
  MISSED_3:'连续 3 天及以上未完成',
  LOW_7:'近 7 天首次派单不超过 7 人',
};
export const dispatchWarningsFor=(row:DispatchWarningRow):DispatchWarningKind[]=>[
  ...(row.belowTarget?['YESTERDAY' as const]:[]),
  ...((row.missedDays??0)>=3?['MISSED_3' as const]:(row.missedDays??0)===2?['MISSED_2' as const]:[]),
  ...(row.sevenDayCount!==null&&row.sevenDayCount<=7?['LOW_7' as const]:[]),
];

export function monthlyDispatchTargets(goals:StoredGoal[],date:string){
  return new Map(goals.flatMap(goal=>goal.scope==='USER'&&goal.userId&&goal.metricCode==='first_dispatch_customers'
    &&goal.month===date.slice(0,7)&&Number.isSafeInteger(goal.target)&&goal.target>0?[[goal.userId,goal.target] as const]:[]));
}

export function dispatchWarningWithSchedule(row:DispatchWarningRow,dates:string[],onVacation:(date:string)=>boolean){
  const onLeave=onVacation(dates[0]);
  const rollingPending=!!row.rollingEligible&&row.sevenDayCount===null;
  if(row.history){
    const completion=yesterdayLeadCompletion(row.history.map(day=>({...day,onLeave:onVacation(day.date)})));
    const belowTarget=completion.status==='BELOW_TARGET';
    const pending=rollingPending||completion.status==='UNAVAILABLE'||(belowTarget&&completion.consecutiveMissedDays===null);
    return {...row,onLeave,belowTarget,missedDays:completion.consecutiveMissedDays,pending};
  }
  // Old snapshots only kept the computed streak. Apply any newly saved rest day
  // that can shorten it until background work captures the underlying daily counts.
  const restIndex=dates.findIndex(onVacation);
  const missedDays=restIndex>=0&&row.missedDays!==null?Math.min(row.missedDays,restIndex):row.missedDays;
  return {...row,onLeave,belowTarget:!onLeave&&row.belowTarget,missedDays:onLeave?0:missedDays,
    pending:onLeave?rollingPending&&!!row.pending:!!row.pending};
}

export function isDispatchWarningMember(member:StoredMember){
  return member.role==='OPERATOR'&&
    (member.employmentStatus==='IN_SERVICE'||(member.employmentStatus==null&&member.active&&!member.leftAt));
}

export function dispatchWarningScope(actor:StoredMember,teams:StoredTeam[],departments:StoredDepartment[]){
  const department=departmentAdminScope(actor,departments,teams);
  if(department)return teams.filter(team=>department.teamIds.has(team.id));
  return actor.role==='OPERATOR'?[]:visibleTeamsFor(actor,teams);
}

export function confirmedFirstDispatch(result:{syncStatus:string;warning?:string;values:Record<string,number>}|undefined){
  const count=result?.values.first_dispatch_customers;
  return result?.syncStatus==='SUCCESS'&&!result.warning&&typeof count==='number'&&Number.isSafeInteger(count)&&count>=0?count:null;
}


export function confirmedWarningHistory(days:DispatchWarningDay[],members:StoredMember[],sourceDate:string,brandFor:(member:StoredMember)=>string){
  const byMember=new Map(members.map(member=>[member.id,member]));
  const counts=new Map<string,number>();
  for(const day of days){
    if(day.sourceDate!==sourceDate)continue;
    for(const row of day.rows){
      const member=byMember.get(row.memberId);
      if(!member?.crmEmployeeId||member.teamId!==day.teamId||row.sourceEmployeeId!==member.crmEmployeeId||row.sourceBrand!==brandFor(member))continue;
      for(const {date,validLeads,reliable} of row.history??[]){
        if(reliable&&typeof validLeads==='number'&&Number.isSafeInteger(validLeads)&&validLeads>=0){
          counts.set(member.id+':'+date,validLeads);
        }
      }
    }
  }
  return counts;
}
