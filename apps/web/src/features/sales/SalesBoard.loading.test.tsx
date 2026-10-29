// @vitest-environment jsdom
import React,{act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {SalesBoard} from './SalesBoard';
import {api} from '../../api';

vi.mock('../../api',()=>({api:vi.fn()}));
vi.mock('../../shared/components/CrmDataStatus',()=>({CrmDataStatus:()=>null}));
vi.mock('../../shared/components/FeedbackState',()=>({FeedbackState:({title,detail}:any)=><div>{title} {detail}</div>}));
vi.mock('../../shared/components/BoundedTable',()=>({BoundedTable:({dataSource,columns}:any)=><div>{dataSource.map((r:any)=><div key={r.id}>{columns.map((c:any,i:number)=><span key={i}>{c.render?c.render(r[c.dataIndex],r):r[c.dataIndex]}</span>)}</div>)}</div>}));
vi.mock('antd',()=>{
  const Box=({children}:any)=><div>{children}</div>;const Picker=Object.assign(()=>null,{RangePicker:()=>null});
  return {Alert:({message,action}:any)=><div>{message}{action}</div>,Button:({children,onClick}:any)=><button onClick={onClick}>{children}</button>,DatePicker:Picker,Drawer:()=>null,Empty:Box,Input:Box,Segmented:()=>null,Space:Box,Tag:Box};
});
const deferred=<T,>()=>{let resolve!:(v:T)=>void,reject!:(e:Error)=>void;const promise=new Promise<T>((yes,no)=>{resolve=yes;reject=no});return {promise,resolve,reject};};
const flush=()=>act(async()=>{for(let i=0;i<12;i++)await Promise.resolve();});
const project={id:'p',name:'项目甲',gmv:10000,deal_orders:2,deal_customers:2,dispatch_customers:4,share:100,cycle_days:10,cycle_samples:2};
const overview={gmv:10000,deal_orders:2,deal_customers:2,average_order_value:5000,cycle_days:10,cycle_samples:2,cycle_buckets:[1,1,0],dispatch_projects:[project],deal_projects:[project]};
const current={startDate:'2026-10-01',endDate:'2026-10-29',previousStart:'2026-09-01',previousEnd:'2026-09-29',current:overview,syncStatus:'SUCCESS',syncedAt:'2026-10-29T00:00:00Z',updatedAt:'2026-10-29T00:00:00Z'};
let container:HTMLDivElement,root:Root;
beforeEach(()=>{(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;vi.mocked(api).mockReset();container=document.createElement('div');document.body.append(container);root=createRoot(container);});
afterEach(async()=>{await act(async()=>root.unmount());container.remove();});
const render=async()=>{await act(async()=>root.render(<SalesBoard teamId="team-a" month="2026-10"/>));await flush();};

it('shows current metrics while the previous period is still loading, then adds comparison',async()=>{
  const slow=deferred<any>();vi.mocked(api).mockImplementation(path=>path.includes('section=previous')?slow.promise:Promise.resolve(current) as any);
  await render();expect(container.textContent).toContain('10,000');expect(container.textContent).toContain('上期读取中');expect(container.textContent).not.toContain('上期无派单样本');
  slow.resolve({previous:{...overview,gmv:8000}});await flush();expect(container.textContent).toContain('8,000');expect(container.textContent).toContain('+25.0%');
});
it('keeps current metrics and offers an independent retry when previous period fails',async()=>{
  vi.mocked(api).mockImplementation(path=>path.includes('section=previous')?Promise.reject(new Error('unavailable')):Promise.resolve(current) as any);
  await render();expect(container.textContent).toContain('10,000');expect(container.textContent).toContain('上期对比暂时无法读取');expect(container.textContent).toContain('重试上期');
});
it('shows verified aggregate totals while current project details are still pending',async()=>{
  const currentSlow=deferred<any>(),priorSlow=deferred<any>();
  const quick={startDate:current.startDate,endDate:current.endDate,summary:{gmv:10000,deal_orders:2,deal_customers:2,average_order_value:5000},syncStatus:'SUCCESS',syncedAt:current.syncedAt,updatedAt:current.updatedAt};
  vi.mocked(api).mockImplementation(path=>path.includes('section=summary')?Promise.resolve(quick) as any:path.includes('section=previous')?priorSlow.promise:currentSlow.promise);
  await render();expect(container.textContent).toContain('10,000');expect(container.textContent).toContain('成交汇总已加载');expect(container.textContent).not.toContain('项目甲');
  currentSlow.resolve(current);await flush();expect(container.textContent).toContain('项目甲');expect(container.textContent).toContain('上期读取中');
  priorSlow.resolve({previous:overview});await flush();expect(container.textContent).not.toContain('上期读取中');
});
