export type AlertLight = 'GREEN'|'YELLOW'|'RED'|'GRAY';

export type TrendStatus = 'OBSERVING'|'YELLOW'|'RED'|'RECOVERING'|'GREEN';
export function nextTrendState(previous:{status:string;sourceDate:string;consecutiveAbnormal:number;consecutiveRecovery:number}|undefined,input:{date:string;abnormal:boolean;severe:boolean}) {
  if(previous?.sourceDate===input.date)return {status:previous.status as TrendStatus,consecutiveAbnormal:previous.consecutiveAbnormal,consecutiveRecovery:previous.consecutiveRecovery};
  if(input.abnormal){const count=(previous&&previous.status!=='GREEN'&&previous.status!=='RECOVERING'?previous.consecutiveAbnormal:0)+1;return {status:(input.severe||count>=3?'RED':count>=2?'YELLOW':'OBSERVING') as TrendStatus,consecutiveAbnormal:count,consecutiveRecovery:0};}
  if(previous&&previous.status!=='GREEN'){const count=previous.consecutiveRecovery+1;return {status:(count>=2?'GREEN':'RECOVERING') as TrendStatus,consecutiveAbnormal:previous.consecutiveAbnormal,consecutiveRecovery:count};}
  return {status:'GREEN' as TrendStatus,consecutiveAbnormal:0,consecutiveRecovery:0};
}

export function alertLight(input:{followUpStatuses:string[];alertLevels:string[];dataComplete:boolean}):AlertLight {
  // 已建立的管理跟进是对异常的处理状态：未逾期时应展示为黄灯“跟进中”，
  // 逾期才回到红灯。否则组长已处理，卡片仍显示原始红灯，会造成“点了没用”的误解。
  if(input.followUpStatuses.includes('RED'))return 'RED';
  if(input.followUpStatuses.includes('YELLOW'))return 'YELLOW';
  if(input.alertLevels.includes('RED'))return 'RED';
  if(input.alertLevels.includes('YELLOW'))return 'YELLOW';
  if(!input.dataComplete)return 'GRAY';
  return 'GREEN';
}
