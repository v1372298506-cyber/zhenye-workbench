// @vitest-environment jsdom
import React,{act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {MemoryRouter,useNavigate} from 'react-router-dom';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {useWorkspace} from './app/useWorkspace';
import {api} from './api';

vi.mock('./api',()=>({api:vi.fn(),apiUrl:(path:string)=>path,isAbsoluteUrl:()=>false,downloadEvidence:vi.fn(),uploadEvidence:vi.fn(),uploadToTicket:vi.fn()}));
const pending=<T,>()=>{let resolve!:(value:T)=>void;let reject!:(value:unknown)=>void;const promise=new Promise<T>((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
let root:Root,element:HTMLDivElement,latest:ReturnType<typeof useWorkspace>,navigate:ReturnType<typeof useNavigate>;
const flush=()=>act(async()=>{for(let n=0;n<10;n++)await Promise.resolve();});
function Probe(){latest=useWorkspace();navigate=useNavigate();return <div>{latest.tasks.length}:{latest.summary?.values?.total_customers??'pending'}</div>;}
const member={id:'member-a',role:'OPERATOR',teamId:'team-a',permissions:[],active:true};
const okSummary=(number:number)=>({syncStatus:'SUCCESS',values:{total_customers:number}});
const fallback=(path:string):unknown=>path==='/me'?member:path.includes('recent-deals')?{deals:[]}:path.includes('effectiveness')?{teams:[]}:path==='/tasks'?[{id:'task-a'}]:[];

beforeEach(()=>{(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;element=document.createElement('div');document.body.append(element);root=createRoot(element);vi.mocked(api).mockReset();});
afterEach(async()=>{await act(async()=>root.unmount());element.remove();});
describe('workspace first-screen loading',()=>{
  it('publishes local work before a delayed CRM result; does not preload optional analysis',async()=>{
    const slow=pending<unknown>();vi.mocked(api).mockImplementation((path)=>path.startsWith('/metrics/summary')?slow.promise:Promise.resolve(fallback(path)) as any);
    await act(async()=>root.render(<MemoryRouter><Probe/></MemoryRouter>));await flush();
    expect(latest.loading).toBe(false);expect(latest.tasks).toHaveLength(1);expect(latest.summary).toBeUndefined();
    expect(vi.mocked(api).mock.calls.some(([path])=>path.includes('effectiveness')||path.includes('recent-deals'))).toBe(false);
    slow.resolve(okSummary(7));await flush();expect(latest.summary?.values.total_customers).toBe(7);
  });
  it('opens the workspace and starts core reads while directory configuration is pending',async()=>{
    const directory=pending<unknown>();
    vi.mocked(api).mockImplementation(path=>path==='/members'?directory.promise:
      Promise.resolve(path.startsWith('/metrics/summary')?okSummary(17):fallback(path)) as any);
    await act(async()=>root.render(<React.StrictMode><MemoryRouter><Probe/></MemoryRouter></React.StrictMode>));await flush();
    expect(latest.loading).toBe(false);
    expect(latest.user?.id).toBe('member-a');
    expect(latest.summary?.values.total_customers).toBe(17);
    expect(latest.lastUpdated).toBeUndefined();
    expect(vi.mocked(api).mock.calls.filter(([path])=>path==='/tasks')).toHaveLength(1);
    expect(vi.mocked(api).mock.calls.filter(([path])=>path.startsWith('/metrics/summary'))).toHaveLength(1);
    directory.resolve([member]);await flush();
    expect(latest.members).toEqual([member]);
    expect(latest.lastUpdated).toBeUndefined();
  });
  it('a CRM rejection does not discard already loaded tasks or become an account error',async()=>{
    vi.mocked(api).mockImplementation(path=>path.startsWith('/metrics/summary')?Promise.reject(Error('temporary')):Promise.resolve(fallback(path)) as any);
    await act(async()=>root.render(<MemoryRouter><Probe/></MemoryRouter>));await flush();
    expect(latest.tasks).toHaveLength(1);expect(latest.error).toBe('');expect(latest.liveErrors['月度汇总']).toContain('其他模块不受影响');
  });
  it('publishes manager daily and scoped month rows without waiting for monthly totals',async()=>{
    const slow=pending<unknown>();
    vi.mocked(api).mockImplementation(path=>{
      if(path==='/me')return Promise.resolve({...member,role:'MANAGER'}) as any;
      if(path.startsWith('/metrics/summary'))return slow.promise as any;
      if(path.startsWith('/metrics/today'))return Promise.resolve({personal:okSummary(3)}) as any;
      if(path.startsWith('/metrics/member-progress'))return Promise.resolve({rows:[{memberId:'member-a',syncStatus:'SUCCESS',values:{valid_leads:9,dispatch_customers:5,gmv:100}},{memberId:'unavailable',syncStatus:'STALE',values:{}}]}) as any;
      return Promise.resolve(fallback(path)) as any;
    });
    await act(async()=>root.render(<MemoryRouter><Probe/></MemoryRouter>));await flush();
    expect(latest.summary).toBeUndefined();expect(latest.today?.personal.values.total_customers).toBe(3);
    expect(latest.monthlyMembers).toEqual({'member-a':{validLeads:9,dispatchCustomers:5,gmv:100}});
    slow.resolve(okSummary(20));await flush();
  });
  it('does not queue yesterday reports behind two slow CRM reads',async()=>{
    const slow=pending<unknown>();
    vi.mocked(api).mockImplementation(path=>{
      if(path==='/me')return Promise.resolve({...member,role:'MANAGER'}) as any;
      if(path.startsWith('/metrics/'))return slow.promise as any;
      if(path.startsWith('/daily-reports'))return Promise.resolve([{id:'report-a'}]) as any;
      return Promise.resolve(fallback(path)) as any;
    });
    await act(async()=>root.render(<MemoryRouter><Probe/></MemoryRouter>));await flush();
    expect(latest.dailyReports).toEqual([{id:'report-a'}]);expect(latest.summary).toBeUndefined();
    slow.reject(Error('temporary'));await flush();
  });
  it('discards an old month response and stops hidden CRM loading on the learning route',async()=>{
    const old=pending<unknown>();let original='';
    vi.mocked(api).mockImplementation(path=>{if(path.startsWith('/metrics/summary')){if(!original){original=path;return old.promise as any;}return Promise.resolve(okSummary(9)) as any;}return Promise.resolve(fallback(path)) as any;});
    await act(async()=>root.render(<MemoryRouter><Probe/></MemoryRouter>));await flush();
    await act(async()=>latest.setSelectedMonth('2026-09'));await flush();expect(latest.summary?.values.total_customers).toBe(9);
    old.resolve(okSummary(1));await flush();expect(latest.summary?.values.total_customers).toBe(9);
    const calls=vi.mocked(api).mock.calls.filter(([path])=>path.startsWith('/metrics/')).length;
    await act(async()=>navigate('/learning'));await flush();
    expect(vi.mocked(api).mock.calls.filter(([path])=>path.startsWith('/metrics/')).length).toBe(calls);
  });
  it('loads optional references only on demand, independently of one delayed analysis',async()=>{
    const slow=pending<unknown>();vi.mocked(api).mockImplementation(path=>path.includes('effectiveness')?slow.promise:path.includes('summary')?Promise.resolve(okSummary(1)):Promise.resolve(fallback(path)) as any);
    await act(async()=>root.render(<MemoryRouter><Probe/></MemoryRouter>));await flush();
    let reference!:Promise<void>;await act(async()=>{reference=latest.loadReferences();});await flush();
    expect(vi.mocked(api).mock.calls.some(([path])=>path.includes('recent-deals'))).toBe(true);
    expect(latest.summary?.values.total_customers).toBe(1);expect(latest.referenceLoading).toBe(true);
    slow.resolve({teams:[]});await act(async()=>{await reference;});expect(latest.referenceLoading).toBe(false);
  });
  it('withdraws pending live and optional queries on scope change',async()=>{
    const slow=pending<unknown>();let initial=true;
    vi.mocked(api).mockImplementation(path=>initial&&(path.startsWith('/metrics/summary')||path.includes('effectiveness'))?slow.promise:Promise.resolve(path.startsWith('/metrics/summary')?okSummary(9):fallback(path)) as any);
    await act(async()=>root.render(<MemoryRouter><Probe/></MemoryRouter>));await flush();
    await act(async()=>{void latest.loadReferences();});await flush();
    const signals=vi.mocked(api).mock.calls.filter(([path])=>path.startsWith('/metrics/summary')||path.includes('effectiveness')).map(([,init])=>init?.signal);
    expect(signals).toHaveLength(2);expect(signals.every(signal=>signal&&!signal.aborted)).toBe(true);
    initial=false;await act(async()=>latest.setSelectedMonth('2026-09'));await flush();
    expect(signals.every(signal=>signal?.aborted)).toBe(true);slow.resolve(okSummary(1));await flush();expect(latest.summary?.values.total_customers).toBe(9);
  });
  it('clears obsolete analysis after a refresh failure while preserving own records',async()=>{
    let failing=false;vi.mocked(api).mockImplementation(path=>failing&&path.includes('effectiveness')?Promise.reject(Error('unavailable')):Promise.resolve(path.startsWith('/metrics/summary')?okSummary(7):fallback(path)) as any);
    await act(async()=>root.render(<MemoryRouter><Probe/></MemoryRouter>));await flush();
    await act(async()=>{await latest.loadReferences();});expect(latest.effectiveness).toEqual({teams:[]});
    failing=true;await act(async()=>{await latest.loadReferences();});
    expect(latest.effectiveness).toBeUndefined();expect(latest.liveErrors['经营分析']).toContain('请重试');expect(latest.tasks).toHaveLength(1);expect(latest.summary?.values.total_customers).toBe(7);
  });
});
