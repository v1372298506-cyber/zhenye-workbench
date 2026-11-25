import type { goalProgress } from './goal-progress';

export function conversionMetrics(values:Record<string,number>|undefined) {
  const ratio=(a:number|undefined,b:number|undefined,scale=100)=>a===undefined||b===undefined||b<=0?undefined:a/b*scale;
  const denominator=values&&Object.prototype.hasOwnProperty.call(values,'rate_total_customers')?values.rate_total_customers:values?.total_customers;
  return {validRate:ratio(values?.valid_leads,values?.total_customers),dispatchRate:ratio(values?.first_dispatch_customers,denominator),dealRate:ratio(values?.dispatch_deal_customers,values?.dispatch_customers),orderValue:ratio(values?.gmv,values?.deal_orders,1)};
}

export function memberGoalState(items:ReturnType<typeof goalProgress>[]) {
  const configured=items.filter(item=>item.target!==undefined);
  if(!configured.length)return 'UNSET';
  if(configured.some(item=>item.state==='UNAVAILABLE'))return 'UNAVAILABLE';
  if(configured.some(item=>item.state==='BEHIND'))return 'BEHIND';
  if(configured.every(item=>item.state==='DONE'))return 'DONE';
  return 'ON_TRACK';
}
