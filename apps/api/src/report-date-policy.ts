export function reportWriteError(today:string,date:string,status?:string|null){
  // 当天结束后统一在次日填报，避免晚间工作数据被过早锁定。
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||date>=today||date.slice(0,7)!==today.slice(0,7))return 'YESTERDAY_OR_EARLIER_REQUIRED';
  if(date!==today&&status==='APPROVED')return 'APPROVED_REPORT_LOCKED';
  return null;
}
