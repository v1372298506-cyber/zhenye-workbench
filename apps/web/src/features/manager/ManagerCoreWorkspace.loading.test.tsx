// @vitest-environment jsdom
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {expect,it,vi} from 'vitest';
import {ManagerCoreWorkspace} from './ManagerCoreWorkspace';
import {api} from '../../api';
vi.mock('../../api',()=>({api:vi.fn()}));
vi.mock('../../shared/components/NewcomerTag',()=>({NewcomerTag:()=>null}));
vi.mock('antd',()=>{
  const box=({children,title}:any)=><div title={title}>{children}</div>;
  return {Button:({children,onClick,loading}:any)=><button onClick={onClick} disabled={loading}>{children}</button>,DatePicker:()=>null,Drawer:()=>null,Empty:box,Progress:()=>null,Skeleton:()=>null,Space:box,Tag:box,Typography:{Text:box}};
});
it('does not preload overall reference; failed reference never removes core data or fabricates zero',async()=>{
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;
  const container=document.createElement('div'),root=createRoot(container);
  const row={memberId:'a',name:'测试组员',accountCount:5,privateMessages:10,totalCustomers:0,validLeads:0,dailyLeadTarget:4,conversionRate:0,light:'GRAY',dataStatus:'INSUFFICIENT_SAMPLE',crmBound:true,crmReadable:false,followUps:[],alerts:[],syncStatus:'STALE'};
  const dashboard={teamId:'team-a',date:'2026-10-14',rows:[row],teamAverageConversion:0,brandBenchmarks:{conversionRate:null}} as any;
  vi.mocked(api).mockReset().mockRejectedValue(Error('temporary'));
  try{
    await act(async()=>root.render(<ManagerCoreWorkspace view="MEMBERS" onView={()=>{}} date="2026-10-14" onDateChange={()=>{}} dashboard={dashboard} onFollowUp={()=>{}} onAlert={()=>{}} onOpenReports={()=>{}}/>));
    expect(api).not.toHaveBeenCalled();expect(container.textContent).toContain('整体参考 —%');
    expect(container.querySelector('.manager-core-summary')?.textContent).toContain('CRM 获客—');
    expect(container.querySelector('.member-card-result')?.textContent).not.toContain('核心数据达到当前标准');
    await act(async()=>{[...container.querySelectorAll('button')].find(button=>button.textContent==='查看整体参考')!.click();});
    expect(api).toHaveBeenCalledTimes(1);expect(container.querySelector('.member-card-metrics')?.textContent).toContain('账号5');
    expect(container.textContent).toContain('整体参考 —%');
  }finally{await act(async()=>root.unmount());}
});

it('shows selected-day first dispatch instead of actual dispatch and leaves missing first dispatch unknown',async()=>{
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;
  const container=document.createElement('div'),root=createRoot(container);
  const row={memberId:'a',name:'测试组员',accountCount:5,privateMessages:10,totalCustomers:4,validLeads:4,dispatchCustomers:9,firstDispatchCustomers:3,dailyLeadTarget:4,conversionRate:40,light:'GRAY',dataStatus:'MISSING_REPORT',crmBound:true,crmReadable:true,followUps:[],alerts:[],syncStatus:'SUCCESS'};
  const render=async(first:number|null)=>act(async()=>root.render(<ManagerCoreWorkspace view="MEMBERS" onView={()=>{}} date="2026-11-18" onDateChange={()=>{}}
    dashboard={{teamId:'team-a',rows:[{...row,firstDispatchCustomers:first}]} as any}
    onFollowUp={()=>{}} onAlert={()=>{}} onOpenReports={()=>{}}/>));
  try{
    await render(3);
    const metric=()=>container.querySelector('.member-card-metrics .dispatch-emphasis');
    expect(metric()?.textContent).toContain('派单客户3');
    expect(metric()?.textContent).not.toContain('9');
    expect(container.querySelector('.mobile-manager-feed-yesterday .dispatch-emphasis')?.textContent).toContain('所选日派单3');
    await render(null);
    expect(metric()?.textContent).toContain('派单客户—');
    expect(metric()?.textContent).toContain('首次派单待确认');
    await render(0);
    expect(metric()?.textContent).toContain('派单客户0');
  }finally{await act(async()=>root.unmount());}
});
