// @vitest-environment jsdom
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {expect,it,vi} from 'vitest';
import {api} from '../../api';
import {HomeYesterdayLeadCompletion} from './ManagerYesterdayLeadCompletion';
import type {User} from '../../types';

vi.mock('../../api',()=>({api:vi.fn()}));
vi.mock('./DispatchWarnings',()=>({DispatchWarningsEntry:()=>null}));
vi.mock('../../shared/components/NewcomerTag',()=>({NewcomerTag:()=>null}));
vi.mock('antd',()=>{
  const Box=({children,extra}:any)=><div>{children}{extra}</div>;
  return {Button:Box,Card:Box,Drawer:()=>null,Empty:Box,Progress:()=>null,Segmented:()=>null,
    Skeleton:()=>null,Space:Box,Tag:Box,Typography:{Text:Box}};
});

it('renders yesterday before the earlier dates finish and updates the streak afterward',async()=>{
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;
  vi.stubGlobal('matchMedia',()=>({matches:true,addEventListener:()=>{},removeEventListener:()=>{}}));
  const date='2026-12-03';
  const row={memberId:'a',name:'测试成员',status:'BELOW_TARGET',target:3,firstDispatchCustomers:0,
    consecutiveMissedDays:null,history:[{date,firstDispatchCustomers:0,target:3}]};
  const daily={date,section:'yesterday',rows:[row],summary:{unavailable:0,completed:0,belowTarget:1,consecutive2:0,consecutive3:0}};
  let finishHistory!:(result:unknown)=>void;
  vi.mocked(api).mockReset().mockResolvedValueOnce(daily).mockReturnValueOnce(new Promise(resolve=>{finishHistory=resolve;}));
  const container=document.createElement('div'),root=createRoot(container);
  const user={id:'head',role:'MANAGER',departmentAdmin:true} as User;
  try{
    await act(async()=>root.render(<HomeYesterdayLeadCompletion user={user}/>));
    expect(vi.mocked(api).mock.calls.map(([path])=>path)).toEqual([
      '/metrics/yesterday-lead-completion?scope=DEPARTMENT&section=yesterday',
      '/metrics/yesterday-lead-completion?scope=DEPARTMENT&section=history',
    ]);
    const summary=()=>container.querySelector('.manager-lead-summary')?.textContent;
    expect(summary()).toContain('昨日未完成1 人');
    expect(container.textContent).toContain('正在读取前几天的派单数据');
    await act(async()=>finishHistory({date,section:'history',historyRows:[{memberId:'a',history:[],consecutiveMissedDays:2}]}));
    expect(summary()).toContain('连续 2 天未完成1 人');
    expect(container.textContent).not.toContain('正在读取前几天的派单数据');
  }finally{
    await act(async()=>root.unmount());
    vi.unstubAllGlobals();
  }
});
