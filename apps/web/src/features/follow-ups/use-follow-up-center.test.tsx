// @vitest-environment jsdom
import React,{act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {api} from '../../api';
import {useFollowUpCenter} from './use-follow-up-center';
vi.mock('../../api',()=>({api:vi.fn()}));
const deferred=<T,>()=>{let resolve!:(value:T)=>void,reject!:(error:unknown)=>void;const promise=new Promise<T>((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
type Scope=Parameters<typeof useFollowUpCenter>[0];
const base:Scope={identity:'manager:MANAGER',teamId:'team-a'};
const records=(name:string)=>({metrics:{total:1},rows:[{id:'task-a',memberName:name,status:'YELLOW'}]});
const success={syncStatus:'SUCCESS',checkedAt:'2026-10-22T04:00:00Z'};
let latest:ReturnType<typeof useFollowUpCenter>,container:HTMLDivElement,root:Root;
function Harness(props:Scope){latest=useFollowUpCenter(props);return <div>{JSON.stringify({result:latest.result,loading:latest.loading,refreshing:latest.refreshing,assessment:latest.assessment,error:latest.error})}</div>;}
const flush=()=>act(async()=>{for(let n=0;n<16;n++)await Promise.resolve();});
const render=async(scope=base)=>{await act(async()=>root.render(<Harness {...scope}/>));await flush();};
beforeEach(()=>{(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;vi.mocked(api).mockReset();container=document.createElement('div');document.body.append(container);root=createRoot(container);});
afterEach(async()=>{await act(async()=>root.unmount());container.remove();});

it('renders saved work orders while the independent assessment remains pending',async()=>{
  const slow=deferred<any>();vi.mocked(api).mockImplementation(path=>path.includes('/refresh?')?slow.promise:Promise.resolve(records('可见成员')) as any);
  await render();expect(container.textContent).toContain('可见成员');expect(latest.loading).toBe(false);expect(latest.refreshing).toBe(true);
  slow.resolve(success);await flush();expect(latest.assessment?.syncStatus).toBe('SUCCESS');expect(latest.refreshing).toBe(false);
});
it('failed CRM assessment preserves orders and explicitly exposes the failure',async()=>{
  vi.mocked(api).mockImplementation(path=>path.includes('/refresh?')?Promise.reject(Error('synthetic unavailable')):Promise.resolve(records('已存工单')) as any);
  await render();expect(container.textContent).toContain('已存工单');expect(latest.assessment?.syncStatus).toBe('STALE');expect(latest.assessment?.warning).toContain('不会将未知');expect(latest.result?.rows[0].status).toBe('YELLOW');
});
it('member/status/dimension filters read records only and finishing assessment reloads current filters',async()=>{
  const slow=deferred<any>();vi.mocked(api).mockImplementation(path=>path.includes('/refresh?')?slow.promise:Promise.resolve(records('成员')) as any);
  await render();vi.mocked(api).mockClear();await render({...base,memberId:'member-b',status:'RED',dimension:'ACCOUNT_COUNT'});
  expect(api).toHaveBeenCalledTimes(1);expect(vi.mocked(api).mock.calls[0][0]).toContain('memberId=member-b');
  slow.resolve(success);await flush();expect(vi.mocked(api).mock.calls).toHaveLength(2);expect(vi.mocked(api).mock.calls[1][0]).toContain('memberId=member-b');expect(vi.mocked(api).mock.calls[1][0]).toContain('status=RED');
});
it('out-of-order record responses cannot replace a new member filter',async()=>{
  const old=deferred<any>(),assessment=deferred<any>();vi.mocked(api).mockImplementation(path=>path.includes('/refresh?')?assessment.promise:path.includes('memberId=member-b')?Promise.resolve(records('新成员')) as any:old.promise);
  await render();await render({...base,memberId:'member-b'});old.resolve(records('过期成员'));await flush();expect(container.textContent).toContain('新成员');expect(container.textContent).not.toContain('过期成员');
});
it('a previous team or identity refresh cannot update the current view',async()=>{
  const old=deferred<any>(),next=deferred<any>();vi.mocked(api).mockImplementation(path=>path.includes('/refresh?')?(path.includes('team-a')?old.promise:next.promise):Promise.resolve(records(path.includes('team-a')?'旧团队':'新团队')) as any);
  await render();await render({identity:'new:MANAGER',teamId:'team-b'});vi.mocked(api).mockClear();old.resolve(success);await flush();
  expect(api).not.toHaveBeenCalled();expect(container.textContent).toContain('新团队');expect(latest.refreshing).toBe(true);expect(latest.assessment).toBeUndefined();
  next.resolve(success);await flush();expect(api).toHaveBeenCalledTimes(1);expect(vi.mocked(api).mock.calls[0][0]).toContain('team-b');
});
it('double refresh shares only the pending attempt and a later retry is a new POST',async()=>{
  const slow=deferred<any>();vi.mocked(api).mockImplementation(path=>path.includes('/refresh?')?slow.promise:Promise.resolve(records('成员')) as any);
  await render();let first!:Promise<void>,second!:Promise<void>;await act(async()=>{first=latest.refresh();second=latest.refresh();});expect(first).toBe(second);
  expect(vi.mocked(api).mock.calls.filter(([path])=>path.includes('/refresh?'))).toHaveLength(1);slow.resolve(success);await flush();
  vi.mocked(api).mockClear();await act(async()=>latest.refresh());await flush();expect(vi.mocked(api).mock.calls.filter(([path])=>path.includes('/refresh?'))).toHaveLength(1);
});
it('unmounting prevents a completed assessment from starting a new records read',async()=>{
  const slow=deferred<any>();vi.mocked(api).mockImplementation(path=>path.includes('/refresh?')?slow.promise:Promise.resolve(records('成员')) as any);
  await render();await act(async()=>root.render(null));vi.mocked(api).mockClear();slow.resolve(success);await flush();expect(api).not.toHaveBeenCalled();
});
it('strict-mode effect replay does not duplicate the assessment or leave the view stuck',async()=>{
  const slow=deferred<any>();vi.mocked(api).mockImplementation(path=>path.includes('/refresh?')?slow.promise:Promise.resolve(records('严格模式成员')) as any);
  await act(async()=>root.render(<React.StrictMode><Harness {...base}/></React.StrictMode>));await flush();
  expect(vi.mocked(api).mock.calls.filter(([path])=>path.includes('/refresh?'))).toHaveLength(1);expect(container.textContent).toContain('严格模式成员');
  slow.resolve(success);await flush();expect(latest.refreshing).toBe(false);expect(latest.assessment?.syncStatus).toBe('SUCCESS');
});
