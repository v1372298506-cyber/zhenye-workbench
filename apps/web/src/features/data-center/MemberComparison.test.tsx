// @vitest-environment jsdom
import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import {MemberComparison} from './MemberComparison';
import {api} from '../../api';
vi.mock('../../api',()=>({api:vi.fn()}));
vi.mock('antd',()=>({Alert:({message,action}:any)=><div>{message}{action}</div>,Button:({children,onClick,disabled,loading}:any)=><button onClick={onClick} disabled={disabled||loading}>{children}</button>}));
const data={teams:[{id:'t1',name:'甲组',departmentId:'d1',departmentName:'一部'},{id:'t2',name:'乙组',departmentId:'d2',departmentName:'二部'}],updatedAt:'2026-11-25T10:00:00Z',rows:Array.from({length:13},(_,i)=>({id:'m'+i,name:'成员'+i,username:'member'+i,role:'OPERATOR',teamId:i<10?'t1':'t2',syncStatus:'SUCCESS',firstDispatchCustomers:20-i,totalCustomers:30-i,gmv:1000+i,periodDispatchValue:100+i}))};
let root:Root,container:HTMLDivElement;
beforeEach(()=>{(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;vi.useFakeTimers();vi.mocked(api).mockReset();container=document.createElement('div');document.body.append(container);root=createRoot(container);vi.mocked(api).mockImplementation(path=>Promise.resolve(path.includes('section=history')?{values:new URL(path,'http://localhost').searchParams.get('memberIds')!.split(',').map(memberId=>({memberId,startDate:'2025-01-01',endDate:'2026-10-31',syncStatus:'SUCCESS',dispatchCustomerValue:77}))}:data) as any);});
afterEach(async()=>{await act(async()=>root.unmount());container.remove();vi.useRealTimers();});
const render=async(active=true,startDate='2026-11-16')=>{await act(async()=>root.render(<MemberComparison brand="ZHENYAN" startDate={startDate} endDate="2026-11-22" active={active}/>));await act(async()=>vi.advanceTimersByTime(220));await act(async()=>{for(let i=0;i<8;i++)await Promise.resolve();});};
const click=async(label:string)=>act(async()=>[...container.querySelectorAll('button')].find(button=>button.textContent===label)!.click());
const loadHistory = () => act(async () => vi.advanceTimersByTime(220));
const historyIds = (path:string) => new URL(path,'http://localhost').searchParams.get('memberIds')!.split(',');

it('shows all fifteen indicators together and does not wait for history to show the other values',async()=>{
 await render(false);
 expect(api).not.toHaveBeenCalled();
 await render();
 expect(api).toHaveBeenCalledTimes(1);
 expect(container.querySelectorAll('tbody tr')).toHaveLength(10);
 const firstRow=container.querySelector('tbody tr')!;
 expect(firstRow.querySelectorAll('td')).toHaveLength(15);
 for(const label of ['首次派单','到院成交率','当月派单客户价值','历史派单客户价值']) {
   expect(firstRow.textContent).toContain(label);
 }
 expect(firstRow.textContent).toContain('1,000');
 expect(firstRow.textContent).toContain('读取中');
 await loadHistory();
 expect(api).toHaveBeenCalledTimes(2);
 expect(firstRow.textContent).toContain('77');
});

it('loads a single history batch per member page and reuses previously displayed values',async()=>{
 await render();
 await loadHistory();
 expect(historyIds(vi.mocked(api).mock.calls[1][0])).toHaveLength(10);
 await click('下一页');
 await loadHistory();
 expect(api).toHaveBeenCalledTimes(3);
 expect(historyIds(vi.mocked(api).mock.calls[2][0])).toHaveLength(3);
 await click('上一页');
 await loadHistory();
 expect(api).toHaveBeenCalledTimes(3);
 expect(container.querySelector('tbody tr')?.textContent).toContain('77');
});

it('filters departments locally and only requests history for the current members',async()=>{
 await render();
 const select=container.querySelector('select[aria-label="对比部门"]') as HTMLSelectElement;
 await act(async()=>{select.value='d2';select.dispatchEvent(new Event('change',{bubbles:true}));});
 expect(container.querySelectorAll('tbody tr')).toHaveLength(3);
 expect(container.textContent).toContain('乙组');
 expect(container.textContent).not.toContain('成员0');
 await loadHistory();
 expect(api).toHaveBeenCalledTimes(2);
 expect(historyIds(vi.mocked(api).mock.calls[1][0])).toEqual(['m10','m11','m12']);
});

it('discards an older date response instead of showing it under new dates',async()=>{
 let complete!:(value:unknown)=>void;vi.mocked(api).mockImplementationOnce(()=>new Promise(resolve=>{complete=resolve;}) as any);await render();const oldSignal=vi.mocked(api).mock.calls[0][1]?.signal;await render(true,'2026-11-17');expect(oldSignal?.aborted).toBe(true);await act(async()=>complete({...data,rows:[{...data.rows[0],name:'旧日期不该出现'}]}));expect(container.textContent).not.toContain('旧日期不该出现');expect(container.textContent).toContain('成员0');
});
