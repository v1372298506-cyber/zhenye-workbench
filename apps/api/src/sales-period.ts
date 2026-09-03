export function salesPeriod(start:string,end:string,today:string) {
  const valid=(v:string)=>/^\d{4}-\d{2}-\d{2}$/.test(v??'')&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
  if(!valid(start)||!valid(end)||start>end||end>today)throw new Error('INVALID_DATE_RANGE');
  if((Date.parse(end)-Date.parse(start))/86400000>366)throw new Error('DATE_RANGE_TOO_LONG');
  const previous=(value:string)=>{const [y,m,d]=value.split('-').map(Number);const days=new Date(Date.UTC(y,m-1,0)).getUTCDate();return new Date(Date.UTC(y,m-2,Math.min(d,days))).toISOString().slice(0,10);};
  const fullMonth=start.slice(0,7)===end.slice(0,7)&&start.endsWith('-01')&&Number(end.slice(8))===new Date(Date.UTC(Number(end.slice(0,4)),Number(end.slice(5,7)),0)).getUTCDate();
  const previousStart=previous(start);
  const previousEnd=fullMonth?new Date(Date.UTC(Number(previousStart.slice(0,4)),Number(previousStart.slice(5,7)),0)).toISOString().slice(0,10):previous(end);
  return {startDate:start,endDate:end,previousStart,previousEnd};
}
