import {describe,expect,it} from 'vitest';
import {GET_QUERY_ROUTES} from './query-inventory';
import {METRIC_QUERY_CONTRACTS} from './metric-query-contracts';
import {queryDataStatus} from './request-timing';
import {factsReady} from './metric-readiness';
const values={total_customers:0,valid_leads:0,dispatch_customers:0,gmv:0,deal_orders:0,dispatch_deal_customers:0};
const summary={syncStatus:'SUCCESS',values};
const history={syncStatus:'SUCCESS',dispatchCustomerValue:null};
const fixtures:Record<string,unknown>={
 'daily-guidance':{syncStatus:'SUCCESS',todayActual:0,requiredToday:4},'summary':summary,
 'historical-dispatch-value':history,'historical-dispatch-values':{values:[history],teamAverage:history},
 'brand-summary':{month:summary,today:summary},'sales-board':{syncStatus:'SUCCESS',current:{gmv:0},previous:{gmv:0}},
 'member-progress':{rows:[summary]},'personal-dashboard':{syncStatus:'SUCCESS'},'personal-benchmarks':{syncStatus:'SUCCESS',benchmark:{customerAverage:0}},
 'data-center':{summary,rows:[]},'member-comparison':{teams:[],rows:[]},'weekly-report':{syncStatus:'SUCCESS',week:{totalCustomers:0,validLeads:0,dispatchCustomers:0,gmv:0}},
 'weekly-report/projects':{projectSyncStatus:'SUCCESS',projects:[]},'deep-dive':{syncStatus:'SUCCESS',gmv:0,deal_orders:0,dispatch_projects:[]},
 'customer-quality':{syncStatus:'SUCCESS',firstDispatchCustomers:0,stars:[0,0,0,0]},
 'weekly-report/cycle':{syncStatus:'SUCCESS',days:null,samples:0},
 'weekly-report/deal-breakdown':{syncStatus:'SUCCESS',sameMonthFiledGmv:0},
 'acquisition-direction':{syncStatus:'SUCCESS',directions:[]},'effectiveness':{teams:[]},'recent-deals':{syncStatus:'SUCCESS',deals:[]},
 'today':{personal:summary,team:summary},'team-ranking':{rows:[{syncStatus:'SUCCESS',totalCustomers:0,validLeads:0,dispatchCustomers:0,dealCustomers:0,gmv:0}]},
 'manager-dashboard/records':{rows:[]},'manager-dashboard/benchmark':{syncStatus:'SUCCESS',benchmark:{}},'manager-dashboard':{rows:[{crmReadable:true}]},
 'yesterday-lead-completion':{syncStatus:'SUCCESS',rows:[],summary:{unavailable:0}},'admin-yesterday-briefing':{syncStatus:'SUCCESS'},
 'dispatch-warnings':{date:'2026-11-25',startDate:'2026-11-19',rows:[],teams:[],pendingMembers:0,pendingTeams:0},
 'team-overview':{rows:[{totalCustomers:0,validLeads:0,dispatchCustomers:0,dealCustomers:0,gmv:0}]},
 'team-performance':{syncStatus:'SUCCESS',trend:Array.from({length:6},()=>({validLeads:0,dispatchCustomers:0,dealCustomers:0,gmv:0}))},
 'intervention-effects':[{current:0,change:-1}],
};
describe('all metric response completeness contracts',()=>{
 it('covers every registered metric route and each known valid zero shape',()=>{
  expect(Object.keys(METRIC_QUERY_CONTRACTS).sort()).toEqual(GET_QUERY_ROUTES.filter(route=>route.startsWith('metrics/')).map(route=>'/'+route).sort());
  for(const [name,body] of Object.entries(fixtures)){const route='/metrics/'+name;expect(METRIC_QUERY_CONTRACTS[route](body),route).toBe(true);expect(queryDataStatus(body,true,route),route).toBe('complete');expect(queryDataStatus({},true,route),route).toBe('partial');}
 });
 it('does not misclassify a month-only or rows-only projection as a missing week or summary',()=>{
  expect(queryDataStatus({monthData:{syncStatus:'SUCCESS',gmv:0,firstDispatchCustomers:0}},true,'/metrics/weekly-report')).toBe('complete');
  expect(queryDataStatus({rows:[]},true,'/metrics/data-center')).toBe('complete');
  expect(queryDataStatus({syncStatus:'SUCCESS',memberCount:0,sampleCount:0,dispatchCustomerValue:null,warning:'zero denominator'},true,'/metrics/historical-dispatch-value')).toBe('complete');
 });
 it('rejects unavailable rows and missing requested facts even under HTTP 200',()=>{
  expect(queryDataStatus({syncStatus:'UNAVAILABLE',deals:[]},true,'/metrics/recent-deals')).toBe('partial');
  expect(queryDataStatus({members:[{status:'UNBOUND',current:null}]},true,'/metrics/sales-board')).toBe('partial');
  expect(queryDataStatus({rows:[{syncStatus:'SUCCESS',values:{total_customers:0}}]},true,'/metrics/member-progress')).toBe('partial');
  expect(queryDataStatus({...fixtures['dispatch-warnings'] as object,pendingMembers:1},true,'/metrics/dispatch-warnings')).toBe('partial');
  expect(factsReady([{...summary,source:'CRM_GATEWAY',month:'x',syncedAt:''} as any],['gmv'])).toBe(true);
  expect(factsReady([{...summary,syncStatus:'STALE'} as any],['gmv'])).toBe(false);
  expect(factsReady([{...summary,values:{}} as any],['gmv'])).toBe(false);
 });
});

