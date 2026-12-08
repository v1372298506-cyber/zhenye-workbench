import type { GatewayScope } from './crm-gateway';

const validDate=(value:unknown):value is string=>{
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||value.startsWith('0000-'))return false;
  const stamp=new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(stamp.valueOf())&&stamp.toISOString().slice(0,10)===value;
};

/** Match buildGatewayQuery/query_range precedence, not a guessed "as of today". */
export function summaryDateWindow(scope:GatewayScope):{startDate:string;endDate:string}|undefined{
  if(scope.startDate&&scope.endDate){
    return validDate(scope.startDate)&&validDate(scope.endDate)&&scope.startDate<=scope.endDate?
      {startDate:scope.startDate,endDate:scope.endDate}:undefined;
  }
  // The wire builder preserves an empty date through ?? even though it picks
  // the month field. Do not alias that invalid month:"" to a valid month.
  if(scope.date!=null)return validDate(scope.date)?{startDate:scope.date,endDate:scope.date}:undefined;
  if(typeof scope.month!=='string'||!/^\d{4}-\d{2}$/.test(scope.month))return undefined;
  const first=`${scope.month}-01`;
  if(!validDate(first))return undefined;
  const last=new Date(`${first}T00:00:00.000Z`);
  last.setUTCMonth(last.getUTCMonth()+1);
  last.setUTCDate(0);
  return {startDate:first,endDate:last.toISOString().slice(0,10)};
}

/** Pending equality only: do not retain a completed business result under this key. */
export function summaryScopeKey(scope:GatewayScope):string{
  const window=summaryDateWindow(scope);
  const dates=window?{kind:'window',...window}:{kind:'unparsed',month:scope.month,date:scope.date,startDate:scope.startDate,endDate:scope.endDate};
  return JSON.stringify({dates,brand:scope.brand??'ZHENYAN',crmEmployeeIds:[...new Set(scope.crmEmployeeIds??[])].sort(),bindingRequired:!!scope.bindingRequired,allowCurrentSnapshot:!!scope.allowCurrentSnapshot});
}
