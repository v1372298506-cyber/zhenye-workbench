export type OnboardingLeadStage = 'FIRST_WEEK'|'SECOND_WEEK'|'STEADY';
export type OnboardingLeadTarget = { dayNumber:number; target:number; stage:OnboardingLeadStage; label:string };
export type NewcomerStatus = { isNewcomer:boolean; dayNumber:number; label:string };
export const NEWCOMER_PERIOD_DAYS = 30;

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

/** A member stays visibly marked as a newcomer for their first 30 Beijing calendar days. */
export function newcomerStatus(joinedAt:string,date:string):NewcomerStatus {
  const target=onboardingLeadTarget(joinedAt,date);
  if(target.dayNumber<=7)return {isNewcomer:true,dayNumber:target.dayNumber,label:'新人 · 首周'};
  if(target.dayNumber<=14)return {isNewcomer:true,dayNumber:target.dayNumber,label:'新人 · 第二周'};
  if(target.dayNumber<=NEWCOMER_PERIOD_DAYS)return {isNewcomer:true,dayNumber:target.dayNumber,label:'新人 · 成长期'};
  return {isNewcomer:false,dayNumber:target.dayNumber,label:''};
}

/** Daily first-dispatch minimum for both brands. Old lead rules remain available for history. */
export function onboardingDispatchTarget(joinedAt:string,date:string):OnboardingLeadTarget {
  const dayNumber=calendarDay(joinedAt)?onboardingLeadTarget(joinedAt,date).dayNumber:22;
  if(dayNumber<=14)return {dayNumber,target:0,stage:'FIRST_WEEK',label:'入职前两周适应期'};
  if(dayNumber<=21)return {dayNumber,target:2,stage:'SECOND_WEEK',label:'入职第三周'};
  return {dayNumber,target:3,stage:'STEADY',label:'第四周起派单要求'};
}
export function dailyDispatchGoal<T extends {userId:string;date:string;metricCode?:string}>(goals:T[],userId:string,date:string):T|undefined {
  const eligible=goals.filter(goal=>goal.metricCode==='first_dispatch_customers'&&goal.userId===userId);
  return eligible.find(goal=>goal.date===date)??eligible.find(goal=>goal.date==='LONG_TERM');
}
