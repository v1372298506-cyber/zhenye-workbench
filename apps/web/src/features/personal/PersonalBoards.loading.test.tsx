// @vitest-environment jsdom
import React,{act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router-dom';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {PersonalBoards} from './PersonalBoards';
import {api} from '../../api';

vi.mock('../../api',()=>({api:vi.fn()}));
vi.mock('../sales/SalesBoard',()=>({SalesBoard:()=>null}));
vi.mock('../goals/MemberProgressPanel',()=>({MemberProgressPanel:()=>null}));
vi.mock('../../shared/components/CrmDataStatus',()=>({CrmDataStatus:()=>null}));
vi.mock('../../shared/components/NewcomerTag',()=>({NewcomerTag:()=>null}));
vi.mock('antd',()=>{
  const box=({children}:any)=><div>{children}</div>;
  return {Alert:({message}:any)=><div role="alert">{message}</div>,Button:({children,onClick,loading}:any)=><button disabled={loading} onClick={onClick}>{children}</button>,Card:({children,title,extra}:any)=><section>{title}{extra}{children}</section>,DatePicker:()=>null,Progress:()=>null,Segmented:()=>null,Space:box,Statistic:({title,value}:any)=><div data-stat={title}>{value}</div>,Tag:box,Typography:{Text:box,Paragraph:box}};
});
let root:Root,container:HTMLDivElement;
const flush=()=>act(async()=>{for(let n=0;n<8;n++)await Promise.resolve();});
beforeEach(()=>{(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;container=document.createElement('div');document.body.append(container);root=createRoot(container);vi.mocked(api).mockReset();});
afterEach(async()=>{await act(async()=>root.unmount());container.remove();});

describe('personal core precedes explicit benchmarks',()=>{
  it('does not request references on entry, and failed references never remove personal data',async()=>{
    let reject!:(error:unknown)=>void;
    const reference=new Promise((_,no)=>{reject=no;});
    vi.mocked(api).mockImplementation(path=>{
      if(path.includes('personal-benchmarks'))return reference as any;
      if(path.includes('daily-guidance'))return Promise.resolve(undefined) as any;
      return Promise.resolve({accountCount:5,privateMessages:10,totalCustomers:7,conversionRate:70,syncStatus:'SUCCESS'}) as any;
    });
    const user={id:'a',role:'OPERATOR',teamId:'team-a',joinedAt:'2026-09-01T00:00:00Z'} as any;
    await act(async()=>root.render(<MemoryRouter><PersonalBoards user={user} month="2026-10" setMonth={()=>{}} goals={[]} followUps={[]} updatedAt={undefined} todayValid={0} todayTarget={4} onReload={async()=>{}}/></MemoryRouter>));await flush();
    expect(container.querySelector('[data-stat="所选日获客"]')?.textContent).toBe('7');
    expect(vi.mocked(api).mock.calls.some(([path])=>path.includes('personal-benchmarks'))).toBe(false);
    await act(async()=>{[...container.querySelectorAll('button')].find(button=>button.textContent==='查看本组对标')!.click();});
    expect(container.querySelector('[data-stat="所选日获客"]')?.textContent).toBe('7');
    reject(Error('temporary'));await flush();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('本人数据不受影响');
    expect(container.querySelector('[data-stat="所选日获客"]')?.textContent).toBe('7');
  });
});
