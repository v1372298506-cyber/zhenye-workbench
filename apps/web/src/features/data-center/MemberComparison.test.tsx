// @vitest-environment jsdom
import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import {MemberComparison} from './MemberComparison';
import {api} from '../../api';
vi.mock('../../api',()=>({api:vi.fn()}));
vi.mock('antd',()=>({Alert:({message,action}:any)=><div>{message}{action}</div>,Select:({value,options,onChange}:any)=><select multiple aria-label="选择对比团队" value={value} onChange={event=>onChange(Array.from(event.currentTarget.selectedOptions,option=>option.value))}>{options.map((item:any)=><option key={item.value} value={item.value}>{item.label}</option>)}</select>,Button:({children,onClick,disabled,loading}:any)=><button onClick={onClick} disabled={disabled||loading}>{children}</button>}));
const data={teams:[{id:'t1',name:'甲组',departmentId:'d1',departmentName:'一部'},{id:'t2',name:'乙组',departmentId:'d2',departmentName:'二部'}],updatedAt:'2026-11-25T10:00:00Z',rows:Array.from({length:13},(_,i)=>({id:'m'+i,name:'成员'+i,username:'member'+i,role:'OPERATOR',teamId:i<10?'t1':'t2',syncStatus:'SUCCESS',firstDispatchCustomers:20-i,actualDispatchCustomers:24,totalCustomers:30-i,gmv:1000+i}))};
let root:Root,container:HTMLDivElement;
const detailQuery = (path:string) => new URL(path,'http://localhost').searchParams;
const memberIds = (path:string) => detailQuery(path).get('memberIds')!.split(',');
const fixture = (path:string) => {
 const section=detailQuery(path).get('section');
 if(section==='history')return {values:memberIds(path).map(memberId=>({memberId,startDate:'2025-01-01',endDate:'2026-10-31',syncStatus:'SUCCESS',dispatchCustomerValue:memberId==='m11'?null:77+Number(memberId.slice(1))}))};
 if(section==='deal-breakdown')return {values:memberIds(path).map(memberId=>{
  const i=Number(memberId.slice(1));
  return {memberId,sameMonthFiledGmv:400+i,otherMonthFiledGmv:600};
 })};
 if(section==='projects')return {values:memberIds(path).map(memberId=>({memberId,status:'SUCCESS',projects:[{id:'1',name:'眼综合',dispatchCustomers:4,share:40}]}))};
 if(section==='cities')return {values:memberIds(path).map(memberId=>({memberId,status:'LOADED',cityReport:{
  syncStatus:'SUCCESS',totalDispatchCustomers:15,coverageCount:20,
  cities:['北京市','成都市','上海市','广州市','深圳市','武汉市','城市待确认'].map((cityName,index)=>{
   const dispatchCustomers=[4,3,3,3,3,2,2][index];
   return {cityCode:['110000','510100','310000','440100','440300','420100',null][index],cityName,
    unresolved:index===6,dispatchCustomers,share:dispatchCustomers/20*100};
  }),
 }}))};
 return data;
};
beforeEach(()=>{
 (globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;
 vi.useFakeTimers();
 vi.mocked(api).mockReset();
 container=document.createElement('div');
 document.body.append(container);
 root=createRoot(container);
 vi.mocked(api).mockImplementation(path=>Promise.resolve(fixture(path)) as any);
});
afterEach(async()=>{await act(async()=>root.unmount());container.remove();vi.useRealTimers();});
const render=async(active=true,startDate='2026-11-16',canCompareTeams=false)=>{await act(async()=>root.render(<MemberComparison brand="ZHENYAN" startDate={startDate} endDate="2026-11-22" active={active} canCompareTeams={canCompareTeams}/>));await act(async()=>vi.advanceTimersByTime(220));await act(async()=>{for(let i=0;i<8;i++)await Promise.resolve();});};
const click=async(label:string)=>act(async()=>[...container.querySelectorAll('button')].find(button=>button.textContent===label)!.click());
const loadDetails = () => act(async () => vi.advanceTimersByTime(220));
const detailCalls = (section:string) => vi.mocked(api).mock.calls.map(([path])=>path).filter(path=>detailQuery(path).get('section')===section);

it('shows metrics immediately and includes each member’s project name, count and share in the same row',async()=>{
 await render(false);
 expect(api).not.toHaveBeenCalled();
 await render();
 expect(api).toHaveBeenCalledTimes(1);
 expect(container.querySelectorAll('tbody tr')).toHaveLength(10);
 const firstRow=container.querySelector('tbody tr')!;
 expect(firstRow.querySelectorAll('td')).toHaveLength(18);
 for(const label of ['首次派单','到院成交率','当月派单客户价值','历史派单客户价值','当月建档成交金额','非当月建档成交金额','派单项目 TOP5']) {
   expect(firstRow.textContent).toContain(label);
 }
 expect(firstRow.textContent).toContain('1,000');
 expect(firstRow.textContent).toContain('读取中');
 await loadDetails();
 expect(api).toHaveBeenCalledTimes(5);
 expect(firstRow.textContent).toContain('77');
 expect(firstRow.querySelector('.comparison-project-list')?.textContent).toContain('眼综合4 人40%');
 expect(firstRow.querySelector('.comparison-dispatch-pair')?.children).toHaveLength(2);
 expect(firstRow.querySelector('.comparison-dispatch-pair > div + div')?.textContent).toContain('北京市4 人20.00%');
 expect(firstRow.querySelectorAll('.comparison-city-list li')).toHaveLength(5);
 expect(firstRow.textContent).toContain('深圳市');
 expect(firstRow.textContent).not.toContain('武汉市');
 expect(firstRow.textContent).toContain('查看全部');
});

it.each(['history','projects','cities'])('loads only the current member page for %s and reuses values when going back',async(section)=>{
 await render();
 await loadDetails();
 expect(memberIds(detailCalls(section)[0])).toHaveLength(10);
 await click('下一页');
 await loadDetails();
 expect(detailCalls(section)).toHaveLength(2);
 expect(memberIds(detailCalls(section)[1])).toHaveLength(3);
 await click('上一页');
 await loadDetails();
 expect(detailCalls(section)).toHaveLength(2);
});

it('loads city and project rankings first without sending four detail calls into the gateway at once',async()=>{
 const responses=new Map<string,()=>void>();
 vi.mocked(api).mockImplementation(path=>{
  const section=detailQuery(path).get('section');
  if(!section)return Promise.resolve(fixture(path)) as any;
  return new Promise(resolve=>responses.set(section,()=>resolve(fixture(path)))) as any;
 });
 await render();
 await loadDetails();
 expect([...responses.keys()]).toEqual(['cities','projects']);
 expect(container.querySelector('tbody tr')?.textContent).toContain('1,000');
 await act(async()=>responses.get('cities')!());
 expect([...responses.keys()]).toEqual(['cities','projects','deal-breakdown']);
 await act(async()=>responses.get('projects')!());
 expect([...responses.keys()]).toEqual(['cities','projects','deal-breakdown','history']);
});

it('keeps the previous rows visible when refreshing the same date range fails',async()=>{
 await render();
 await loadDetails();
 vi.mocked(api).mockRejectedValueOnce(new Error('offline'));
 await click('刷新对比');
 expect(container.querySelector('tbody tr')?.textContent).toContain('1,000');
 await loadDetails();
 expect(container.textContent).toContain('表格仍显示上次读取的结果');
 expect(container.querySelector('tbody tr')?.textContent).toContain('1,000');
});

it('filters departments locally and requests details only for the current members',async()=>{
 await render();
 const select=container.querySelector('select[aria-label="对比部门"]') as HTMLSelectElement;
 await act(async()=>{select.value='d2';select.dispatchEvent(new Event('change',{bubbles:true}));});
 expect(container.querySelectorAll('tbody tr')).toHaveLength(3);
 expect(container.textContent).toContain('乙组');
 expect(container.textContent).not.toContain('成员0');
 await loadDetails();
 expect(api).toHaveBeenCalledTimes(5);
 expect(memberIds(detailCalls('history')[0])).toEqual(['m10','m11','m12']);
 expect(memberIds(detailCalls('projects')[0])).toEqual(['m10','m11','m12']);
 expect(memberIds(detailCalls('cities')[0])).toEqual(['m10','m11','m12']);
});

it('retries only a failed member’s projects and leaves successful rows visible',async()=>{
 vi.mocked(api).mockImplementation(path=>Promise.resolve(detailQuery(path).get('section')==='projects'&&!detailCalls('projects')[1]
   ? {values:memberIds(path).map(memberId=>memberId==='m0'
     ? {memberId,status:'UNAVAILABLE',projects:null}
     : {memberId,status:'SUCCESS',projects:[]})}
   : fixture(path)) as any);
 await render();
 await loadDetails();
 expect(container.textContent).toContain('派单项目待确认');
 expect(container.textContent).toContain('本期无派单项目');
 await click('重试派单项目');
 await loadDetails();
 expect(memberIds(detailCalls('projects')[1])).toEqual(['m0']);
 expect(container.textContent).toContain('40%');
 expect(container.textContent).not.toContain('派单项目待确认');
});

it('discards an older date response instead of showing it under new dates',async()=>{
 let complete!:(value:unknown)=>void;vi.mocked(api).mockImplementationOnce(()=>new Promise(resolve=>{complete=resolve;}) as any);await render();const oldSignal=vi.mocked(api).mock.calls[0][1]?.signal;await render(true,'2026-11-17');expect(oldSignal?.aborted).toBe(true);await act(async()=>complete({...data,rows:[{...data.rows[0],name:'旧日期不该出现'}]}));expect(container.textContent).not.toContain('旧日期不该出现');expect(container.textContent).toContain('成员0');
});


it('offers a team comparison for permitted viewers and sends lazy details by team ID',async()=>{
 vi.mocked(api).mockImplementation(path=>{
  const query=detailQuery(path);
  if(query.get('groupBy')!=='team')return Promise.resolve(fixture(path)) as any;
  const teamIds=query.get('teamIds')?.split(',')??[];
  if(query.get('section')==='cycle')return Promise.resolve({values:teamIds.map(teamId=>({
    teamId,syncStatus:'SUCCESS',days:teamId==='t2'?5.25:0,samples:3,
  }))}) as any;
  if(query.get('section')==='history')return Promise.resolve({values:teamIds.map(teamId=>({teamId,dispatchCustomerValue:250}))}) as any;
  if(query.get('section')==='projects')return Promise.resolve({values:teamIds.map(teamId=>({teamId,status:'SUCCESS',projects:[{id:'regen',name:'再生',dispatchCustomers:4,share:40}]}))}) as any;
  if(query.get('section')==='cities')return Promise.resolve({values:teamIds.map(teamId=>({teamId,status:'LOADED',
    cityReport:{syncStatus:'SUCCESS',totalDispatchCustomers:0,coverageCount:0,cities:[]}}))}) as any;
  return Promise.resolve({...data,rows:data.teams.map(team=>({id:team.id,teamId:team.id,name:team.name,memberCount:5,syncStatus:'SUCCESS',firstDispatchCustomers:12}))}) as any;
 });
 await render(true,'2026-11-16',true);
 expect(container.querySelector('table')?.getAttribute('aria-label')).toBe('成员全部经营指标');
 expect(detailCalls('cycle')).toHaveLength(0);
 await click('按团队');
 await loadDetails();
 expect(container.querySelector('table')?.getAttribute('aria-label')).toBe('团队全部经营指标');
 expect(container.querySelectorAll('tbody tr')).toHaveLength(2);
 const teamSelect=container.querySelector('select[aria-label="选择对比团队"]') as HTMLSelectElement;
 await act(async()=>{
  teamSelect.options[1].selected=true;
  teamSelect.dispatchEvent(new Event('change',{bubbles:true}));
 });
 await loadDetails();
 expect(container.querySelectorAll('tbody tr')).toHaveLength(1);
 expect(container.querySelector('tbody tr')?.textContent).toContain('乙组');
 expect(container.textContent).toContain('再生4 人40%');
 expect(container.querySelector('tbody tr')?.textContent).toContain('平均成交周期5.25天3 单有效样本');
 expect(detailQuery(detailCalls('cycle').at(-1)!).get('teamIds')).toBe('t2');
 expect(detailQuery(detailCalls('projects').at(-1)!).get('teamIds')).toBe('t2');
 expect(detailQuery(detailCalls('projects').at(-1)!).get('memberIds')).toBeNull();
});

it.each([
 ['historyValue','history','成员12'],
 ['sameMonthFiledGmv','deal-breakdown','成员12'],
 ['periodDispatchValue','deal-breakdown','成员12'],
])('sorts %s across the whole filter before paginating',async(key,section,highest)=>{
 await render();
 await loadDetails();
 const select=container.querySelector('select[aria-label="排序指标"]') as HTMLSelectElement;
 await act(async()=>{select.value=key;select.dispatchEvent(new Event('change',{bubbles:true}));});
 expect(container.textContent).toContain('完成后更新排序');
 await loadDetails();
 expect(container.querySelector('tbody th b')?.textContent).toBe(highest);
 expect(detailCalls(section).map(path=>memberIds(path).length)).toEqual([10,3]);
 const readCount=detailCalls(section).length;
 await click('降序 ↓');
 await loadDetails();
 expect(container.querySelector('tbody th b')?.textContent).toBe('成员0');
 expect(detailCalls(section)).toHaveLength(readCount);
 if(section==='history'){
  await click('下一页');
  expect(container.querySelector('tbody tr:last-child th b')?.textContent).toBe('成员11');
 }
});

it('waits for the final sorted page before asking for its projects or regions',async()=>{
 let finishHistory!:()=>void;
 vi.mocked(api).mockImplementation(path=>{
   if(detailQuery(path).get('section')==='history'&&!finishHistory)
    return new Promise(resolve=>{finishHistory=()=>resolve(fixture(path));}) as any;
   return Promise.resolve(fixture(path)) as any;
 });
 await render();
 const sort=container.querySelector('select[aria-label="排序指标"]') as HTMLSelectElement;
 await act(async()=>{sort.value='historyValue';sort.dispatchEvent(new Event('change',{bubbles:true}));});
 await loadDetails();
 expect(detailCalls('projects')).toHaveLength(0);
 expect(detailCalls('cities')).toHaveLength(0);
 expect(container.textContent).toContain('完成后更新排序');
 await act(async()=>finishHistory());
 await loadDetails();
 expect(container.querySelector('tbody th b')?.textContent).toBe('成员12');
 expect(detailCalls('projects').map(memberIds)).toHaveLength(1);
 expect(memberIds(detailCalls('projects')[0])).toContain('m12');
 expect(memberIds(detailCalls('cities')[0])).toContain('m12');
});

it('keeps amount breakdown pending when the separately read total differs',async()=>{
 vi.mocked(api).mockImplementation(path=>Promise.resolve(detailQuery(path).get('section')==='deal-breakdown'
   ? {values:memberIds(path).map(memberId=>({memberId,sameMonthFiledGmv:1,otherMonthFiledGmv:2}))}
   : fixture(path)) as any);
 await render();
 await loadDetails();
 expect(container.querySelector('tbody tr')?.textContent).toContain('金额已变动，请刷新对比');
 expect(container.querySelector('tbody tr')?.textContent).toContain('1,000');
 const valueCell=[...container.querySelectorAll('tbody tr:first-child td')].find(cell=>cell.textContent?.startsWith('当月派单客户价值'));
 expect(valueCell?.querySelector('strong')?.textContent).toBe('—');
});

it('shows zero period value for a team with only earlier-filed deals and keeps the actual dispatch denominator',async()=>{
 vi.mocked(api).mockImplementation(path=>{
  const query=detailQuery(path);
  if(query.get('groupBy')!=='team')return Promise.resolve(fixture(path)) as any;
  if(query.get('section')==='deal-breakdown')return Promise.resolve({values:[
   {teamId:'t1',sameMonthFiledGmv:0,otherMonthFiledGmv:122531},
   {teamId:'t2',sameMonthFiledGmv:0,otherMonthFiledGmv:0},
  ]}) as any;
  if(query.has('section'))return Promise.resolve({values:[]}) as any;
  return Promise.resolve({...data,rows:[
   {id:'t1',teamId:'t1',name:'流量挡不组',gmv:122531,firstDispatchCustomers:90,actualDispatchCustomers:117,periodDispatchValue:1047.27},
   {id:'t2',teamId:'t2',name:'无实际派单组',gmv:0,firstDispatchCustomers:0,actualDispatchCustomers:0},
  ]}) as any;
 });
 await render(true,'2026-11-01',true);
 await click('按团队');
 await loadDetails();
 await loadDetails();
 const valueCell=(name:string)=>[...container.querySelectorAll('tbody tr')].find(row=>row.textContent?.includes(name))
   ?.querySelectorAll('td');
 const value=(name:string)=>[...(valueCell(name)??[])].find(cell=>cell.textContent?.startsWith('当月派单客户价值'));
 expect(value('流量挡不组')?.querySelector('strong')?.textContent).toBe('0');
 expect(value('流量挡不组')?.getAttribute('title')).toBe('当月建档成交 0 元 ÷ 实际派单 117 人');
 expect(value('无实际派单组')?.querySelector('strong')?.textContent).toBe('—');
 expect(container.textContent).not.toContain('1,047.27');
});
