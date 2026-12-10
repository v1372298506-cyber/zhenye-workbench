import { qualityDistribution } from './customer-quality';
import type { GatewayScope, MetricSummary } from './crm-gateway';
import { brandForTeam } from './crm-brand-scope';
import { confirmedFirstDispatch, isDispatchWarningMember } from './dispatch-warnings';
import { onboardingDispatchTarget } from './onboarding-lead-target';
import { beijingMemberDate, shiftDate } from './report-period';
import type { StoredMember, StoredTeam } from './store';

type Vacation = {memberId:string; startDate:string; endDate:string};
type Status = 'EXEMPT'|'BELOW_THRESHOLD'|'PENDING'|'ON_LEAVE'|'NOT_REQUIRED';
type Period = {startDate:string; endDate:string; workdays:[string,string]};
type Row = {
  memberId:string; name:string; teamName:string;
  dayNumber:number|null; target:number|null; period:Period|null;
  firstDispatchCustomers:number|null; highStarCustomers:number|null; status:Status;
};
type ReadCounts = (scopes:GatewayScope[])=>Promise<Array<MetricSummary|undefined>>;
const OVERTIME_PAGE_SIZE=10;
const HIGH_STAR_TARGET=3;

function overtimePeriod(joinedDate:string,today:string,isOnLeave:(date:string)=>boolean):Period|null {
  const endDate=shiftDate(today,-1);
  let lastWorkday:string|undefined;
  for(let day=endDate;day>=joinedDate;day=shiftDate(day,-1)){
    if(isOnLeave(day))continue;
    if(lastWorkday)return {startDate:day,endDate,workdays:[day,lastWorkday]};
    lastWorkday=day;
  }
  return null;
}

function overtimeAssessment(target:number,firstDispatch:MetricSummary|undefined,quality:MetricSummary|undefined){
  const total=confirmedFirstDispatch(firstDispatch);
  const rated=qualityDistribution(quality,false);
  const firstDispatchCustomers=total??rated.firstDispatchCustomers;
  const sameTotal=total===null||total===rated.firstDispatchCustomers;
  const highStarCustomers=sameTotal&&rated.stars?rated.stars[2]+rated.stars[3]:null;
  const status:Status=(firstDispatchCustomers!==null&&firstDispatchCustomers>=target)
    ||(highStarCustomers!==null&&highStarCustomers>=HIGH_STAR_TARGET)?'EXEMPT'
    :firstDispatchCustomers===null||highStarCustomers===null?'PENDING':'BELOW_THRESHOLD';
  return {status,firstDispatchCustomers,highStarCustomers};
}

export async function readDispatchOvertime(
  teams:StoredTeam[], members:StoredMember[], today:string, page:number, memberId:string|undefined,
  readVacations:(memberIds:string[],today:string)=>Promise<Vacation[]>, readTotals:ReadCounts, readQuality:ReadCounts,
){
  const teamById=new Map(teams.map(team=>[team.id,team]));
  const roster=members.filter(member=>isDispatchWarningMember(member)&&
    (!memberId||member.id===memberId)&&member.teamId&&teamById.has(member.teamId));
  roster.sort((a,b)=>a.name.localeCompare(b.name,'zh-CN')||a.id.localeCompare(b.id));
  const offset=(page-1)*OVERTIME_PAGE_SIZE;
  const selected=roster.slice(offset,offset+OVERTIME_PAGE_SIZE);
  const vacations=selected.length?await readVacations(selected.map(member=>member.id),today):[];
  const scopes:GatewayScope[]=[];
  const indices:number[]=[];
  const rows=selected.map((member,index):Row=>{
    const joinedDate=Number.isFinite(Date.parse(member.joinedAt))?beijingMemberDate(member.joinedAt):null;
    const dayNumber=joinedDate&&joinedDate<=today?onboardingDispatchTarget(member.joinedAt,today).dayNumber:null;
    const isOnLeave=(date:string)=>vacations.some(vacation=>vacation.memberId===member.id&&vacation.startDate<=date&&vacation.endDate>=date);
    const target=dayNumber!==null&&dayNumber>=15?(dayNumber>=22?5:4):null;
    const status:Status=isOnLeave(today)?'ON_LEAVE':dayNumber!==null&&dayNumber<15?'NOT_REQUIRED':'PENDING';
    const period=target!==null&&joinedDate&&status==='PENDING'?overtimePeriod(joinedDate,today,isOnLeave):null;
    if(period&&member.crmEmployeeId){
      scopes.push({brand:brandForTeam(teams,member.teamId),crmEmployeeIds:[member.crmEmployeeId],
        bindingRequired:true,startDate:period.startDate,endDate:period.endDate});
      indices.push(index);
    }
    return {memberId:member.id,name:member.name,teamName:teamById.get(member.teamId??'')?.name??'',
      dayNumber,target,period,firstDispatchCustomers:null,highStarCustomers:null,status};
  });
  if(scopes.length){
    const [totals,quality]=await Promise.all([
      readTotals(scopes).catch(()=>[]),readQuality(scopes).catch(()=>[]),
    ]);
    for(const [scopeIndex,rowIndex] of indices.entries()){
      const row=rows[rowIndex];
      Object.assign(row,overtimeAssessment(row.target!,totals[scopeIndex],quality[scopeIndex]));
    }
  }
  return {section:'overtime' as const,date:today,page,pageSize:OVERTIME_PAGE_SIZE,total:roster.length,rows};
}
