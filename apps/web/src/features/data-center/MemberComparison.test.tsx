// @vitest-environment jsdom
import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import {MemberComparison} from './MemberComparison';
import {api} from '../../api';
vi.mock('../../api',()=>({api:vi.fn()}));
vi.mock('antd',()=>({Alert:({message,action}:any)=><div>{message}{action}</div>,Button:({children,onClick,disabled,loading}:any)=><button onClick={onClick} disabled={disabled||loading}>{children}</button>,Segmented:({options,onChange}:any)=><div>{options.map((option:any)=><button key={option.value} onClick={()=>onChange(option.value)}>{option.label}</button>)}</div>}));
const data={teams:[{id:'t1',name:'甲组',departmentId:'d1',departmentName:'一部'},{id:'t2',name:'乙组',departmentId:'d2',departmentName:'二部'}],updatedAt:'2026-11-25T10:00:00Z',rows:Array.from({length:13},(_,i)=>({id:'m'+i,name:'成员'+i,username:'member'+i,role:'OPERATOR',teamId:i<10?'t1':'t2',syncStatus:'SUCCESS',firstDispatchCustomers:20-i,totalCustomers:30-i,gmv:1000+i,periodDispatchValue:100+i}))};
let root:Root,container:HTMLDivElement;
beforeEach(()=>{(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;vi.useFakeTimers();vi.mocked(api).mockReset();container=document.createElement('div');document.body.append(container);root=createRoot(container);vi.mocked(api).mockImplementation(path=>Promise.resolve(path.includes('section=history')?{values:new URL(path,'http://localhost').searchParams.get('memberIds')!.split(',').map(memberId=>({memberId,startDate:'2025-01-01',endDate:'2026-10-31',syncStatus:'SUCCESS',dispatchCustomerValue:77}))}:data) as any);});
afterEach(async()=>{await act(async()=>root.unmount());container.remove();vi.useRealTimers();});
const render=async(active=true,startDate='2026-11-16')=>{await act(async()=>root.render(<MemberComparison brand="ZHENYAN" startDate={startDate} endDate="2026-11-22" active={active}/>));await act(async()=>vi.advanceTimersByTime(220));await act(async()=>{for(let i=0;i<8;i++)await Promise.resolve();});};
const click=async(label:string)=>act(async()=>[...container.querySelectorAll('button')].find(button=>button.textContent===label)!.click());
it('makes no comparison calls before activation, then renders ten members from one batch',async()=>{
 await render(false);expect(api).not.toHaveBeenCalled();await render();expect(api).toHaveBeenCalledTimes(1);expect(container.querySelectorAll('tbody tr')).toHaveLength(10);expect(container.textContent).toContain('首次派单');await click('后端数据');expect(api).toHaveBeenCalledTimes(1);expect(container.textContent).toContain('到院成交率');
});
it('reads only the visible page of history and reuses already displayed values when switching groups',async()=>{
 await render();await click('派单价值');const requests=vi.mocked(api).mock.calls.map(([path])=>path);expect(requests).toHaveLength(2);expect(new URL(requests[1],'http://localhost').searchParams.get('memberIds')!.split(',')).toHaveLength(10);expect(container.textContent).toContain('77');await click('下一页');expect(vi.mocked(api).mock.calls).toHaveLength(3);expect(new URL(vi.mocked(api).mock.calls[2][0],'http://localhost').searchParams.get('memberIds')!.split(',')).toHaveLength(3);await click('前端数据');await click('派单价值');expect(vi.mocked(api).mock.calls).toHaveLength(3);
});
it('filters departments locally without issuing individual CRM requests',async()=>{
 await render();const select=container.querySelector('select[aria-label="对比部门"]') as HTMLSelectElement;await act(async()=>{select.value='d2';select.dispatchEvent(new Event('change',{bubbles:true}));});expect(container.querySelectorAll('tbody tr')).toHaveLength(3);expect(api).toHaveBeenCalledTimes(1);expect(container.textContent).toContain('乙组');expect(container.textContent).not.toContain('成员0');
});
it('discards an older date response instead of showing it under new dates',async()=>{
 let complete!:(value:unknown)=>void;vi.mocked(api).mockImplementationOnce(()=>new Promise(resolve=>{complete=resolve;}) as any);await render();const oldSignal=vi.mocked(api).mock.calls[0][1]?.signal;await render(true,'2026-11-17');expect(oldSignal?.aborted).toBe(true);await act(async()=>complete({...data,rows:[{...data.rows[0],name:'旧日期不该出现'}]}));expect(container.textContent).not.toContain('旧日期不该出现');expect(container.textContent).toContain('成员0');
});
