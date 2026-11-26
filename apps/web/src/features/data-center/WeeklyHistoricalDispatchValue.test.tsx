// @vitest-environment jsdom
import React,{act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {api} from '../../api';
import {WeeklyHistoricalDispatchValue} from './WeeklyHistoricalDispatchValue';
vi.mock('../../api',()=>({api:vi.fn()}));
vi.mock('@ant-design/icons',()=>({ReloadOutlined:()=>null}));
vi.mock('antd',()=>({Button:({onClick,disabled,...props}:any)=><button aria-label={props['aria-label']} onClick={onClick} disabled={disabled}>刷新</button>}));
const value={startDate:'2024-01-01',endDate:'2026-10-31',syncStatus:'SUCCESS',warning:null,dispatchCustomerValue:500,memberCount:2,sampleCount:2};
let root:Root,container:HTMLDivElement;
const flush=()=>act(async()=>{for(let i=0;i<12;i++)await Promise.resolve();});
beforeEach(()=>{(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;vi.mocked(api).mockReset();container=document.createElement('div');document.body.append(container);root=createRoot(container);});
afterEach(async()=>{await act(async()=>root.unmount());container.remove();vi.unstubAllGlobals();});
const render=async(userId?:string,active=true)=>{await act(async()=>root.render(<WeeklyHistoricalDispatchValue month="2026-11" brand="ZHENYAN" teamId="team-a" userId={userId} active={active}/>));await flush();};
it('waits for visibility and reads only the existing historical endpoint with the selected scope',async()=>{
  let show!:(entries:any[])=>void;vi.stubGlobal('IntersectionObserver',class{constructor(callback:any){show=callback;}observe(){}disconnect(){}});
  vi.mocked(api).mockResolvedValue(value);await render('person-a');expect(api).not.toHaveBeenCalled();
  await act(async()=>show([{isIntersecting:true}]));await flush();
  expect(vi.mocked(api).mock.calls[0][0]).toContain('/metrics/historical-dispatch-value?month=2026-11&brand=ZHENYAN&teamId=team-a&userId=person-a');
  expect(container.textContent).toContain('500元/人');expect(container.textContent).toContain('2026/10/31');
  await render('person-a',false);await render('person-a');expect(api).toHaveBeenCalledTimes(1);
});
it('does not show a late previous-person value under the new person',async()=>{
  let resolve!:(v:any)=>void;const old=new Promise(yes=>{resolve=yes;});
  vi.mocked(api).mockImplementation(path=>path.includes('userId=person-a')?old as any:Promise.resolve({...value,dispatchCustomerValue:700}) as any);
  await render('person-a');const signal=vi.mocked(api).mock.calls[0][1]?.signal;
  await render('person-b');expect(signal?.aborted).toBe(true);resolve(value);await flush();
  expect(container.textContent).toContain('700元/人');expect(container.textContent).not.toContain('500元/人');
});
it('keeps historical loading and retry independent from the current-period figures',async()=>{
  vi.mocked(api).mockRejectedValueOnce(Error('unavailable')).mockResolvedValue(value);
  await render();expect(container.textContent).toContain('—');expect(container.textContent).toContain('待确认');
  await act(async()=>container.querySelector('button')!.click());await flush();
  expect(container.textContent).toContain('500元/人');expect(api).toHaveBeenCalledTimes(2);
});
it('preserves the goal-board partial mean and distinguishes an empty history from a real zero',async()=>{
  vi.mocked(api).mockResolvedValue({...value,syncStatus:'STALE',warning:'部分成员待确认'});await render();
  expect(container.textContent).toContain('500元/人');expect(container.textContent).toContain('部分数据待确认');
  vi.mocked(api).mockResolvedValue({...value,dispatchCustomerValue:null,warning:'历史派单客户数为0'});await act(async()=>container.querySelector('button')!.click());await flush();
  expect(container.textContent).toContain('—');expect(container.textContent).toContain('暂无历史价值');
  vi.mocked(api).mockResolvedValue({...value,dispatchCustomerValue:0});await act(async()=>container.querySelector('button')!.click());await flush();
  expect(container.textContent).toContain('0元/人');
});
