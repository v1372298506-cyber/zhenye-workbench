type ConversionRow = { privateMessages:number; totalCustomers:number; reportUpdatedAt:string|null; syncStatus:string };

export function conversionSample(row:ConversionRow) {
  return !!row.reportUpdatedAt && row.privateMessages>0 && row.syncStatus==='SUCCESS';
}

export function teamConversion(rows:ConversionRow[]) {
  const sample=rows.filter(conversionSample);
  const messages=sample.reduce((sum,row)=>sum+row.privateMessages,0);
  return { rate:messages?Math.round(sample.reduce((sum,row)=>sum+row.totalCustomers,0)/messages*10_000)/100:0, count:sample.length };
}

export function memberLight(followUps:Array<{status:string}>,hasAlerts:boolean) {
  if(followUps.some(item=>item.status==='RED'))return 'RED';
  if(followUps.some(item=>item.status==='YELLOW'))return 'YELLOW';
  if(followUps.length&&followUps.every(item=>item.status==='GREEN'))return 'GREEN';
  return hasAlerts?'YELLOW':'GREEN';
}

export function followUpAchieved(item:{status:string;resolvedAt:unknown;submissionStatus:unknown;targetValue:number},current:number,reliable:boolean) {
  return (item.status==='GREEN'&&!!item.resolvedAt)||['APPROVED','AUTO_APPROVED'].includes(String(item.submissionStatus))||(reliable&&item.submissionStatus!=='REJECTED'&&current>=item.targetValue);
}
