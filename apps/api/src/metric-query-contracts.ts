/** Fixed response contracts, never log values or apply decisions to tutorial text. */
const record=(value:unknown):value is Record<string,any>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const fields=(value:unknown,names:string[])=>record(value)&&names.every(name=>typeof value[name]==='number'&&Number.isFinite(value[name])&&value[name]>=0);
const core=['total_customers','valid_leads','dispatch_customers','gmv'];
const summary=(value:unknown)=>record(value)&&fields(value.values,core);
const array=(value:unknown,predicate:(value:any)=>boolean)=>Array.isArray(value)&&value.every(predicate);
const projects=(value:unknown)=>array(value,row=>record(row)&&typeof row.name==='string'&&fields(row,['dispatchCustomers','share'])&&row.share<=100);
const cityCoverage=(body:any,coverageOnly=false)=>body.syncStatus==='SUCCESS'&&fields(body,['coverageCount'])
  &&(coverageOnly&&body.totalDispatchCustomers===null||fields(body,['totalDispatchCustomers']))
  &&array(body.cities,row=>record(row)&&typeof row.cityName==='string'&&fields(row,['dispatchCustomers'])
    &&(body.coverageCount===0?row.share===null:fields(row,['share'])&&row.share<=100));
const history=(value:unknown)=>record(value)&&'dispatchCustomerValue' in value&&(value.dispatchCustomerValue===null||fields(value,['dispatchCustomerValue']));
const cycle=(value:unknown)=>record(value)&&value.syncStatus==='SUCCESS'&&Number.isSafeInteger(value.samples)
  &&(value.samples===0?value.days===null:value.samples>0&&fields(value,['days']));
const qualityDistribution=(body:unknown):boolean=>record(body)&&body.syncStatus==='SUCCESS'
  &&typeof body.firstDispatchCustomers==='number'&&Number.isSafeInteger(body.firstDispatchCustomers)&&body.firstDispatchCustomers>=0
  &&Array.isArray(body.stars)&&body.stars.length===4
  &&body.stars.every((value:unknown)=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0)
  &&body.stars.reduce((sum:number,value:number)=>sum+value,0)<=body.firstDispatchCustomers;

