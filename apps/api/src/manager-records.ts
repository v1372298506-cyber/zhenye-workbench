import {newcomerStatus} from './onboarding-lead-target';

type Member={id:string;name:string;joinedAt:string;crmEmployeeId?:string|null};
/** Only caller-authorized members, workbench records, and explicit unknown CRM. */
export function managerRecords(date:string,teamId:string,members:Member[],accounts:Array<{userId:string;status:string;platform:string}>,reports:Array<{userId:string;date:string;privateMessages:number;updatedAt:string;status:string}>,vacations:Array<{memberId:string;note?:string|null}>){
  const counts=new Map<string,number>();
  for(const account of accounts)if(account.status==='NORMAL'&&['抖音','小红书'].includes(account.platform))counts.set(account.userId,(counts.get(account.userId)??0)+1);
  const byMember=new Map(reports.filter(report=>report.date===date).map(report=>[report.userId,report]));
  const onLeave=new Map(vacations.map(item=>[item.memberId,item.note??null]));
  return {date,teamId,recordsOnly:true as const,rows:members.map(member=>{
    const report=byMember.get(member.id);
    return {memberId:member.id,name:member.name,newcomer:newcomerStatus(member.joinedAt,date),accountCount:counts.get(member.id)??0,privateMessages:report?.privateMessages??null,reportUpdatedAt:report?.updatedAt??null,reportStatus:report?.status??null,onLeave:onLeave.has(member.id),vacationNote:onLeave.get(member.id)??null,crmBound:!!member.crmEmployeeId,totalCustomers:null,validLeads:null,conversionRate:null,assessmentStatus:'PENDING' as const};
  })};
}
