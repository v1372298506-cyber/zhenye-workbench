// @vitest-environment jsdom
import React,{act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {SalesBoard} from './SalesBoard';
import {api} from '../../api';

vi.mock('../../api',()=>({api:vi.fn()}));
vi.mock('../../shared/components/CrmDataStatus',()=>({CrmDataStatus:()=>null}));
vi.mock('../../shared/components/FeedbackState',()=>({FeedbackState:({title,detail}:any)=><div>{title} {detail}</div>}));
vi.mock('../../shared/components/BoundedTable',()=>({BoundedTable:({dataSource,columns}:any)=><div>{dataSource.map((r:any)=><div key={r.id}>{columns.map((c:any,i:number)=><span key={i} data-column={c.title}>{c.render?c.render(r[c.dataIndex],r):r[c.dataIndex]}</span>)}</div>)}</div>}));
vi.mock('antd',()=>{
  const Box=({children}:any)=><div>{children}</div>;const Picker=Object.assign(()=>null,{RangePicker:()=>null});
  return {Alert:({message,action}:any)=><div>{message}{action}</div>,Button:({children,onClick}:any)=><button onClick={onClick}>{children}</button>,DatePicker:Picker,Drawer:()=>null,Empty:Box,Input:Box,Segmented:({options,onChange}:any)=><div>{options.map((option:any)=><button key={option.value} onClick={()=>onChange(option.value)}>{option.label}</button>)}</div>,Space:Box,Tag:Box};
});
const deferred=<T,>()=>{let resolve!:(v:T)=>void,reject!:(e:Error)=>void;const promise=new Promise<T>((yes,no)=>{resolve=yes;reject=no});return {promise,resolve,reject};};
const flush=()=>act(async()=>{for(let i=0;i<12;i++)await Promise.resolve();});
const project={id:'p',name:'项目甲',gmv:10000,deal_orders:2,deal_customers:2,dispatch_customers:4,share:100,cycle_days:10,cycle_samples:2};
const overview={gmv:10000,deal_orders:2,deal_customers:2,average_order_value:5000,cycle_days:10,cycle_samples:2,cycle_buckets:[1,1,0],dispatch_projects:[project],deal_projects:[project]};
const current={startDate:'2026-10-01',endDate:'2026-10-29',previousStart:'2026-09-01',previousEnd:'2026-09-29',current:overview,syncStatus:'SUCCESS',syncedAt:'2026-10-29T00:00:00Z',updatedAt:'2026-10-29T00:00:00Z'};
let container:HTMLDivElement,root:Root;
beforeEach(()=>{(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;vi.mocked(api).mockReset();container=document.createElement('div');document.body.append(container);root=createRoot(container);});
afterEach(async()=>{await act(async()=>root.unmount());container.remove();});
const click=async(label:string)=>{const button=[...container.querySelectorAll('button')].find(element=>element.textContent===label);expect(button).toBeTruthy();await act(async()=>button!.click());await flush();};
const render=async()=>{await act(async()=>root.render(<SalesBoard teamId="team-a" month="2026-10"/>));await flush();};

it('shows current metrics while the previous period is still loading, then adds comparison',async()=>{
  const slow=deferred<any>();vi.mocked(api).mockImplementation(path=>path.includes('section=previous')?slow.promise:Promise.resolve(current) as any);
  await render();await click('查看上期对比');expect(container.textContent).toContain('10,000');expect(container.textContent).toContain('上期读取中');expect(container.textContent).not.toContain('上期无派单样本');
  slow.resolve({previous:{...overview,gmv:8000}});await flush();expect(container.textContent).toContain('8,000');expect(container.textContent).toContain('+25.0%');
});
it.each([
  ['派单项目','.sales-kpi'],
  ['派单项目','[data-column="派单人数 / 占比"]'],
  ['派单项目','[data-column="成交人数 / 成交率"]'],
  ['成交项目','[data-column="成交订单 / 人数"]'],
  ['成交项目','[data-column="成交金额"]'],
])('opens the comparison from %s at %s',async(tab,selector)=>{
  vi.mocked(api).mockImplementation(path=>Promise.resolve(path.includes('section=previous')?{previous:overview}:current) as any);
  await render();
  if(tab==='成交项目')await click(tab);
  expect(vi.mocked(api).mock.calls.some(([path])=>path.includes('section=previous'))).toBe(false);
  const prompt=container.querySelector<HTMLButtonElement>(`${selector} button.sales-previous-link`);
  expect(prompt?.textContent).toBe('点击查看上期对比');
  await act(async()=>prompt!.click());
  await flush();
  expect(vi.mocked(api).mock.calls.filter(([path])=>path.includes('section=previous'))).toHaveLength(1);
  expect(container.textContent).toContain('较上期');
});

it('keeps current metrics and offers an independent retry when previous period fails',async()=>{
  vi.mocked(api).mockImplementation(path=>path.includes('section=previous')?Promise.reject(new Error('unavailable')):Promise.resolve(current) as any);
  await render();await click('查看上期对比');expect(container.textContent).toContain('10,000');expect(container.textContent).toContain('上期对比暂时无法读取');expect(container.textContent).toContain('重试上期');
});
it('shows verified aggregate totals while current project details are still pending',async()=>{
  const currentSlow=deferred<any>(),priorSlow=deferred<any>();
  const quick={startDate:current.startDate,endDate:current.endDate,summary:{gmv:10000,deal_orders:2,deal_customers:2,average_order_value:5000},syncStatus:'SUCCESS',syncedAt:current.syncedAt,updatedAt:current.updatedAt};
  vi.mocked(api).mockImplementation(path=>path.includes('section=summary')?Promise.resolve(quick) as any:path.includes('section=previous')?priorSlow.promise:currentSlow.promise);
  await render();expect(container.textContent).toContain('10,000');expect(container.textContent).toContain('成交汇总已加载');expect(container.textContent).not.toContain('项目甲');
  await click('点击查看上期对比');currentSlow.resolve(current);await flush();expect(container.textContent).toContain('项目甲');expect(container.textContent).toContain('上期读取中');
  priorSlow.resolve({previous:overview});await flush();expect(container.textContent).not.toContain('上期读取中');
});

it('starts sales requests only when activated, aborts when hidden, and refreshes on reopening',async()=>{
  const pending=deferred<any>();vi.mocked(api).mockImplementation(()=>pending.promise as any);
  await act(async()=>root.render(<SalesBoard teamId="team-a" month="2026-10" active={false}/>));await flush();expect(api).not.toHaveBeenCalled();
  await act(async()=>root.render(<SalesBoard teamId="team-a" month="2026-10" active/>));await flush();expect(api).toHaveBeenCalledTimes(2);
  const signals=vi.mocked(api).mock.calls.map(([,init])=>init?.signal as AbortSignal);expect(signals.every(signal=>signal&&!signal.aborted)).toBe(true);
  await act(async()=>root.render(<SalesBoard teamId="team-a" month="2026-10" active={false}/>));expect(signals.every(signal=>signal.aborted)).toBe(true);
  vi.mocked(api).mockClear();await act(async()=>root.render(<SalesBoard teamId="team-a" month="2026-10" active/>));await flush();expect(api).toHaveBeenCalledTimes(2);
});

const quick={startDate:current.startDate,endDate:current.endDate,summary:{gmv:10000,deal_orders:2,deal_customers:2,average_order_value:5000},syncStatus:'SUCCESS',syncedAt:current.syncedAt,updatedAt:current.updatedAt};
const member={id:'member-a',name:'成员甲',role:'OPERATOR',status:'SUCCESS',previousStatus:'SUCCESS',current:{gmv:3000,deal_orders:1},previous:{gmv:2000,deal_orders:1}};
it('loads member contributions without waiting for project details and cancels the unused project request',async()=>{
  const slow=deferred<any>();let projectSignal:AbortSignal|undefined;
  vi.mocked(api).mockImplementation((path,init)=>{if(path.includes('section=summary'))return Promise.resolve(quick) as any;if(path.includes('section=members'))return Promise.resolve({members:[member]}) as any;projectSignal=init?.signal as AbortSignal;return slow.promise;});
  await render();expect(vi.mocked(api).mock.calls.some(([path])=>path.includes('section=previous'))).toBe(false);
  await click('成员贡献');expect(projectSignal?.aborted).toBe(true);expect(container.textContent).toContain('成员甲');expect(container.textContent).toContain('3,000');expect(container.textContent).toContain('30.0%');
  slow.resolve(current);await flush();expect(container.textContent).toContain('成员甲');expect(container.textContent).not.toContain('项目甲');
});
it('offers a member-only retry even when project details have failed',async()=>{
  let fail=true;vi.mocked(api).mockImplementation(path=>path.includes('section=summary')?Promise.resolve(quick) as any:path.includes('section=members')?(fail?Promise.reject(new Error('unavailable')):Promise.resolve({members:[member]})) as any:Promise.reject(new Error('unavailable')));
  await render();await click('成员贡献');expect(container.textContent).toContain('重试成员贡献');vi.mocked(api).mockClear();fail=false;
  await click('重试成员贡献');expect(api).toHaveBeenCalledTimes(1);expect(vi.mocked(api).mock.calls[0][0]).toContain('section=members');expect(container.textContent).toContain('成员甲');
});
it('does not fabricate zero contribution when the team summary is unavailable',async()=>{
  vi.mocked(api).mockImplementation(path=>path.includes('section=members')?Promise.resolve({members:[member]}) as any:Promise.reject(new Error('unavailable')));
  await render();await click('成员贡献');expect(container.textContent).toContain('3,000');expect(container.textContent).toContain('贡献占比待确认');expect(container.querySelector('[data-column="团队贡献占比"]')?.textContent).toBe('—');
});
it('reuses displayed results when switching tabs and rereads after explicit refresh',async()=>{
  vi.mocked(api).mockImplementation(path=>Promise.resolve(path.includes('section=summary')?quick:path.includes('section=members')?{members:[member]}:current) as any);
  await render();await click('成员贡献');expect(container.textContent).toContain('成员甲');expect(api).toHaveBeenCalledTimes(3);
  await click('派单项目');expect(container.textContent).toContain('项目甲');await click('成员贡献');expect(api).toHaveBeenCalledTimes(3);
  await click('刷新');expect(api).toHaveBeenCalledTimes(5);
});
it('retries an unavailable summary independently without reloading successful contributions',async()=>{
  let fail=true;
  vi.mocked(api).mockImplementation(path=>path.includes('section=summary')?(fail?Promise.reject(Error('unavailable')):Promise.resolve(quick)) as any
    :path.includes('section=members')?Promise.resolve({members:[member]}) as any:Promise.reject(Error('detail unavailable')));
  await render();await click('成员贡献');expect(container.textContent).toContain('贡献占比待确认');vi.mocked(api).mockClear();fail=false;
  await click('重试成交汇总');expect(api).toHaveBeenCalledTimes(1);expect(vi.mocked(api).mock.calls[0][0]).toContain('section=summary');expect(container.textContent).toContain('30.0%');
});


it('reuses confirmed details for the team contribution denominator when the quick request fails',async()=>{
  vi.mocked(api).mockImplementation(path=>path.includes('section=summary')?Promise.reject(Error('unavailable'))
    :Promise.resolve(path.includes('section=members')?{members:[member]}:current) as any);
  await render();await click('成员贡献');
  expect(container.textContent).toContain('30.0%');
  expect(container.textContent).not.toContain('重试成交汇总');
  expect(vi.mocked(api).mock.calls.filter(([path])=>path.includes('section=summary'))).toHaveLength(1);
});

it('uses the data center summary without a duplicate sales summary request',async()=>{
  vi.mocked(api).mockImplementation(()=>Promise.resolve(current) as any);
  await act(async()=>root.render(<SalesBoard teamId="team-a" month="2026-10"
    scopeRange={[current.startDate,current.endDate]} sharedSummary={{...quick,syncStatus:'SUCCESS'}}/>));
  await flush();
  expect(vi.mocked(api).mock.calls.map(([path])=>new URLSearchParams(path.split('?')[1]).get('section'))).toEqual(['current']);
});
