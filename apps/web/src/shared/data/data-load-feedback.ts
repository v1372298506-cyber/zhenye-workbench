const dataModules:Record<string,string>={
  '/metrics/summary':'经营汇总',
  '/metrics/today':'今日经营数据',
  '/metrics/brand-summary':'品牌经营数据',
  '/metrics/data-center':'数据中心汇总',
  '/metrics/weekly-report':'周报／月报',
  '/metrics/weekly-report/projects':'派单项目',
  '/metrics/weekly-report/cycle':'平均成交周期',
  '/metrics/weekly-report/deal-breakdown':'当月建档成交金额',
  '/metrics/sales-board':'成交分析',
  '/metrics/member-comparison':'成员对比',
  '/metrics/customer-quality':'客户质量星级',
  '/metrics/member-progress':'目标进度',
  '/metrics/historical-dispatch-value':'历史派单客户价值',
  '/metrics/historical-dispatch-values':'历史派单客户价值',
  '/metrics/yesterday-lead-completion':'昨日派单完成度',
  '/metrics/admin-yesterday-briefing':'昨日经营简报',
  '/metrics/dispatch-warnings':'派单预警',
  '/metrics/personal-dashboard':'个人经营看板',
  '/metrics/personal-benchmarks':'经营参考数据',
  '/metrics/daily-guidance':'今日派单目标',
  '/metrics/acquisition-direction':'获客方向',
  '/metrics/manager-dashboard':'团队经营看板',
  '/metrics/manager-dashboard/records':'团队填报数据',
  '/metrics/manager-dashboard/benchmark':'团队参考数据',
  '/metrics/manager-dashboard/refresh':'团队经营看板',
  '/metrics/team-ranking':'团队排行',
  '/metrics/team-overview':'团队经营概览',
  '/metrics/team-performance':'团队经营趋势',
  '/metrics/effectiveness':'成员成长数据',
  '/metrics/recent-deals':'近期成交',
  '/metrics/intervention-effects':'跟进效果',
  '/daily-reports':'日报',
  '/goals':'月度目标',
  '/daily-goals':'每日目标',
  '/management-follow-ups/center':'管理跟进',
  '/tasks':'任务数据',
  '/points/leaderboard':'积分排名',
  '/learning-library/resources':'学习资料',
  '/learning-library/collections':'学习合集',
};
const salesSections:Record<string,string>={
  'dispatch-city':'派单地区','dispatch-top':'派单项目','members':'成交贡献',
};
const comparisonSections:Record<string,string>={
  'cycle':'团队平均成交周期',
  'projects':'对比中的派单项目','cities':'对比中的派单地区','history':'对比中的历史派单价值','deal-breakdown':'对比中的成交金额拆分',
};
const failedStatuses=new Set(['STALE','UNAVAILABLE','FAILED','ERROR']);
const record=(value:unknown)=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};

export const dataLoadEvent='workbench-data-load-problem';
export type DataLoadProblem={page:string;label:string;partial:boolean};

export function dataLoadLabel(path:string,method:string){
  const [route,query]=path.split('?');
  if(method!=='GET'&&route!=='/metrics/manager-dashboard/refresh')return;
  const section=new URLSearchParams(query).get('section')??'';
  if(route==='/metrics/weekly-report'&&section==='month')return '月度报表';
  if(route==='/metrics/sales-board'&&salesSections[section])return salesSections[section];
  if(route==='/metrics/acquisition-direction'&&section==='dispatch-city')return salesSections[section];
  if(route==='/metrics/acquisition-direction'&&section==='dispatch-cycle')return '获客方向成交周期';
  if(route==='/metrics/member-comparison'&&comparisonSections[section])return comparisonSections[section];
  return dataModules[route];
}

export function dataLoadProblem(payload:unknown,path:string):'partial'|'failed'|undefined{
  const data=record(payload),summary=record(data.summary),month=record(data.monthData);
  const statuses=[data.syncStatus,data.projectSyncStatus,summary.syncStatus,month.syncStatus];
  const entries=data.rows??data.members??data.values;
  const rowStatuses=Array.isArray(entries)?entries.map(item=>{
    const row=record(item);return row.syncStatus??row.status;
  }):[];
  const bad=(status:unknown)=>typeof status==='string'&&failedStatuses.has(status);
  if(statuses.some(bad))return [...statuses,...rowStatuses].includes('SUCCESS')?'partial':'failed';
  if(statuses.includes('PARTIAL')||data.funnelWarning||summary.funnelWarning)return 'partial';
  if(rowStatuses.some(bad))return rowStatuses.some(status=>status==='SUCCESS'||status==='LOADED')?'partial':'failed';
  const [route,query]=path.split('?');
  const section=new URLSearchParams(query).get('section');
  if((route==='/metrics/sales-board'||route==='/metrics/acquisition-direction')&&section==='dispatch-city'&&!Array.isArray(data.cities))return 'failed';
  if(route==='/metrics/sales-board'&&section==='dispatch-top'&&!Array.isArray(data.projects))return 'failed';
  const week=record(data.week);
  if(route==='/metrics/weekly-report'&&data.week&&
    ['firstDispatchCustomers','wechatPassRate','arrivalCustomers'].some(metric=>week[metric]===null))return 'partial';
  if(route==='/metrics/weekly-report'&&data.monthData&&month.firstDispatchCustomers===null)return 'partial';
}

export function notifyDataLoadProblem(detail:DataLoadProblem){
  if(typeof window!=='undefined')window.dispatchEvent(new CustomEvent(dataLoadEvent,{detail}));
}
