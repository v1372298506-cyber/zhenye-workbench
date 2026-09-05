export function calculateDailyGuidance(target:number,monthActual:number,todayActual:number,date:string){
  const safeTarget=Math.max(0,target),safeMonth=Math.max(0,monthActual),safeToday=Math.max(0,todayActual);
  const day=Number(date.slice(8,10)),daysInMonth=new Date(Number(date.slice(0,4)),Number(date.slice(5,7)),0).getDate();
  const remainingOperatingDays=Math.max(1,daysInMonth-day+1),beforeToday=Math.max(0,safeMonth-safeToday);
  const suggestedToday=safeTarget?Math.ceil(Math.max(0,safeTarget-beforeToday)/remainingOperatingDays):0;
  return {suggestedToday,remainingToday:Math.max(0,suggestedToday-safeToday),remainingOperatingDays};
}