it('classifies individually complete sales sections without treating a missing required fact as complete',()=>{
  const route='/metrics/sales-board',current={gmv:100,deal_orders:1,deal_customers:1,dispatch_projects:[],deal_projects:[]};
  expect(queryDataStatus({section:'summary',summary:{gmv:100,deal_orders:1,deal_customers:1}},true,route)).toBe('complete');
  expect(queryDataStatus({section:'current',current},true,route)).toBe('complete');
  expect(queryDataStatus({section:'previous',previous:current},true,route)).toBe('complete');
  expect(queryDataStatus({section:'current',current:{gmv:100}},true,route)).toBe('partial');
});


it('recognizes complete deal breakdowns in both scopes and keeps unknown amounts partial',()=>{
  const route='/metrics/member-comparison', amounts={sameMonthFiledGmv:50.25,otherMonthFiledGmv:0};
  expect(queryDataStatus({section:'deal-breakdown',values:[{memberId:'member',...amounts}]},true,route)).toBe('complete');
  expect(queryDataStatus({section:'deal-breakdown',groupBy:'team',values:[{teamId:'team',...amounts}]},true,route)).toBe('complete');
  expect(queryDataStatus({section:'deal-breakdown',values:[{memberId:'member',sameMonthFiledGmv:null,otherMonthFiledGmv:null}]},true,route)).toBe('partial');
});


it('counts a usable data center summary with unavailable optional metrics as partial',()=>{
  const funnelWarning='开放平台暂不可用';
  expect(queryDataStatus({summary:{...summary,funnelWarning}},true,'/metrics/data-center')).toBe('partial');
  expect(queryDataStatus({...fixtures['weekly-report'] as object,funnelWarning},true,'/metrics/weekly-report')).toBe('partial');
  expect(queryDataStatus({monthData:{gmv:100,firstDispatchCustomers:null}},true,'/metrics/weekly-report')).toBe('partial');
});

it('records incomplete comparison project rows and pending dispatch history as partial',()=>{
  expect(queryDataStatus({section:'projects',groupBy:'team',values:[{teamId:'team',status:'UNAVAILABLE',projects:null}]},true,
    '/metrics/member-comparison')).toBe('partial');
  expect(queryDataStatus({section:'history',historyRows:[],pendingHistory:0},true,
    '/metrics/yesterday-lead-completion')).toBe('complete');
  expect(queryDataStatus({section:'history',historyRows:[{memberId:'person'}],pendingHistory:1},true,
    '/metrics/yesterday-lead-completion')).toBe('partial');
});
