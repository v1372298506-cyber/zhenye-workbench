export type LeadCompletionDay = { date:string; validLeads:number|null; reliable:boolean; target:number; onLeave?:boolean };

export function yesterdayLeadCompletion(days:LeadCompletionDay[]) {
  const [yesterday,...previous]=days;
  if(yesterday?.onLeave)return { status:'ON_LEAVE' as const, missing:0, consecutiveMissedDays:0 };
  if(!yesterday||!yesterday.reliable||yesterday.validLeads===null) return { status:'UNAVAILABLE' as const, missing:null, consecutiveMissedDays:null };
  if(yesterday.target<=0)return { status:'NOT_REQUIRED' as const, missing:0, consecutiveMissedDays:0 };
  if(yesterday.validLeads>=yesterday.target) return { status:'COMPLETED' as const, missing:0, consecutiveMissedDays:0 };
  let consecutiveMissedDays=1;
  for(const day of previous) {
    if(day.onLeave) break;
    if(day.target<=0||day.validLeads!==null&&day.validLeads>=day.target) break;
    if(!day.reliable||day.validLeads===null) return { status:'BELOW_TARGET' as const, missing:Math.max(0,yesterday.target-yesterday.validLeads), consecutiveMissedDays:null };
    consecutiveMissedDays++;
  }
  return { status:'BELOW_TARGET' as const, missing:Math.max(0,yesterday.target-yesterday.validLeads), consecutiveMissedDays };
}
