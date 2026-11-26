// @vitest-environment jsdom
import React,{act,useEffect} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {TeamGoalsBoard} from './TeamGoalsBoard';
const tracker=vi.hoisted(()=>({mounts:0,unmounts:0}));
vi.mock('./MemberProgressPanel',()=>({MemberProgressPanel:()=>{useEffect(()=>{tracker.mounts++;return()=>{tracker.unmounts++;}},[]);return <div>成员进度已独立加载</div>;}}));
vi.mock('../../shared/components/CrmDataStatus',()=>({CrmDataStatus:()=>null}));
vi.mock('../../shared/components/FeedbackState',()=>({FeedbackState:({title}:any)=><div>{title}</div>}));
vi.mock('antd',()=>({Card:({children}:any)=><div>{children}</div>,Tag:({children}:any)=><span>{children}</span>}));
let element:HTMLDivElement,root:Root;
beforeEach(()=>{(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;tracker.mounts=0;tracker.unmounts=0;element=document.createElement('div');document.body.append(element);root=createRoot(element);});
afterEach(async()=>{await act(async()=>root.unmount());element.remove();});
const props={month:'2026-10',teamId:'team-a',teamName:'测试团队',goals:[],members:[],editable:false,onSaved:async()=>{}};
it('starts the member progress while the team summary is pending and never restarts it when summary arrives',async()=>{
 await act(async()=>root.render(<TeamGoalsBoard {...props} loading={true}/>));
 expect(element.textContent).toContain('正在读取团队目标');expect(element.textContent).toContain('成员进度已独立加载');expect(tracker.mounts).toBe(1);
 const summary={month:'2026-10',syncStatus:'SUCCESS',source:'CRM_GATEWAY',syncedAt:'2026-10-01',values:{valid_leads:10,dispatch_customers:8,gmv:30000}} as any;
 await act(async()=>root.render(<TeamGoalsBoard {...props} summary={summary} loading={false}/>));
 expect(element.textContent).toContain('测试团队');expect(element.textContent).toContain('成员进度已独立加载');expect(tracker.mounts).toBe(1);expect(tracker.unmounts).toBe(0);
});
