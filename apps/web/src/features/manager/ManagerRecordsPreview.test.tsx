// @vitest-environment jsdom
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {describe,expect,it,vi} from 'vitest';
import {ManagerRecordsPreview} from './ManagerRecordsPreview';
vi.mock('antd',()=>({Button:({onClick,children}:any)=><button onClick={onClick}>{children}</button>,Space:({children}:any)=><div>{children}</div>,Tag:({children}:any)=><span>{children}</span>}));
vi.mock('../../shared/components/NewcomerTag',()=>({NewcomerTag:()=>null}));
it('allows report checks while unknown CRM stays grey and never claims completion',async()=>{
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;const container=document.createElement('div'),root=createRoot(container),open=vi.fn();
  const records={date:'2026-10-14',recordsOnly:true,teamId:'a',rows:[{memberId:'m',name:'组员甲',accountCount:5,privateMessages:null,reportUpdatedAt:null,reportStatus:null,onLeave:false,crmBound:false}]} as any;
  try{await act(async()=>root.render(<ManagerRecordsPreview records={records} error="temporary" onOpenReports={open}/>));
    expect(container.textContent).toContain('未提交 1 人');expect(container.textContent).toContain('待判断');expect(container.textContent).toContain('待绑定 CRM 员工 ID');
    expect(container.querySelector('.member-card-metrics')?.textContent).toContain('私信—');expect(container.textContent).not.toContain('已达标');
    await act(async()=>{[...container.querySelectorAll('button')].find(button=>button.textContent==='查看日报')!.click();});expect(open).toHaveBeenCalledWith(expect.objectContaining({memberId:'m'}));
  }finally{await act(async()=>root.unmount());}
});
