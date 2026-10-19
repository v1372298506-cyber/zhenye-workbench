// @vitest-environment jsdom
import React,{act} from 'react';
import dayjs from 'dayjs';
import {createRoot,type Root} from 'react-dom/client';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {DataCenterPage} from '../../App';
import {api} from '../../api';

vi.mock('../../api',()=>({api:vi.fn(),apiUrl:(path:string)=>path,isAbsoluteUrl:()=>false,downloadEvidence:vi.fn(),uploadEvidence:vi.fn(),uploadToTicket:vi.fn()}));
vi.mock('../../shared/components/BoundedTable',()=>({BoundedTable:({dataSource}:any)=><div data-testid="table">{dataSource.map((row:any)=><span key={row.id}>{row.name}:{row.dispatchCustomers??row.total_customers}</span>)}</div>}));
const state=vi.hoisted(()=>({rangeChange:undefined as any}));
vi.mock('antd',()=>{
  const Box=({children}:any)=><div>{children}</div>;
  const DatePicker=Object.assign(()=>null,{RangePicker:({onChange}:any)=>{state.rangeChange=onChange;return null;}});
  return {Result:({title,subTitle,extra}:any)=><div>{title}{subTitle}{extra}</div>,Alert:Box,Avatar:Box,Badge:Box,Button:({children,onClick,loading,disabled}:any)=><button onClick={onClick} disabled={loading||disabled}>{children}</button>,Card:({children,title,extra}:any)=><section><h3>{title}</h3>{extra}{children}</section>,Col:Box,DatePicker,Drawer:Box,Empty:Box,Flex:Box,Form:Box,Input:Box,InputNumber:Box,Layout:{Header:Box,Sider:Box,Content:Box},Menu:Box,Modal:Box,Progress:Box,Row:Box,Segmented:()=>null,Select:()=>null,Space:Box,Spin:Box,Skeleton:Box,Statistic:({title,value}:any)=><div>{title}:{value}</div>,Switch:Box,Tabs:Box,Tag:Box,Timeline:Box,Typography:{Title:Box,Paragraph:Box,Text:Box},message:{warning:vi.fn(),success:vi.fn(),error:vi.fn()}};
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
