import {visibleTeamsFor} from './access-scope';
import {managedDepartmentTeams} from './department-access';
import type {StoredDepartment,StoredMember,StoredTeam} from './store';

export type DispatchWarningRow={
  memberId:string;
  missedDays:number|null;
  yesterday:number|null;
  target:number;
  sevenDayCount:number|null;
  belowTarget:boolean;
  pending?:boolean;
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

export function isDispatchWarningMember(member:StoredMember){
  return member.role==='OPERATOR'&&
    (member.employmentStatus==='IN_SERVICE'||(member.employmentStatus==null&&member.active&&!member.leftAt));
}

export function dispatchWarningScope(actor:StoredMember,teams:StoredTeam[],departments:StoredDepartment[]){
  const visible=actor.role==='OPERATOR'?[]:visibleTeamsFor(actor,teams);
  if(actor.role!=='MANAGER'&&actor.role!=='OPERATOR')return visible;
  const allowed=new Set([...visible,...managedDepartmentTeams(actor,departments,teams)].map(team=>team.id));
  return teams.filter(team=>allowed.has(team.id));
}

export function confirmedFirstDispatch(result:{syncStatus:string;warning?:string;values:Record<string,number>}|undefined){
  const count=result?.values.first_dispatch_customers;
  return result?.syncStatus==='SUCCESS'&&!result.warning&&typeof count==='number'&&Number.isSafeInteger(count)&&count>=0?count:null;
}
