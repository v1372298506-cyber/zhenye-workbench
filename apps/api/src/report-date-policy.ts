export function reportWriteError(today:string,date:string,status?:string|null){
  // 当天结束后统一在次日填报，避免晚间工作数据被过早锁定。
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||date>=today)return 'YESTERDAY_OR_EARLIER_REQUIRED';
  // 每月第一天仍要允许补写“昨天”（即上月最后一天），不能让月末工作数据丢失；
  // 其他跨月旧日报继续收口，避免无限期改写历史数据。
  const yesterday=new Date(`${today}T00:00:00Z`);
  yesterday.setUTCDate(yesterday.getUTCDate()-1);
  const yesterdayText=yesterday.toISOString().slice(0,10);
  if(date.slice(0,7)!==today.slice(0,7)&&date!==yesterdayText)return 'YESTERDAY_OR_EARLIER_REQUIRED';
  if(date!==today&&status==='APPROVED')return 'APPROVED_REPORT_LOCKED';
  return null;
}
