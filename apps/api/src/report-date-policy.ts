export function reportWriteError(today:string,date:string,status?:string|null){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||date>today||date.slice(0,7)!==today.slice(0,7))return 'ONLY_CURRENT_MONTH_ALLOWED';
  if(date!==today&&status==='APPROVED')return 'APPROVED_REPORT_LOCKED';
  return null;
}
