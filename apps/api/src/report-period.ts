import type { StoredMember } from './store';

export const asShanghaiDate = (value:Date) => new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(value);
export const shanghaiDate = () => asShanghaiDate(new Date());
export const shanghaiMonth = () => shanghaiDate().slice(0,7);
export const shiftMonth = (month:string,offset:number) => { const [year,value]=month.split('-').map(Number);const date=new Date(Date.UTC(year,value-1+offset,1));return `${date.getUTCFullYear()}-${String(date.getUTCMonth()+1).padStart(2,'0')}`; };
export const shiftDate = (value:string,offset:number) => {const [year,month,day]=value.split('-').map(Number);const date=new Date(Date.UTC(year,month-1,day+offset));return date.toISOString().slice(0,10);};
export const beijingMemberDate = (value?:string|null) => value ? asShanghaiDate(new Date(value)) : null;
export const memberInPeriod = (member:{joinedAt?:string|null;leftAt?:string|null},startDate:string,endDate:string) => {
  const joinedAt=beijingMemberDate(member.joinedAt);
  const leftAt=beijingMemberDate(member.leftAt);
  return !!joinedAt&&joinedAt<=endDate&&(!leftAt||leftAt>=startDate);
};
// Unbound records archived on their manual start date do not contribute to CRM coverage.
export const hasMissingDispatchBinding = (member:StoredMember) => !member.crmEmployeeId && !(
  !member.active && member.employmentStatus==='LEFT' && member.joinedAtSource==='MANUAL' &&
  member.leftAt && beijingMemberDate(member.joinedAt)===beijingMemberDate(member.leftAt)
);
export const isCurrentTeamMember = (member:{active:boolean;employmentStatus?:string|null}) => member.active && member.employmentStatus !== 'LEFT';

export const monthEnd = (month: string) => shiftDate(`${shiftMonth(month, 1)}-01`, -1);
export const snapshotCacheMs = (endDate:string) => endDate<shanghaiDate()?Math.max(300_000,new Date(`${shiftDate(shanghaiDate(),1)}T00:05:00+08:00`).getTime()-Date.now()):undefined;
