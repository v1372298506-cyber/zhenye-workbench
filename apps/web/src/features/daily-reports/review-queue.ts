import type {DailyReport} from '../../types';

export type ReviewFilter='PENDING'|'MISSING'|'NEEDS补充'|'APPROVED'|'ALL';
export const reviewStatusLabel=(status:string)=>({PENDING:'待核验',MISSING:'未提交','NEEDS补充':'待补充',APPROVED:'已通过',ON_LEAVE:'休假免填'}[status]??'待确认');
export const filterReviewReports=(rows:DailyReport[],filter:ReviewFilter,query:string,names:Map<string,string>)=>{
 const keyword=query.trim().toLocaleLowerCase();
 return rows.filter(row=>(filter==='ALL'||String(row.status)===filter)&&(!keyword||`${row.memberName??''} ${names.get(row.userId)??''}`.toLocaleLowerCase().includes(keyword)));
};
/** The next review stays in the visible member queue and never selects the just-saved report. */
export function nextReviewReport(rows:DailyReport[],memberIds:string[],currentUserId:string,filter:ReviewFilter,query:string,names:Map<string,string>){
 const index=memberIds.indexOf(currentUserId),ordered=index<0?memberIds:memberIds.slice(index+1).concat(memberIds.slice(0,index));
 const visible=filterReviewReports(rows,filter,query,names);
 return ordered.map(id=>visible.find(row=>row.userId===id)).find(row=>row&&row.userId!==currentUserId&&['PENDING','NEEDS补充'].includes(row.status));
}
