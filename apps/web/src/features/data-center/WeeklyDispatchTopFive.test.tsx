// @vitest-environment jsdom
import React,{act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {api} from '../../api';
import {WeeklyDispatchTopFive} from './WeeklyDispatchTopFive';
vi.mock('../../api',()=>({api:vi.fn()}));
vi.mock('antd',()=>({Button:({children,onClick,disabled}:any)=><button onClick={onClick} disabled={disabled}>{children}</button>}));
let root:Root,container:HTMLDivElement;
const flush=()=>act(async()=>{for(let i=0;i<12;i++)await Promise.resolve();});
const result={syncStatus:'SUCCESS',projects:[{id:'1',name:'玻尿酸',dispatchCustomers:18,share:22.5}]};
beforeEach(()=>{(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;vi.mocked(api).mockReset();container=document.createElement('div');document.body.append(container);root=createRoot(container);});
afterEach(async()=>{await act(async()=>root.unmount());container.remove();});
const render=async(query='teamId=t&userId=a&startDate=2026-11-01&endDate=2026-11-24',active=true)=>{await act(async()=>root.render(<WeeklyDispatchTopFive query={query} active={active}/>));await flush();};
it('defers ranking until the report is ready and reuses the visible result when switching tabs',async()=>{
  vi.mocked(api).mockResolvedValue(result);await render(undefined,false);expect(api).not.toHaveBeenCalled();
  await render();expect(container.textContent).toContain('玻尿酸');expect(container.textContent).toContain('18');expect(container.textContent).toContain('22.5%');
  expect(api).toHaveBeenCalledTimes(1);expect(vi.mocked(api).mock.calls[0][0]).toContain('section=dispatch-top&teamId=t&userId=a');
  await render(undefined,false);await render();expect(api).toHaveBeenCalledTimes(1);
});
it('cancels the old person request and never shows their late result under a different scope',async()=>{
  let resolve!:(v:any)=>void;const old=new Promise(yes=>{resolve=yes;});vi.mocked(api).mockImplementation(path=>path.includes('userId=a')?old as any:Promise.resolve({...result,projects:[{id:'2',name:'团队项目',dispatchCustomers:20}]}) as any);
  await render();const signal=vi.mocked(api).mock.calls[0][1]?.signal;
  await render('teamId=t');expect(signal?.aborted).toBe(true);resolve(result);await flush();
  expect(container.textContent).toContain('团队项目');expect(container.textContent).not.toContain('玻尿酸');
});
it('keeps unknown data distinct from a confirmed empty ranking and retries independently',async()=>{
  vi.mocked(api).mockRejectedValueOnce(Error('unavailable')).mockResolvedValue({syncStatus:'SUCCESS',projects:[]});
  await render();expect(container.textContent).toContain('暂时无法读取');expect(container.textContent).not.toContain('暂无派单项目');
  await act(async()=>container.querySelector('button')!.click());await flush();expect(container.textContent).toContain('暂无派单项目');expect(api).toHaveBeenCalledTimes(2);
});
