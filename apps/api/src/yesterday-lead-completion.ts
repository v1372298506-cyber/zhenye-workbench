export type LeadCompletionDay = { date:string; validLeads:number|null; reliable:boolean };

export function yesterdayLeadCompletion(days:LeadCompletionDay[], target=4) {
  const [yesterday,...previous]=days;
  if(!yesterday||!yesterday.reliable||yesterday.validLeads===null) return { status:'UNAVAILABLE' as const, missing:null, consecutiveMissedDays:null };
  if(yesterday.validLeads>=target) return { status:'COMPLETED' as const, missing:0, consecutiveMissedDays:0 };
  let consecutiveMissedDays=1;
  for(const day of previous) {
    if(!day.reliable||day.validLeads===null) return { status:'BELOW_TARGET' as const, missing:Math.max(0,target-yesterday.validLeads), consecutiveMissedDays:null };
    if(day.validLeads>=target) break;
    consecutiveMissedDays++;
  }
  return { status:'BELOW_TARGET' as const, missing:Math.max(0,target-yesterday.validLeads), consecutiveMissedDays };
}