export const METRIC_QUERY_CONTRACTS:Record<string,(body:any)=>boolean>={
 '/metrics/daily-guidance':body=>fields(body,['todayActual','requiredToday']),
 '/metrics/summary':summary,
 '/metrics/historical-dispatch-value':history,
 '/metrics/historical-dispatch-values':body=>record(body)&&array(body.values,history)&&(!body.teamAverage||history(body.teamAverage)),
 '/metrics/brand-summary':body=>record(body)&&summary(body.month)&&summary(body.today),
 '/metrics/sales-board':body=>record(body)&&(body.section==='dispatch-city'?cityCoverage(body):body.section==='dispatch-top'?body.syncStatus==='SUCCESS'&&projects(body.projects):body.section==='summary'?fields(body.summary,['gmv','deal_orders','deal_customers']):body.section==='current'||body.section==='previous'?record(body[body.section])&&fields(body[body.section],['gmv','deal_orders','deal_customers'])&&Array.isArray(body[body.section].dispatch_projects)&&Array.isArray(body[body.section].deal_projects):Array.isArray(body.members)?array(body.members,row=>record(row)&&row.status==='SUCCESS'&&row.previousStatus==='SUCCESS'&&record(row.current)&&record(row.previous)):record(body.current)&&record(body.previous)),
 '/metrics/member-progress':body=>record(body)&&array(body.rows,row=>record(row)&&
   fields(row.values,body.section==='rate'?['first_dispatch_customers','rate_total_customers']:
     ['total_customers','valid_leads','dispatch_customers','gmv','deal_orders','dispatch_deal_customers'])),
 '/metrics/personal-dashboard':body=>record(body)&&typeof body.syncStatus==='string',
 '/metrics/personal-benchmarks':body=>record(body)&&record(body.benchmark)&&'customerAverage' in body.benchmark,
 '/metrics/data-center':body=>record(body)&&('summary' in body?summary(body.summary)&&(!body.summary.funnelWarning||body.summary.currentSnapshot===true):Array.isArray(body.rows)),
 '/metrics/member-comparison':body=>record(body)&&(body.section==='history'?array(body.values,history)
   :body.section==='cities'?array(body.values,row=>record(row)&&typeof row[body.groupBy==='team'?'teamId':'memberId']==='string'
     &&(row.status==='LOADED'?record(row.cityReport)&&cityCoverage(row.cityReport,true):row.status==='UNBOUND'&&row.cityReport===null))
   :body.section==='deal-breakdown'?array(body.values,row=>record(row)&&typeof row[body.groupBy==='team'?'teamId':'memberId']==='string'
     &&fields(row,['sameMonthFiledGmv','otherMonthFiledGmv']))
   :body.section==='cycle'?body.groupBy==='team'&&array(body.values,row=>record(row)&&typeof row.teamId==='string'&&cycle(row))
   :body.section==='projects'?array(body.values,row=>record(row)&&typeof row[body.groupBy==='team'?'teamId':'memberId']==='string'&&(row.status==='SUCCESS'?projects(row.projects):row.status==='UNBOUND'&&row.projects===null)):Array.isArray(body.teams)&&array(body.rows,row=>record(row)&&typeof row.id==='string'&&typeof row.syncStatus==='string')),
 '/metrics/weekly-report':body=>record(body)&&(body.week?fields(body.week,['totalCustomers','validLeads','dispatchCustomers','gmv'])&&!body.funnelWarning:fields(body.monthData,['gmv','firstDispatchCustomers'])),
 '/metrics/weekly-report/projects':body=>record(body)&&typeof body.projectSyncStatus==='string'&&Array.isArray(body.projects),
 '/metrics/weekly-report/cycle':cycle,
 '/metrics/customer-quality':body=>record(body)&&(body.section==='breakdown'
   ?body.syncStatus==='SUCCESS'&&array(body.rows,row=>record(row)&&(row.syncStatus==='UNBOUND'||qualityDistribution(row)))
   :qualityDistribution(body)),
 '/metrics/weekly-report/deal-breakdown':body=>record(body)&&body.syncStatus==='SUCCESS'&&fields(body,['sameMonthFiledGmv']),
 '/metrics/deep-dive':body=>record(body)&&fields(body,['gmv','deal_orders'])&&Array.isArray(body.dispatch_projects),
 '/metrics/acquisition-direction':body=>record(body)&&(body.section==='dispatch-city'?cityCoverage(body)
   :body.section==='dispatch-cycle'?body.syncStatus==='SUCCESS'&&Array.isArray(body.directions):Array.isArray(body.directions)),
 '/metrics/effectiveness':body=>record(body)&&Array.isArray(body.teams),
 '/metrics/recent-deals':body=>record(body)&&Array.isArray(body.deals)&&typeof body.syncStatus==='string',
 '/metrics/today':body=>record(body)&&summary(body.personal)&&(body.team===undefined||summary(body.team)),
 '/metrics/team-ranking':body=>record(body)&&array(body.rows,row=>fields(row,['validLeads','totalCustomers','dispatchCustomers','dealCustomers','gmv'])),
 '/metrics/manager-dashboard/records':body=>record(body)&&Array.isArray(body.rows),
 '/metrics/manager-dashboard/benchmark':body=>record(body)&&record(body.benchmark)&&typeof body.syncStatus==='string',
 '/metrics/manager-dashboard':body=>record(body)&&Array.isArray(body.rows)&&body.rows.every((row:any)=>row.onLeave||row.crmReadable===true),
 '/metrics/yesterday-lead-completion':body=>record(body)&&(body.section==='history'
   ?Array.isArray(body.historyRows)&&body.pendingHistory===0
   :Array.isArray(body.rows)&&record(body.summary)&&body.summary.unavailable===0),
 '/metrics/dispatch-warnings':body=>record(body)&&typeof body.date==='string'&&Array.isArray(body.teams)
   &&(body.section==='overtime'
     ?fields(body,['page','pageSize','total'])&&(body.pendingCount??0)===0
       &&array(body.rows,row=>record(row)&&['EXEMPT','BELOW_THRESHOLD','ON_LEAVE','NOT_REQUIRED'].includes(row.status))
     :typeof body.startDate==='string'&&Array.isArray(body.rows)&&body.pendingMembers===0&&body.pendingTeams===0),
 '/metrics/admin-yesterday-briefing':body=>record(body)&&typeof body.syncStatus==='string',
 '/metrics/team-overview':body=>record(body)&&array(body.rows,row=>fields(row,['totalCustomers','validLeads','dispatchCustomers','dealCustomers','gmv'])),
 '/metrics/team-performance':body=>record(body)&&Array.isArray(body.trend)&&body.trend.length===6&&array(body.trend,row=>fields(row,['validLeads','dispatchCustomers','dealCustomers','gmv'])),
 '/metrics/intervention-effects':body=>array(body,row=>fields(row,['current'])&&Number.isFinite(row.change)),
};
