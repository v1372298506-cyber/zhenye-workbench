import {visibleTeamsFor} from './access-scope';
import {managedDepartmentTeams} from './department-access';
import {weeklyRate,consistentAverageOrderValue} from './weekly-report';
import {historicalDispatchCustomerValue} from './historical-dispatch-value';
import type {StoredTeam,StoredDepartment} from './store';
import type {MetricSummary} from './crm-gateway';

/** A department lead may compare all managed groups, regardless of the currently entered group. */
export function comparisonTeams(actor:any,teams:StoredTeam[],departments:StoredDepartment[]){
  const managed=new Set(managedDepartmentTeams(actor,departments,teams).map(team=>team.id));
  return managed.size&&!['SUPER_ADMIN','ZHENYAN_ADMIN','YEMEI_ADMIN'].includes(actor.role)
    ? teams.filter(team=>managed.has(team.id)):visibleTeamsFor(actor,teams);
}
export function comparisonMetrics(summary:MetricSummary|undefined,privateMessages:number){
  const read=(key:string)=>{const value=summary?.values[key];return summary?.syncStatus==='SUCCESS'&&!summary.warning&&typeof value==='number'&&Number.isFinite(value)&&value>=0?value:null;};
  const totalCustomers=read('total_customers'),validLeads=read('valid_leads'),dispatchCustomers=read('dispatch_customers'),gmv=read('gmv'),dealCustomers=read('deal_customers'),arrivals=read('arrival_customers');
  return {totalCustomers,acquisitionRate:totalCustomers===null?null:weeklyRate(totalCustomers,privateMessages),validLeads,validRate:totalCustomers===null||validLeads===null?null:weeklyRate(validLeads,totalCustomers),firstDispatchCustomers:read('first_dispatch_customers'),dispatchRate:read('dispatch_rate'),wechatPassRate:read('wechat_pass_rate'),arrivalCustomers:arrivals,arrivalRate:arrivals===null||dispatchCustomers===null||dispatchCustomers<=0?null:weeklyRate(arrivals,dispatchCustomers),arrivalDealRate:arrivals===null||arrivals<=0||dealCustomers===null?null:weeklyRate(dealCustomers,arrivals),gmv,dealCustomers,averageOrderValue:summary?.metricSource!=='OPEN_PLATFORM_QUERY'||gmv===null||read('deal_orders')===null?null:consistentAverageOrderValue(gmv,read('deal_orders')),periodDispatchValue:gmv===null||dispatchCustomers===null?null:historicalDispatchCustomerValue(gmv,dispatchCustomers)};
}

export function validComparisonPeriod(start:string,end:string,today:string){
 const valid=(value:string)=>/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
 return valid(start)&&valid(end)&&start<=end&&end<=today;
}
