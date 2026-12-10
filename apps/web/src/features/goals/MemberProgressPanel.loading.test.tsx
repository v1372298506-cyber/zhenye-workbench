// @vitest-environment jsdom
import React,{act} from 'react';
import dayjs from 'dayjs';
import {createRoot,type Root} from 'react-dom/client';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {api} from '../../api';
import {MemberProgressPanel} from './MemberProgressPanel';

vi.mock('../../api',()=>({api:vi.fn()}));
const state=vi.hoisted(()=>({rangeChange:undefined as any}));
vi.mock('antd',()=>{
  const Box=({children}:any)=><div>{children}</div>;
  return {Alert:({message,action}:any)=><div>{message}{action}</div>,Button:({children,onClick}:any)=><button onClick={onClick}>{children}</button>,Card:Box,DatePicker:Object.assign(()=>null,{RangePicker:({onChange}:any)=>{state.rangeChange=onChange;return null;}}),Form:Object.assign(Box,{useForm:()=>[{}],Item:Box}),Input:Box,InputNumber:Box,Modal:Box,Select:Box,Space:Box,Tag:Box,message:{useMessage:()=>[{success:vi.fn(),error:vi.fn()},null]}};
});
vi.mock('../../shared/components/CrmDataStatus',()=>({CrmDataStatus:()=>null}));
vi.mock('../../shared/components/BoundedTable',()=>({BoundedTable:({dataSource,columns}:any)=><div>{dataSource.map((row:any)=><div key={row.id}>{columns.find((column:any)=>column.title==='历史派单客户价值 · 元').render(null,row)}</div>)}</div>}));
const deferred=<T,>()=>{let resolve!:(value:T)=>void;return {promise:new Promise<T>(yes=>{resolve=yes;}),resolve:(value:T)=>resolve(value)};};
const flush=()=>act(async()=>{for(let n=0;n<12;n++)await Promise.resolve();});
const members=[{id:'member-a',teamId:'team-a',name:'测试成员',username:'member-a',role:'OPERATOR',active:true,joinedAt:'2024-01-01T00:00:00Z'}] as any;
const base={month:'2026-10',startDate:'2024-01-01',endDate:'2026-09-30',syncStatus:'SUCCESS',warning:null,dispatchCustomerValue:550};
let container:HTMLDivElement,root:Root;
beforeEach(()=>{(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;vi.mocked(api).mockReset();container=document.createElement('div');document.body.append(container);root=createRoot(container);});
afterEach(async()=>{await act(async()=>root.unmount());container.remove();});
const render=async(teamId='team-a',personal=false)=>{await act(async()=>root.render(<MemberProgressPanel month="2026-10" teamId={teamId} members={members} goals={[]} onSaved={async()=>{}} editable={false} personal={personal}/>));await flush();};

it('reads team member history and its mean once, independently of slow core progress',async()=>{
  const core=deferred<any>();vi.mocked(api).mockImplementation(path=>path.startsWith('/metrics/member-progress?')?core.promise:Promise.resolve({values:[{...base,memberId:'member-a',dispatchCustomerValue:100}],teamAverage:base}) as any);
  await render();expect(api).toHaveBeenCalledTimes(2);expect(vi.mocked(api).mock.calls.map(([path])=>path)).not.toEqual(expect.arrayContaining([expect.stringContaining('/historical-dispatch-value?')]));
  expect(vi.mocked(api).mock.calls[1][0]).toContain('includeTeamAverage=true');expect(container.textContent).toContain('¥ 550');expect(container.textContent).toContain('¥ 100');
  core.resolve({teamId:'team-a',startDate:'2026-10-01',endDate:'2026-10-31',rows:[]});await flush();
});
it('changing dates within the same month cancels old core reads and retains closed-month history',async()=>{
  const old=deferred<any>();let coreSignal!:AbortSignal;
  vi.mocked(api).mockImplementation((path,options)=>{if(path.startsWith('/metrics/member-progress?')){coreSignal=options!.signal as AbortSignal;return old.promise as any;}return Promise.resolve({values:[],teamAverage:base}) as any;});
  await render();const previousSignal=coreSignal;vi.mocked(api).mockClear();
  await act(async()=>state.rangeChange([dayjs('2026-10-01'),dayjs('2026-10-20')]));await flush();
  expect(previousSignal.aborted).toBe(true);expect(api).toHaveBeenCalledTimes(1);expect(vi.mocked(api).mock.calls[0][0]).toContain('endDate=2026-10-20');expect(container.textContent).toContain('¥ 550');
  old.resolve({teamId:'team-a',startDate:'2026-10-01',endDate:'2026-10-31',rows:[]});await flush();
});
it('team changes abort the old history consumer and discard late values',async()=>{
  const old=deferred<any>();let signal!:AbortSignal;
  vi.mocked(api).mockImplementation((path,options)=>{if(path.includes('/historical-dispatch-values?')&&path.includes('teamId=team-a')){signal=options!.signal as AbortSignal;return old.promise as any;}return Promise.resolve(path.includes('/member-progress?')?{teamId:'team-b',rows:[]}:{values:[],teamAverage:{...base,dispatchCustomerValue:330}}) as any;});
  await render();await render('team-b');expect(signal.aborted).toBe(true);expect(container.textContent).toContain('¥ 330');
  old.resolve({values:[],teamAverage:{...base,dispatchCustomerValue:999}});await flush();expect(container.textContent).not.toContain('¥ 999');
});
it('personal history keeps its separate endpoint and does not load team or brand references automatically',async()=>{
  vi.mocked(api).mockImplementation(path=>Promise.resolve(path.includes('/member-progress?')?{teamId:'team-a',rows:[]} : base) as any);
  await render('team-a',true);
  expect(vi.mocked(api).mock.calls.map(([path])=>path).filter(path=>path.includes('historical'))).toEqual(['/metrics/historical-dispatch-value?month=2026-10&teamId=team-a']);
});

it('shows core progress before slow dispatch rates and uses the later matching denominator',async()=>{
  const slow=deferred<any>();
  const row={memberId:'member-a',bound:true,syncStatus:'SUCCESS',syncedAt:'2026-10-01T00:00:00Z',values:{total_customers:100,valid_leads:80,dispatch_customers:108,gmv:30000,deal_orders:5,dispatch_deal_customers:3}};
  const result={teamId:'team-a',startDate:'2026-10-01',endDate:'2026-10-31',rows:[row]};
  vi.mocked(api).mockImplementation(path=>path.includes('includeRate=false')?Promise.resolve(result) as any:path.startsWith('/metrics/member-progress?')?slow.promise:Promise.resolve({values:[],teamAverage:base}) as any);
  await render();expect(container.textContent).not.toContain('108');expect(container.textContent).toContain('读取中');
  expect(vi.mocked(api).mock.calls.map(([path])=>path)).toContainEqual(expect.stringContaining('&section=rate'));
  slow.resolve({...result,rows:[{...row,values:{...row.values,total_customers:100,rate_total_customers:102,first_dispatch_customers:68}}]});await flush();
  expect(container.textContent).toContain('66.67 %');expect(container.textContent).toContain('68');expect(container.textContent).not.toContain('108');
});
it('keeps core progress when the separately loaded dispatch rate fails',async()=>{
  const row={memberId:'member-a',bound:true,syncStatus:'SUCCESS',syncedAt:'2026-10-01T00:00:00Z',values:{total_customers:102,valid_leads:96,dispatch_customers:108,gmv:30000,deal_orders:5,dispatch_deal_customers:3}};
  const result={teamId:'team-a',startDate:'2026-10-01',endDate:'2026-10-31',rows:[row]};
  vi.mocked(api).mockImplementation(path=>path.includes('includeRate=false')?Promise.resolve(result) as any:path.startsWith('/metrics/member-progress?')?Promise.reject(new Error('timeout')):Promise.resolve({values:[],teamAverage:base}) as any);
  await render();expect(container.textContent).not.toContain('108');expect(container.textContent).toContain('派单率暂时无法读取');
  expect(container.textContent).toContain('30,000');
  vi.mocked(api).mockClear().mockResolvedValueOnce({...result,rows:[{...row,values:{first_dispatch_customers:0,rate_total_customers:102}}]});
  await act(async()=>[...container.querySelectorAll('button')].find(button=>button.textContent==='重试派单指标')!.click());
  await flush();
  expect(vi.mocked(api).mock.calls.map(([path])=>path)).toEqual([expect.stringContaining('&section=rate')]);
  expect(container.textContent).toContain('0 %');expect(container.textContent).toContain('30,000');
});

it('labels the confirmed cutoff and uses it for the separately loaded dispatch metrics',async()=>{
  const scope={teamId:'team-a',startDate:'2026-10-01',endDate:'2026-10-31'};
  const row={memberId:'member-a',bound:true,syncStatus:'SUCCESS',syncedAt:'2026-10-27T02:00:00Z'};
  vi.mocked(api).mockImplementation(async path=>{
    if(path.includes('includeRate=false'))return {...scope,confirmedThrough:'2026-10-26',rows:[
      {...row,values:{total_customers:20,valid_leads:16,dispatch_customers:12,gmv:4000}},
    ]} as any;
    if(path.includes('section=rate'))return {...scope,endDate:'2026-10-26',rows:[
      {...row,values:{first_dispatch_customers:10,rate_total_customers:20}},
    ]} as any;
    return base as any;
  });
  await render('team-a',true);
  expect(container.textContent).toContain('CRM 数据截至 10月26日（北京时间）');
  expect(container.textContent).toContain('4,000');
  expect(container.textContent).toContain('50 %');
  expect(vi.mocked(api).mock.calls.map(([path])=>path)).toContainEqual(expect.stringContaining('endDate=2026-10-26&section=rate'));
});
