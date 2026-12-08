// @vitest-environment jsdom
import React,{act} from 'react';
import dayjs from 'dayjs';
import {createRoot,type Root} from 'react-dom/client';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {DataCenterPage} from './DataCenterPage';
import {api} from '../../api';
vi.mock('../../api',()=>({api:vi.fn(),apiUrl:(path:string)=>path,isAbsoluteUrl:()=>false,downloadEvidence:vi.fn(),uploadEvidence:vi.fn(),uploadToTicket:vi.fn()}));
vi.mock('./WeeklyHistoricalDispatchValue',()=>({WeeklyHistoricalDispatchValue:(props:any)=><div data-testid="historical-week-value" data-month={props.month} data-department={props.departmentId??''} data-user={props.userId??''} data-team={props.teamId??''} data-brand={props.brand}>历史派单客户价值</div>}));
vi.mock('./WeeklyDispatchTopFive',()=>({WeeklyDispatchTopFive:(props:any)=><div data-testid="weekly-top-five" data-query={props.query} data-active={String(props.active)}>派单项目 TOP5</div>}));
vi.mock('./WeeklyDispatchCities',()=>({WeeklyDispatchCities:(props:any)=><div data-testid="weekly-cities" data-query={props.query} data-active={String(props.active)}>派单地区</div>}));
vi.mock('./WeeklyAverageDealCycle',()=>({WeeklyAverageDealCycle:(props:any)=><div data-testid="weekly-cycle" data-query={props.query} data-active={String(props.active)}>平均成交周期</div>}));
vi.mock('./WeeklyFiledDealAmount',()=>({weeklyFiledDealLabel:'当月建档成交金额',WeeklyFiledDealAmount:(props:any)=><div data-testid="weekly-filed-deal" data-query={props.query} data-active={String(props.active)}>当月建档成交金额</div>}));
vi.mock('../sales/SalesBoard',()=>({SalesBoard:(props:any)=><div data-testid="sales" data-department={props.scopeDepartmentId??''}>成交看板:{props.scopeUserId??'团队'}:{props.teamId}:{props.scopeBrand}:{props.scopeRange.join('~')}</div>}));
const state=vi.hoisted(()=>({rangeChange:undefined as any,memberChange:undefined as any,teamChange:undefined as any,qualityTeamChange:undefined as any}));
vi.mock('antd',()=>{const Box=({children}:any)=><div>{children}</div>;const DatePicker=Object.assign(()=>null,{RangePicker:({onChange}:any)=>{state.rangeChange=onChange;return null;}});return {Result:({title,subTitle,extra}:any)=><div>{title}{subTitle}{extra}</div>,Alert:({children,message,description}:any)=><div>{message}{description}{children}</div>,Avatar:Box,Badge:Box,Button:({children,onClick,loading,disabled}:any)=><button onClick={onClick} disabled={loading||disabled}>{children}</button>,Card:({children,title,extra,className}:any)=><section className={className}><h3>{title}</h3>{extra}{children}</section>,Col:Box,DatePicker,Drawer:({children,title,extra}:any)=><section><h3>{title}</h3>{extra}{children}</section>,Empty:Box,Flex:Box,Form:Box,Input:Box,InputNumber:Box,Layout:{Header:Box,Sider:Box,Content:Box},Menu:Box,Modal:Box,Pagination:Box,Progress:Box,Row:Box,Segmented:({options,onChange}:any)=><div>{options?.map((item:any)=><button key={item.value} onClick={()=>onChange(item.value)}>{item.label}</button>)}</div>,Select:({placeholder,onChange,value,options,'aria-label':ariaLabel}:any)=>{
  if(placeholder==='全部成员')state.memberChange=onChange;
  if(placeholder==='当前范围全部团队')state.teamChange=onChange;
  if(placeholder==='全部可见小组')state.qualityTeamChange=onChange;
  return <select aria-label={placeholder??ariaLabel} value={value??''} onChange={event=>onChange(event.target.value)}>
    {options?.map((option:any)=><option key={option.value} value={option.value}>{option.label}</option>)}
  </select>;
},Space:Box,Spin:Box,Skeleton:Box,Statistic:({title,value}:any)=><div>{title}:{value}</div>,Switch:Box,Tabs:Box,Tag:Box,Timeline:Box,Typography:{Title:Box,Paragraph:Box,Text:Box},message:{warning:vi.fn(),success:vi.fn(),error:vi.fn()}};});
const deferred=<T,>()=>{let resolve!:(value:T)=>void;const promise=new Promise<T>(yes=>{resolve=yes;});return {promise,resolve};};
const flush=()=>act(async()=>{for(let n=0;n<12;n++)await Promise.resolve();});
const week={syncStatus:'SUCCESS',goals:{gmv:10000,firstDispatchCustomers:100},periodGoals:{gmv:5000,firstDispatchCustomers:50},week:{memberCount:2,joined:0,left:0,netGrowth:0,privateMessages:100,contentCount:2,workloadPerMember:51,totalCustomers:8,validLeads:7,validRate:87.5,customersPerMember:4,validPerMember:3.5,dispatchCustomers:4,dispatchPerMember:2,dispatchRate:50,gmv:4200,dealCustomers:1}};
const month={goals:week.goals,monthData:{gmv:8400,validLeads:14,syncStatus:'SUCCESS'}};
const summary={summary:{syncStatus:'SUCCESS',source:'CRM_GATEWAY',values:{total_customers:8,valid_leads:7,dispatch_customers:4,gmv:4200}},rows:[]};
const data={user:{id:'manager-a',role:'MANAGER',teamId:'team-a'},teams:[{id:'team-a',brand:'YEMEI'}],members:[{id:'member-a',role:'OPERATOR',active:true,teamId:'team-a',name:'甲',username:'a'}]} as any;
let container:HTMLDivElement,root:Root;
beforeEach(()=>{sessionStorage.clear();(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;vi.useFakeTimers();vi.setSystemTime(new Date('2026-10-19T06:00:00Z'));vi.mocked(api).mockReset();container=document.createElement('div');document.body.append(container);root=createRoot(container);});
afterEach(async()=>{await act(async()=>root.unmount());container.remove();vi.useRealTimers();});
const coreCalls=()=>vi.mocked(api).mock.calls.filter(([path])=>!path.includes('/customer-quality'));
const fallback=(path:string)=>{
  if(path.includes('/customer-quality'))return {syncStatus:'SUCCESS',firstDispatchCustomers:12,stars:[1,2,3,4],drillDown:null};
  const query=new URL(path,'http://localhost').searchParams;
  if(query.get('section')==='month')return month;
  if(query.get('section')!=='week')return summary;
  if(query.get('includeSummary')!=='true')return week;
  return {...week,summary:summary.summary,
    ...(query.get('startDate')===dayjs(query.get('endDate')).startOf('month').format('YYYY-MM-DD')?month:{})};
};
const render=async()=>{await act(async()=>root.render(<DataCenterPage data={data}/>));await act(async()=>vi.advanceTimersByTime(220));await flush();};
it('shows confirmed figures and the Beijing cutoff without reporting complete progress',async()=>{
  const freshness={currentSnapshot:true,dataAsOf:'2026-10-19T13:56:00+08:00',metricSource:'OPEN_PLATFORM_QUERY'};
  vi.mocked(api).mockImplementation(path=>{
    const query=new URL(path,'http://localhost').searchParams;
    if(query.get('section')==='week'){
      return Promise.resolve({...week,...freshness,summary:{...summary.summary,...freshness}}) as any;
    }
    if(query.get('section')==='month'){
      return Promise.resolve({...month,monthData:{...month.monthData,...freshness}}) as any;
    }
    return Promise.resolve(fallback(path)) as any;
  });
  await render();
  expect(container.textContent).toContain('CRM 已确认');
  expect(container.textContent).toContain('13:56:00（北京时间）');
  expect(container.textContent).toContain('4,200');
  expect(container.textContent).toContain('本期进度 —');
  expect(container.textContent).toContain('月进度 —');
  expect([...container.querySelectorAll('button')].find(button=>button.textContent==='导出数据')?.disabled).toBe(true);
});
it('loads weekly and sales without project or member-detail requests',async()=>{vi.mocked(api).mockImplementation(path=>Promise.resolve(fallback(path)) as any);await render();expect(container.textContent).toContain('4,200');expect(container.querySelector('[data-testid="sales"]')).toBeNull();expect(container.textContent).not.toContain('成员经营明细');expect(container.textContent).not.toContain('派单项目占比');expect(coreCalls()).toHaveLength(2);expect(vi.mocked(api).mock.calls.some(([path])=>path.includes('/projects')||path.includes('rowsOnly'))).toBe(false);});
it('member selection refreshes week and month for that person and passes identical scope to sales',async()=>{vi.mocked(api).mockImplementation(path=>Promise.resolve(fallback(path)) as any);await render();vi.mocked(api).mockClear();await act(async()=>state.memberChange('member-a'));await act(async()=>vi.advanceTimersByTime(220));await flush();expect(coreCalls()).toHaveLength(2);expect(vi.mocked(api).mock.calls.every(([path])=>path.includes('userId=member-a'))).toBe(true);await act(async()=>[...container.querySelectorAll('button')].find(button=>button.textContent==='成交分析')!.click());expect(container.textContent).toContain('成交看板:member-a:team-a:YEMEI');});
it('date changes are shared with weekly and sales',async()=>{vi.mocked(api).mockImplementation(path=>Promise.resolve(fallback(path)) as any);await render();vi.mocked(api).mockClear();await act(async()=>state.rangeChange([dayjs('2026-10-01'),dayjs('2026-10-17')]));await act(async()=>vi.advanceTimersByTime(220));await flush();expect(coreCalls()).toHaveLength(1);expect(coreCalls()[0][0]).toContain('includeSummary=true');expect(vi.mocked(api).mock.calls.every(([path])=>path.includes('startDate=2026-10-01')&&path.includes('endDate=2026-10-17'))).toBe(true);await act(async()=>[...container.querySelectorAll('button')].find(button=>button.textContent==='成交分析')!.click());expect(container.textContent).toContain('2026-10-01~2026-10-17');});
it('discard stale weekly results when changing member',async()=>{const old=deferred<unknown>();vi.mocked(api).mockImplementation(path=>path.includes('section=week')&&!path.includes('userId=')?old.promise as any:Promise.resolve(fallback(path)) as any);await render();await act(async()=>state.memberChange('member-a'));old.resolve({...week,week:{...week.week,gmv:99999}});await flush();expect(container.textContent).not.toContain('99,999');await act(async()=>vi.advanceTimersByTime(220));await flush();expect(container.textContent).toContain('4,200');});

it('separates the requested front and back metrics and marks missing new data without fabricating zeroes',async()=>{vi.mocked(api).mockImplementation(path=>Promise.resolve(fallback(path)) as any);await render();const sections=[...container.querySelectorAll('.weekly-metric-group')];expect(sections).toHaveLength(2);expect(sections[0].textContent).toContain('微信通过率');expect(sections[0].textContent).toContain('本期首次派单');expect(sections[1].textContent).toContain('到院人数');expect(sections[1].textContent).toContain('到院成交率');for(const name of ['微信通过率','到院人数','到院率','到院成交率']){const card=[...container.querySelectorAll('.weekly-metric')].find(element=>element.textContent?.includes(name));expect(card?.textContent).toContain('—');}expect(container.textContent).toContain('首次派单、微信通过率、到院待确认');});

it('restores authorized member and dates when reopening the data center',async()=>{vi.mocked(api).mockImplementation(path=>Promise.resolve(fallback(path)) as any);await render();await act(async()=>state.memberChange('member-a'));await act(async()=>state.rangeChange([dayjs('2026-10-01'),dayjs('2026-10-17')]));await act(async()=>vi.advanceTimersByTime(220));await flush();await act(async()=>root.unmount());root=createRoot(container);vi.mocked(api).mockClear();await render();expect(vi.mocked(api).mock.calls.every(([path])=>path.includes('userId=member-a')&&path.includes('startDate=2026-10-01')&&path.includes('endDate=2026-10-17'))).toBe(true);});
it('does not restore an out-of-scope member or brand from browser state',async()=>{sessionStorage.setItem('workbench:data-center:manager-a:MANAGER',JSON.stringify({brand:'ZHENYAN',teamId:'other-team',userId:'other-member',start:'2026-10-01',end:'2026-10-17'}));vi.mocked(api).mockImplementation(path=>Promise.resolve(fallback(path)) as any);await render();expect(vi.mocked(api).mock.calls.every(([path])=>path.includes('brand=YEMEI')&&path.includes('teamId=team-a')&&!path.includes('other-member'))).toBe(true);});

it('switches the report and sales views while retaining the selected scope',async()=>{vi.mocked(api).mockImplementation(path=>Promise.resolve(fallback(path)) as any);await render();await act(async()=>state.memberChange('member-a'));await act(async()=>vi.advanceTimersByTime(220));await flush();expect(container.querySelector('[data-testid="sales"]')).toBeNull();const tab=[...container.querySelectorAll('button')].find(button=>button.textContent==='成交分析')!;await act(async()=>tab.click());const sales=container.querySelector('[data-testid="sales"]')!;expect(sales.parentElement?.hasAttribute('hidden')).toBe(false);expect(sales.textContent).toContain('member-a');expect(container.querySelector('.weekly-metric-group')?.parentElement?.parentElement?.hasAttribute('hidden')).toBe(true);});

it('stops in-flight weekly reads on sales and only refreshes sales summary for a new range',async()=>{
  const pending=deferred<unknown>();
  vi.mocked(api).mockImplementation(path=>path.includes('weekly-report')?pending.promise as any:Promise.resolve(fallback(path)) as any);
  await render();
  const reads=vi.mocked(api).mock.calls.map(([,options])=>options?.signal);
  expect(reads).toHaveLength(2);
  await act(async()=>[...container.querySelectorAll('button')].find(button=>button.textContent==='成交分析')!.click());
  expect(reads.every(signal=>signal?.aborted)).toBe(true);
  vi.mocked(api).mockClear();
  await act(async()=>state.rangeChange([dayjs('2026-10-01'),dayjs('2026-10-17')]));
  await act(async()=>vi.advanceTimersByTime(220));
  await flush();
  expect(vi.mocked(api).mock.calls.map(([path])=>path)).toEqual([
    '/metrics/data-center?brand=YEMEI&startDate=2026-10-01&endDate=2026-10-17&teamId=team-a&summaryProfile=report&summaryOnly=true',
  ]);
});

it('restores the sales tab immediately when it was selected before leaving',async()=>{sessionStorage.setItem('workbench:data-center:manager-a:MANAGER',JSON.stringify({view:'SALES'}));vi.mocked(api).mockImplementation(path=>Promise.resolve(fallback(path)) as any);await render();expect(container.querySelector('[data-testid="sales"]')?.parentElement?.hasAttribute('hidden')).toBe(false);});


it('returns from a person to the whole team through an explicit option and persists that scope',async()=>{
  vi.mocked(api).mockImplementation(path=>Promise.resolve(fallback(path)) as any);
  await render();
  const select=()=>container.querySelector('select[aria-label="全部成员"]') as HTMLSelectElement;
  expect(select().options[0].text).toBe('整个团队');
  await act(async()=>state.memberChange('member-a'));
  await act(async()=>vi.advanceTimersByTime(220));
  await flush();
  vi.mocked(api).mockClear();
  await act(async()=>{
    select().value='';
    select().dispatchEvent(new Event('change',{bubbles:true}));
  });
  await act(async()=>vi.advanceTimersByTime(220));
  await flush();
  expect(coreCalls()).toHaveLength(2);
  for(const [path] of vi.mocked(api).mock.calls){
    const query=new URL(path,'http://localhost').searchParams;
    expect(query.get('teamId')).toBe('team-a');
    expect(query.has('userId')).toBe(false);
  }
  expect(JSON.parse(sessionStorage.getItem('workbench:data-center:manager-a:MANAGER')!).userId).toBeUndefined();
  await act(async()=>[...container.querySelectorAll('button')].find(button=>button.textContent==='成交分析')!.click());
  expect(container.textContent).toContain('成交看板:团队:team-a:YEMEI');
  await act(async()=>root.unmount());
  root=createRoot(container);
  vi.mocked(api).mockClear();
  await render();
  expect(select().value).toBe('');
  expect(vi.mocked(api).mock.calls.every(([path])=>!new URL(path,'http://localhost').searchParams.has('userId'))).toBe(true);
});

it('admin can return to all authorized teams and switching teams clears the chosen person',async()=>{
  const admin={...data,user:{id:'admin-a',role:'SUPER_ADMIN'},teams:[...data.teams,{id:'team-b',name:'乙组',brand:'ZHENYAN'}]};
  vi.mocked(api).mockImplementation(path=>Promise.resolve(fallback(path)) as any);
  await act(async()=>root.render(<DataCenterPage data={admin}/>));
  await act(async()=>state.teamChange('team-a'));
  await act(async()=>state.memberChange('member-a'));
  await act(async()=>vi.advanceTimersByTime(220));
  await flush();
  vi.mocked(api).mockClear();
  const teamSelect=container.querySelector('select[aria-label="当前范围全部团队"]') as HTMLSelectElement;
  expect(teamSelect.options[0].text).toBe('当前范围全部团队');
  await act(async()=>{
    teamSelect.value='';
    teamSelect.dispatchEvent(new Event('change',{bubbles:true}));
  });
  await act(async()=>vi.advanceTimersByTime(220));
  await flush();
  expect(coreCalls()).toHaveLength(2);
  expect(vi.mocked(api).mock.calls.every(([path])=>{
    const query=new URL(path,'http://localhost').searchParams;
    return !query.has('teamId')&&!query.has('userId');
  })).toBe(true);
  expect(container.querySelector('select[aria-label="全部成员"]')?.textContent).toContain('当前范围全部成员');
});

it('places city coverage directly after the top-five row and passes the same report scope',async()=>{
  vi.mocked(api).mockImplementation(path=>Promise.resolve(fallback(path)) as any);await render();
  expect(Array.from(container.querySelectorAll('button')).map(button=>button.textContent)).toContain('周报/月报');
  expect(Array.from(container.querySelectorAll('h3')).some(heading=>heading.textContent?.startsWith('周报/月报 · '))).toBe(true);
  await act(async()=>state.memberChange('member-a'));await act(async()=>vi.advanceTimersByTime(220));await flush();
  const top=container.querySelector('[data-testid="weekly-top-five"]')!;const query=new URLSearchParams(top.getAttribute('data-query')!);
  expect(query.get('teamId')).toBe('team-a');expect(query.get('userId')).toBe('member-a');expect(query.get('brand')).toBe('YEMEI');expect(top.getAttribute('data-active')).toBe('true');
  const cities=container.querySelector('[data-testid="weekly-cities"]')!;
  expect(top.nextElementSibling).toBe(cities);
  expect(cities.getAttribute('data-query')).toBe(top.getAttribute('data-query'));
  const cycle=container.querySelector('[data-testid="weekly-cycle"]')!;
  expect(cycle.getAttribute('data-query')).toBe(top.getAttribute('data-query'));
  expect(cycle.closest('.weekly-metric-group')?.querySelector('h3')?.textContent).toBe('后端数据');
  expect(cities.getAttribute('data-active')).toBe('true');
  const filed=container.querySelector('[data-testid="weekly-filed-deal"]')!;
  expect(filed.getAttribute('data-query')).toBe(top.getAttribute('data-query'));
  expect(filed.closest('.weekly-metric-group')?.querySelector('h3')?.textContent).toBe('后端数据');
  expect(filed.parentElement?.previousElementSibling?.querySelector('.weekly-metric span')?.textContent).toBe('成交金额');
});

it('computes the overall dispatch customer value from the same selected-period summary without another request',async()=>{
  vi.mocked(api).mockImplementation(path=>Promise.resolve(path.includes('section=week')?{...fallback(path),week:{...week.week,gmv:1000,dispatchCustomers:7,firstDispatchCustomers:2}}:fallback(path)) as any);
  await render();const card=[...container.querySelectorAll('.weekly-metric')].find(row=>row.textContent?.startsWith('当月派单客户价值'))!;
  expect(card.textContent).toBe('当月派单客户价值142.86元/人');expect(coreCalls()).toHaveLength(2);
  expect(vi.mocked(api).mock.calls.some(([path])=>path.includes('historical'))).toBe(false);
});

it.each([
  ['zero-dispatch',0,4200,'SUCCESS',undefined,'—'],
  ['unknown-dispatch',undefined,4200,'SUCCESS',undefined,'—'],
  ['failed-summary',4,4200,'STALE','upstream unavailable','—'],
  ['confirmed-zero-value',4,0,'SUCCESS',undefined,'0元/人'],
])('distinguishes %s when displaying dispatch value',async(_name,dispatchCustomers,gmv,syncStatus,warning,expected)=>{
  vi.mocked(api).mockImplementation(path=>Promise.resolve(path.includes('section=week')?{...fallback(path),syncStatus,warning,week:{...week.week,dispatchCustomers,gmv}}:fallback(path)) as any);
  await render();const card=[...container.querySelectorAll('.weekly-metric')].find(row=>row.textContent?.startsWith('当月派单客户价值'))!;
  expect(card.textContent).toBe(`当月派单客户价值${expected}`);
});

it('keeps the two dispatch values separate and passes month plus the authorized scope to history',async()=>{
  vi.mocked(api).mockImplementation(path=>Promise.resolve(fallback(path)) as any);await render();
  await act(async()=>state.memberChange('member-a'));await act(async()=>state.rangeChange([dayjs('2026-10-02'),dayjs('2026-10-17')]));await act(async()=>vi.advanceTimersByTime(220));await flush();
  expect(container.textContent).toContain('当月派单客户价值');const history=container.querySelector('[data-testid="historical-week-value"]')!;
  expect(history.getAttribute('data-month')).toBe('2026-10');expect(history.getAttribute('data-user')).toBe('member-a');expect(history.getAttribute('data-team')).toBe('team-a');expect(history.getAttribute('data-brand')).toBe('YEMEI');
});

it('restores member comparison without loading unrelated weekly or monthly data',async()=>{
 sessionStorage.setItem('workbench:data-center:manager-a:MANAGER',JSON.stringify({view:'COMPARE'}));
 vi.mocked(api).mockImplementation(path=>Promise.resolve(path.includes('/member-comparison')?{rows:[],teams:[],updatedAt:'2026-10-19T06:00:00Z'}:fallback(path)) as any);
 await render();expect(vi.mocked(api).mock.calls.every(([path])=>path.includes('/member-comparison'))).toBe(true);
 expect(container.textContent).toContain('成员对比');
});


it('shows unavailable dispatch progress without hiding confirmed deal amounts',async()=>{
  vi.mocked(api).mockImplementation(path=>Promise.resolve(fallback(path)) as any);
  await render();
  const cards=[...container.querySelectorAll('.weekly-goal-card')];
  expect(cards[0].textContent).toContain('8,400');
  expect(cards[1].textContent).toContain('月数据 —');
  expect(cards[1].textContent).toContain('月进度 —');
  expect(cards[1].textContent).toContain('本期进度 —');
  expect(cards[1].textContent).not.toContain('—人');
});

it('uses a prorated target and selected actual for period progress while retaining monthly progress',async()=>{
  vi.mocked(api).mockImplementation(path=>{
    const response=fallback(path);
    const query=new URL(path,'http://localhost').searchParams;
    if(query.get('section')!=='week')return Promise.resolve(response) as any;
    const shortPeriod=query.get('startDate')==='2026-10-10';
    return Promise.resolve({...response,periodGoals:shortPeriod?{gmv:2500,firstDispatchCustomers:25}:week.periodGoals,
      week:{...week.week,gmv:shortPeriod?1750:4200,firstDispatchCustomers:shortPeriod?5:12}}) as any;
  });
  await render();
  const cards=()=>[...container.querySelectorAll('.weekly-goal-card')].map(card=>card.textContent);
  expect(cards()[0]).toContain('月进度 84%');
  expect(cards()[0]).toContain('本期进度 84%');
  expect(cards()[1]).toContain('本期进度 24%');
  await act(async()=>state.rangeChange([dayjs('2026-10-10'),dayjs('2026-10-17')]));
  await act(async()=>vi.advanceTimersByTime(220));
  await flush();
  expect(cards()[0]).toContain('月进度 84%');
  expect(cards()[0]).toContain('本期折算目标 2,500元');
  expect(cards()[0]).toContain('本期数据 1,750元');
  expect(cards()[0]).toContain('本期进度 70%');
  expect(cards()[1]).toContain('本期进度 20%');
});

it('opens a specific review shortcut instead of the previously saved tab',async()=>{
  sessionStorage.setItem('workbench:data-center:manager-a:MANAGER',JSON.stringify({view:'COMPARE'}));
  vi.mocked(api).mockImplementation(path=>Promise.resolve(fallback(path)) as any);
  await act(async()=>root.render(<DataCenterPage data={data} requestedView="SALES"/>));
  await act(async()=>vi.advanceTimersByTime(220));
  await flush();
  expect(container.querySelector('[data-testid="sales"]')?.parentElement?.hasAttribute('hidden')).toBe(false);
  expect(vi.mocked(api).mock.calls.every(([path])=>!path.includes('/member-comparison')&&!path.includes('/weekly-report'))).toBe(true);
});

it('shows all four stars in one request and supports team and personal comparison',async()=>{
  const mock=vi.mocked(api);
  const quality={syncStatus:'SUCCESS',firstDispatchCustomers:20,stars:[1,2,3,4],drillDown:'team',
    comparisonTeams:[{id:'team-a',name:'团队样例',brand:'YEMEI'}]};
  mock.mockImplementation(path=>{
    if(!path.includes('/customer-quality'))return Promise.resolve(fallback(path)) as any;
    const query=new URL(path,'http://localhost').searchParams;
    if(query.get('section')!=='breakdown')return Promise.resolve(quality) as any;
    const individual=query.get('groupBy')==='member';
    const groupName=query.get('teamId')?'组内人员':'跨组人员';
    return Promise.resolve({kind:individual?'member':'team',total:1,pageSize:10,rows:[{
      ...quality,firstDispatchCustomers:10,id:individual?'member-a':'team-a',name:individual?groupName:'团队样例',teamName:'团队样例',
    }]}) as any;
  });
  const admin={...data,user:{id:'admin',role:'SUPER_ADMIN'}};
  await act(async()=>root.render(<DataCenterPage data={admin}/>));
  await act(async()=>vi.advanceTimersByTime(220));await flush();
  expect(container.querySelector('.weekly-metric-group .customer-quality')?.textContent).toContain('4 星20%');
  expect(mock.mock.calls.some(([path])=>path.includes('section=breakdown'))).toBe(false);
  const click=async(label:string)=>act(async()=>[...container.querySelectorAll('button')].find(button=>button.textContent===label)!.click());
  mock.mockClear();
  await click('客户质量星级');
  expect(mock).toHaveBeenCalledTimes(0);
  await act(async()=>[...container.querySelectorAll<HTMLButtonElement>('button.customer-quality-tile')][3].click());
  expect(mock).toHaveBeenCalledTimes(1);
  expect(mock.mock.lastCall?.[0]).toContain('groupBy=team');
  expect([...container.querySelectorAll('.customer-quality-table thead th')].map(cell=>cell.textContent?.replace('↕','').trim()))
    .toEqual(['团队','首次派单','1 星','2 星','3 星','4 星']);
  expect([...container.querySelectorAll('.customer-quality-star-cell')].map(cell=>cell.textContent))
    .toEqual(['10%1 人','20%2 人','30%3 人','40%4 人']);
  await click('团队样例');
  expect(mock.mock.lastCall?.[0]).toContain('teamId=team-a');
  expect(container.querySelector('.customer-quality-table tbody th')?.textContent).toContain('组内人员');
  await click('查看全部个人');
  expect(mock.mock.lastCall?.[0]).toContain('groupBy=member');
  expect(mock.mock.lastCall?.[0]).not.toContain('teamId=');
  expect(container.querySelector('.customer-quality-table tbody th')?.textContent).toContain('跨组人员团队样例');
  await click('团队对比');
  await click('个人对比');
  expect(mock.mock.lastCall?.[0]).toContain('groupBy=member');
  expect(container.querySelector('.customer-quality-table table')?.getAttribute('aria-label')).toBe('个人星级对比');
  const changeSort=async(label:string)=>act(async()=>container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click());
  mock.mockClear();
  await act(async()=>state.qualityTeamChange('team-a'));
  expect(mock).toHaveBeenCalledTimes(0);
  await changeSort('按 3 星客户人数降序排序');
  expect(mock).toHaveBeenCalledTimes(1);
  expect(mock.mock.lastCall?.[0]).toContain('full=true');
  expect(mock.mock.lastCall?.[0]).toContain('teamId=team-a');
  expect(container.querySelector('th[aria-sort="descending"]')?.textContent).toContain('3 星');
  await changeSort('按 3 星客户人数升序排序');
  expect(container.querySelector('th[aria-sort="ascending"]')?.textContent).toContain('3 星');
  await click('按占比');
  expect(mock).toHaveBeenCalledTimes(1);
  await act(async()=>state.qualityTeamChange(undefined));
  expect(mock.mock.lastCall?.[0]).not.toContain('teamId=');
  expect(mock.mock.lastCall?.[0]).toContain('full=true');
});

it('shares the selected department across both reports, comparison, sales and quality',async()=>{
  const admin={...data,user:{id:'admin-departments',role:'SUPER_ADMIN'},teams:[
    {...data.teams[0],name:'甲组',departmentId:'dept-a'},
    {id:'team-b',name:'乙组',brand:'YEMEI',departmentId:'dept-b'},
    {id:'team-c',name:'丙组',brand:'ZHENYAN',departmentId:'dept-c'},
  ],members:[...data.members,{id:'member-b',name:'乙',username:'b',teamId:'team-b',role:'OPERATOR',active:true}]};
  vi.mocked(api).mockImplementation(path=>{
    if(path==='/departments')return Promise.resolve([
      {id:'dept-a',name:'野美一部',brand:'YEMEI'},{id:'dept-b',name:'野美二部',brand:'YEMEI'},{id:'dept-c',name:'帧颜一部',brand:'ZHENYAN'},
    ]) as any;
    if(path.startsWith('/metrics/member-comparison'))return Promise.resolve({rows:[],teams:[]}) as any;
    return Promise.resolve(fallback(path)) as any;
  });
  await act(async()=>root.render(<DataCenterPage data={admin}/>));
  await flush();
  await act(async()=>state.teamChange('team-b'));
  await act(async()=>state.memberChange('member-b'));
  vi.mocked(api).mockClear();
  const choose=async (selector:string,value:string)=>await act(async()=>{
    const select=container.querySelector(selector) as HTMLSelectElement;
    select.value=value;select.dispatchEvent(new Event('change',{bubbles:true}));
  });
  await choose('select[aria-label="筛选部门"]','dept-a');
  await act(async()=>vi.advanceTimersByTime(220));await flush();
  expect(container.querySelector('select[aria-label="当前范围全部团队"]')?.textContent).toContain('甲组');
  expect(container.querySelector('select[aria-label="当前范围全部团队"]')?.textContent).not.toContain('乙组');
  expect(container.querySelector('select[aria-label="全部成员"]')?.textContent).not.toContain('乙');
  expect(coreCalls()).toHaveLength(2);
  for(const [path] of vi.mocked(api).mock.calls){
    const params=new URL(path,'http://localhost').searchParams;
    expect(params.get('departmentId')).toBe('dept-a');
    expect(params.has('teamId')).toBe(false);
    expect(params.has('userId')).toBe(false);
  }
  const top=container.querySelector('[data-testid="weekly-top-five"]');
  expect(top?.getAttribute('data-query')).toContain('departmentId=dept-a');
  expect(container.querySelector('[data-testid="historical-week-value"]')?.getAttribute('data-department')).toBe('dept-a');
  const tab=async(name:string)=>await act(async()=>[...container.querySelectorAll('button')].find(button=>button.textContent===name)!.click());
  await tab('成交分析');await flush();
  expect(container.querySelector('[data-testid="sales"]')?.getAttribute('data-department')).toBe('dept-a');
  await tab('成员对比');await act(async()=>vi.advanceTimersByTime(220));await flush();
  expect(vi.mocked(api).mock.calls.some(([path])=>path.startsWith('/metrics/member-comparison?')&&path.includes('departmentId=dept-a'))).toBe(true);
  await tab('帧颜');await flush();
  const deptSelect=container.querySelector('select[aria-label="筛选部门"]') as HTMLSelectElement;
  expect(deptSelect.value).toBe('');
  expect(deptSelect.textContent).toContain('帧颜一部');
  expect(deptSelect.textContent).not.toContain('野美一部');
});
