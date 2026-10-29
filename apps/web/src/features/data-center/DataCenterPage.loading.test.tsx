// @vitest-environment jsdom
import React,{act} from 'react';
import dayjs from 'dayjs';
import {createRoot,type Root} from 'react-dom/client';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {DataCenterPage} from '../../App';
import {api} from '../../api';

vi.mock('../../api',()=>({api:vi.fn(),apiUrl:(path:string)=>path,isAbsoluteUrl:()=>false,downloadEvidence:vi.fn(),uploadEvidence:vi.fn(),uploadToTicket:vi.fn()}));
vi.mock('../../shared/components/BoundedTable',()=>({BoundedTable:({dataSource}:any)=><div data-testid="table">{dataSource.map((row:any)=><span key={row.id}>{row.name}:{row.dispatchCustomers??row.total_customers}</span>)}</div>}));
const state=vi.hoisted(()=>({rangeChange:undefined as any,memberChange:undefined as any,teamChange:undefined as any,brandChange:undefined as any}));
vi.mock('antd',()=>{
  const Box=({children}:any)=><div>{children}</div>;
  const DatePicker=Object.assign(()=>null,{RangePicker:({onChange}:any)=>{state.rangeChange=onChange;return null;}});
  return {Result:({title,subTitle,extra}:any)=><div>{title}{subTitle}{extra}</div>,Alert:Box,Avatar:Box,Badge:Box,Button:({children,onClick,loading,disabled}:any)=><button onClick={onClick} disabled={loading||disabled}>{children}</button>,Card:({children,title,extra}:any)=><section><h3>{title}</h3>{extra}{children}</section>,Col:Box,DatePicker,Drawer:Box,Empty:Box,Flex:Box,Form:Box,Input:Box,InputNumber:Box,Layout:{Header:Box,Sider:Box,Content:Box},Menu:Box,Modal:Box,Progress:Box,Row:Box,Segmented:({onChange}:any)=>{state.brandChange=onChange;return null;},Select:({placeholder,onChange}:any)=>{if(placeholder==='全部成员')state.memberChange=onChange;if(placeholder==='当前范围全部团队')state.teamChange=onChange;return null;},Space:Box,Spin:Box,Skeleton:Box,Statistic:({title,value}:any)=><div>{title}:{value}</div>,Switch:Box,Tabs:Box,Tag:Box,Timeline:Box,Typography:{Title:Box,Paragraph:Box,Text:Box},message:{warning:vi.fn(),success:vi.fn(),error:vi.fn()}};
});
const deferred=<T,>()=>{let resolve!:(value:T)=>void,reject!:(error:unknown)=>void;const promise=new Promise<T>((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
const flush=()=>act(async()=>{for(let n=0;n<12;n++)await Promise.resolve();});
const week={syncStatus:'SUCCESS',goals:{gmv:10000,validLeads:100},week:{memberCount:2,joined:0,left:0,netGrowth:0,privateMessages:100,contentCount:2,workloadPerMember:51,totalCustomers:8,validLeads:7,validRate:87.5,customersPerMember:4,validPerMember:3.5,dispatchCustomers:4,dispatchPerMember:2,dispatchRate:50,gmv:4200,dealCustomers:1}};
const month={goals:week.goals,monthData:{gmv:8400,validLeads:14,syncStatus:'SUCCESS'}};
const projects={projectSyncStatus:'SUCCESS',projects:[{id:'p',name:'测试派单项目',dispatchCustomers:4,share:100}],dealOrders:1,dispatchDealRate:25,averageOrderValue:4200};
const summary={summary:{syncStatus:'SUCCESS',source:'CRM_GATEWAY',values:{total_customers:8,valid_leads:7,dispatch_customers:4,gmv:4200}},rows:[]};
const data={user:{id:'manager-a',role:'MANAGER',teamId:'team-a'},teams:[{id:'team-a',brand:'YEMEI'}],members:[]} as any;
let container:HTMLDivElement,root:Root;
beforeEach(()=>{(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;vi.useFakeTimers();vi.setSystemTime(new Date('2026-10-19T06:00:00Z'));vi.mocked(api).mockReset();container=document.createElement('div');document.body.append(container);root=createRoot(container);});
afterEach(async()=>{await act(async()=>root.unmount());container.remove();vi.useRealTimers();});
const fallback=(path:string)=>path.includes('/projects?')?projects:path.includes('section=month')?month:path.includes('section=week')?week:path.includes('rowsOnly=true')?{rows:[{id:'a',name:'已返回成员',syncStatus:'SUCCESS',total_customers:8}]}:summary;
const render=async()=>{await act(async()=>root.render(<DataCenterPage data={data}/>));await act(async()=>vi.advanceTimersByTime(220));await flush();};

it('shows completed weekly figures and projects without waiting for month',async()=>{
  const slow=deferred<unknown>();vi.mocked(api).mockImplementation(path=>path.includes('section=month')?slow.promise:Promise.resolve(fallback(path)) as any);
  await render();expect(container.textContent).toContain('4,200');expect(container.textContent).toContain('测试派单项目');expect(container.textContent).toContain('月度累计单独加载中');
  slow.resolve(month);await flush();expect(container.textContent).toContain('8,400');expect(container.textContent).not.toContain('月度累计单独加载中');
});
it('a project-only retry makes exactly one request and preserves successful week and month',async()=>{
  let attempts=0;vi.mocked(api).mockImplementation(path=>path.includes('/projects?')&&++attempts===1?Promise.reject(Error('temporary')):Promise.resolve(fallback(path)) as any);
  await render();expect(container.textContent).toContain('派单项目占比暂时无法读取');
  vi.mocked(api).mockClear();await act(async()=>{[...container.querySelectorAll('button')].find(button=>button.textContent==='刷新占比')!.click();});await flush();
  expect(api).toHaveBeenCalledTimes(1);expect(vi.mocked(api).mock.calls[0][0]).toContain('/weekly-report/projects?');
  expect(container.textContent).toContain('测试派单项目');expect(container.textContent).toContain('8,400');expect(container.textContent).toContain('4,200');
});
it('member rows remain visible when only the top summary fails',async()=>{
  vi.mocked(api).mockImplementation(path=>path.includes('summaryOnly=true')?Promise.reject(Error('temporary')):Promise.resolve(fallback(path)) as any);
  await render();expect(container.textContent).toContain('CRM 汇总暂时无法读取');expect(container.textContent).toContain('已返回成员:8');expect(container.textContent).toContain('4,200');
});
it('month-only retry does not reload the successful summary, week or projects',async()=>{
  vi.mocked(api).mockImplementation(path=>Promise.resolve(fallback(path)) as any);await render();vi.mocked(api).mockClear();
  await act(async()=>{[...container.querySelectorAll('button')].find(button=>button.textContent==='刷新月度')!.click();});await flush();
  expect(api).toHaveBeenCalledTimes(1);expect(vi.mocked(api).mock.calls[0][0]).toContain('section=month');expect(container.textContent).toContain('测试派单项目');expect(container.textContent).toContain('已返回成员:8');
});
it('an unavailable summary can be retried alone without removing member details',async()=>{
  vi.mocked(api).mockImplementation(path=>Promise.resolve(path.includes('summaryOnly=true')?{...summary,summary:{...summary.summary,syncStatus:'STALE',values:{},warning:'待确认'}}:fallback(path)) as any);
  await render();vi.mocked(api).mockClear();
  await act(async()=>{[...container.querySelectorAll('button')].find(button=>button.textContent==='刷新汇总')!.click();});await flush();
  expect(api).toHaveBeenCalledTimes(1);expect(vi.mocked(api).mock.calls[0][0]).toContain('summaryOnly=true');expect(container.textContent).toContain('已返回成员:8');
});
it('new dates invalidate pending results before the next debounced load starts',async()=>{
  const old=deferred<unknown>();let first=true,oldSignal!:AbortSignal;
  vi.mocked(api).mockImplementation((path,options)=>{
    if(path.includes('section=week')){if(first){first=false;oldSignal=options!.signal as AbortSignal;return old.promise as any;}return Promise.resolve({...week,week:{...week.week,gmv:9900}}) as any;}
    return Promise.resolve(fallback(path)) as any;
  });
  await render();await act(async()=>state.rangeChange([dayjs('2026-10-01'),dayjs('2026-10-17')]));
  expect(oldSignal.aborted).toBe(true);old.resolve({...week,week:{...week.week,gmv:7621}});await flush();expect(container.textContent).not.toContain('7,621');
  await act(async()=>vi.advanceTimersByTime(220));await flush();expect(container.textContent).toContain('9,900');expect(container.textContent).not.toContain('7,621');
});
it('changing member reloads exactly two affected sections and preserves team results',async()=>{
  vi.mocked(api).mockImplementation(path=>Promise.resolve(fallback(path)) as any);await render();vi.mocked(api).mockClear();
  await act(async()=>state.memberChange('member-a'));
  expect(container.textContent).toContain('测试派单项目');expect(container.textContent).toContain('8,400');expect(container.textContent).toContain('4,200');
  await act(async()=>vi.advanceTimersByTime(220));await flush();
  expect(api).toHaveBeenCalledTimes(2);
  for(const [path] of vi.mocked(api).mock.calls){expect(path).toContain('/metrics/data-center?');expect(path).toContain('userId=member-a');}
  expect(container.textContent).toContain('单成员筛选仅影响上方汇总和下方明细');
});
it('changing member never cancels or restarts an unchanged pending team week',async()=>{
  const pending=deferred<unknown>();let signal!:AbortSignal;
  vi.mocked(api).mockImplementation((path,options)=>{if(path.includes('section=week')){signal=options!.signal as AbortSignal;return pending.promise as any;}return Promise.resolve(fallback(path)) as any;});
  await render();vi.mocked(api).mockClear();await act(async()=>state.memberChange('member-b'));
  expect(signal.aborted).toBe(false);await act(async()=>vi.advanceTimersByTime(220));await flush();expect(api).toHaveBeenCalledTimes(2);
  pending.resolve(week);await flush();expect(container.textContent).toContain('4,200');
});
it('rapid member changes debounce only affected sections and discard previous member output',async()=>{
  const old=deferred<unknown>();let oldSignal!:AbortSignal;
  vi.mocked(api).mockImplementation((path,options)=>{if(path.includes('summaryOnly=true')&&!path.includes('userId=')){oldSignal=options!.signal as AbortSignal;return old.promise as any;}return Promise.resolve(fallback(path)) as any;});
  await render();vi.mocked(api).mockClear();await act(async()=>state.memberChange('member-a'));await act(async()=>state.memberChange('member-b'));
  expect(oldSignal.aborted).toBe(true);old.resolve({...summary,summary:{...summary.summary,values:{...summary.summary.values,total_customers:9999}}});await flush();expect(container.textContent).not.toContain('9,999');
  await act(async()=>vi.advanceTimersByTime(220));await flush();expect(api).toHaveBeenCalledTimes(2);expect(vi.mocked(api).mock.calls.every(([path])=>path.includes('userId=member-b'))).toBe(true);
});
it('changing dates still refreshes all five sections',async()=>{
  vi.mocked(api).mockImplementation(path=>Promise.resolve(fallback(path)) as any);await render();vi.mocked(api).mockClear();
  await act(async()=>state.rangeChange([dayjs('2026-10-01'),dayjs('2026-10-17')]));await act(async()=>vi.advanceTimersByTime(220));await flush();
  expect(api).toHaveBeenCalledTimes(5);expect(vi.mocked(api).mock.calls.every(([path])=>path.includes('startDate=2026-10-01')&&path.includes('endDate=2026-10-17'))).toBe(true);
});
it('a member change during the initial debounce still starts all team sections once in core-first order',async()=>{
  vi.mocked(api).mockImplementation(path=>Promise.resolve(fallback(path)) as any);
  await act(async()=>root.render(<DataCenterPage data={data}/>));await act(async()=>vi.advanceTimersByTime(100));
  await act(async()=>state.memberChange('member-a'));await act(async()=>vi.advanceTimersByTime(220));await flush();
  expect(api).toHaveBeenCalledTimes(5);
  const paths=vi.mocked(api).mock.calls.map(([path])=>path);
  expect(paths[0]).toContain('summaryOnly=true');expect(paths[1]).toContain('section=week');expect(paths[2]).toContain('section=month');expect(paths[3]).toContain('/projects?');expect(paths[4]).toContain('rowsOnly=true');
  expect(paths.filter(path=>path.includes('userId=member-a'))).toHaveLength(2);
});

it('loads only project counts initially and requests outcomes only after a click',async()=>{
  const basic={...projects,outcomesPending:true,dealOrders:null,dispatchDealRate:null,averageOrderValue:null};
  vi.mocked(api).mockImplementation(path=>Promise.resolve(path.includes('/projects?')&&path.includes('includeOutcomes=false')?basic:fallback(path)) as any);
  await render();expect(container.textContent).toContain('测试派单项目');expect(container.textContent).toContain('未加载不按 0 展示');
  expect(vi.mocked(api).mock.calls.some(([path])=>path.includes('includeOutcomes=true'))).toBe(false);
  vi.mocked(api).mockClear();await act(async()=>{[...container.querySelectorAll('button')].find(button=>button.textContent==='查看项目成交数据')!.click();});await flush();
  expect(api).toHaveBeenCalledTimes(1);expect(vi.mocked(api).mock.calls[0][0]).toContain('includeOutcomes=true');expect(container.textContent).not.toContain('未加载不按 0 展示');
});
it('preserves confirmed counts when an optional outcomes request fails',async()=>{
  vi.mocked(api).mockImplementation(path=>Promise.resolve(path.includes('includeOutcomes=true')?{projectSyncStatus:'STALE',projects:[],projectWarning:'后段超时'}:path.includes('/projects?')?{...projects,outcomesPending:true}:fallback(path)) as any);
  await render();await act(async()=>{[...container.querySelectorAll('button')].find(button=>button.textContent==='查看项目成交数据')!.click();});await flush();
  expect(container.textContent).toContain('后段超时');expect(container.textContent).toContain('测试派单项目');expect(container.textContent).toContain('已确认的基础占比仍保留');
});
it('uses same-window core outcomes without waiting for project aggregation',async()=>{
  const pending=deferred<unknown>();vi.mocked(api).mockImplementation(path=>path.includes('/projects?')?pending.promise:path.includes('section=week')?Promise.resolve({...week,coreOutcomes:{dispatchDealRate:37.5,averageOrderValue:2100}}):Promise.resolve(fallback(path)) as any);
  await render();expect(container.textContent).toContain('37.5');expect(container.textContent).toContain('2,100');expect(container.textContent).toContain('项目占比单独加载中');
});


it('shows the same first-dispatch cohort as the dispatch-rate numerator, keeping other dispatches out of summary',async()=>{
  const sample={...summary,summary:{...summary.summary,values:{...summary.summary.values,total_customers:102,dispatch_customers:116,new_customer_dispatch_customers:84,first_dispatch_customers:91,dispatch_rate:89.22}}};
  vi.mocked(api).mockImplementation(path=>path.includes('summaryOnly=true')?Promise.resolve(sample) as any:Promise.resolve(fallback(path)) as any);
  await render();
  expect(container.textContent).toContain('本期首次派单:91');
  expect(container.textContent).toContain('派单率:89.22');
  expect(container.textContent).not.toContain('本期实际派单:116');
  expect(container.textContent).not.toContain('本期建档派单:84');
  expect(container.textContent).toContain('测试派单项目');
});

it('shows unknown first-dispatch count and rate as unavailable rather than zero',async()=>{
  vi.mocked(api).mockImplementation(path=>Promise.resolve(fallback(path)) as any);
  await render();
  expect(container.textContent).toContain('本期首次派单:—');
  expect(container.textContent).toContain('派单率:—');
});
