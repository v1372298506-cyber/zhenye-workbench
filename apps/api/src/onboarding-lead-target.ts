export type OnboardingLeadStage = 'FIRST_WEEK'|'SECOND_WEEK'|'STEADY';
export type OnboardingLeadTarget = { dayNumber:number; target:number; stage:OnboardingLeadStage; label:string };

const calendarDay=(value:string)=>{
  const instant=new Date(value);
  if(Number.isNaN(instant.getTime()))return null;
  return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(instant);
};
const dayOffset=(from:string,to:string)=>{
  const [fromYear,fromMonth,fromDay]=from.split('-').map(Number),[toYear,toMonth,toDay]=to.split('-').map(Number);
  return Math.round((Date.UTC(toYear,toMonth-1,toDay)-Date.UTC(fromYear,fromMonth-1,fromDay))/86_400_000);
};

/** New-hire minimum daily valid-lead requirement, based on Beijing calendar days. */
export function onboardingLeadTarget(joinedAt:string,date:string):OnboardingLeadTarget {
  const joinedDate=calendarDay(joinedAt);
  const dayNumber=joinedDate?dayOffset(joinedDate,date)+1:15;
  if(dayNumber<=7)return {dayNumber:Math.max(1,dayNumber),target:0,stage:'FIRST_WEEK',label:'入职首周适应期'};
  if(dayNumber<=14)return {dayNumber,target:2,stage:'SECOND_WEEK',label:'入职第二周'};
  return {dayNumber,target:4,stage:'STEADY',label:'第三周起稳定要求'};
}
