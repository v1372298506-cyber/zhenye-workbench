import type { MetricSummary } from './crm-gateway';

/** No CRM contact data, no cache; caller supplies its already-authorized roster. */
export function personalBenchmark(members:Array<{id:string}>,reports:Array<{userId:string;date:string;privateMessages:number}>,accounts:Array<{userId:string;status:string;platform:string}>,date:string,summary:MetricSummary){
  const ids=new Set(members.map(member=>member.id));
  const count=members.length, divisor=Math.max(1,count);
  const messages=reports.filter(report=>report.date===date&&ids.has(report.userId)).reduce((sum,report)=>sum+report.privateMessages,0);
  const readable=summary.syncStatus==='SUCCESS'&&!summary.warning;
  const customers=readable?summary.values.total_customers:undefined;
  return {memberCount:count,accountAverage:Math.round(accounts.filter(item=>ids.has(item.userId)&&item.status==='NORMAL'&&['抖音','小红书'].includes(item.platform)).length/divisor*100)/100,privateMessageAverage:Math.round(messages/divisor*100)/100,customerAverage:customers===undefined?null:Math.round(customers/divisor*100)/100,conversionRate:customers===undefined?null:messages?Math.round(customers/messages*10000)/100:0};
}
