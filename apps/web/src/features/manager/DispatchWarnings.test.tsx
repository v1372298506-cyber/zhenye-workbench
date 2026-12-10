// @vitest-environment jsdom
import {act, type ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router-dom';
import {expect,it,vi} from 'vitest';
import {api} from '../../api';
import {DispatchWarningsPage} from './DispatchWarnings';

vi.mock('../../api',()=>({api:vi.fn()}));
vi.mock('../../shared/components/RefreshDataButton',()=>({RefreshDataButton:()=>null}));
vi.mock('antd',()=>{
  const Box=({children}:{children:ReactNode})=><div>{children}</div>;
  const Select=({value,options,onChange,'aria-label':label}:{
    value:string;options:Array<{value:string;label:string}>;onChange:(value:string)=>void;'aria-label':string;
  })=><select aria-label={label} value={value} onChange={event=>onChange(event.currentTarget.value)}>
    {options.map(option=><option key={option.value} value={option.value}>{option.label}</option>)}
  </select>;
  const Button=({children,onClick}:{children:ReactNode;onClick:()=>void})=><button onClick={onClick}>{children}</button>;
  return {Alert:Box,Button,Card:Box,Empty:Box,Flex:Box,Select,Space:Box,Table:()=>null,Tag:Box,Typography:{Title:Box,Text:Box,Paragraph:Box}};
});

it('keeps the warning type while brand and department changes clear subordinate filters',async()=>{
  const report={
    date:'2026-12-09',startDate:'2026-12-03',rows:[],pendingTeams:0,pendingMembers:0,
    teams:[
      {id:'team-a',name:'甲组',brand:'ZHENYAN',departmentId:'dept-a'},
      {id:'team-b',name:'乙组',brand:'YEMEI',departmentId:'dept-b'},
      {id:'team-c',name:'丙组',brand:'YEMEI',departmentId:'dept-c'},
    ],
    departments:[
      {id:'dept-a',name:'帧颜一部',brand:'ZHENYAN'},
      {id:'dept-b',name:'野美一部',brand:'YEMEI'},
      {id:'dept-c',name:'野美二部',brand:'YEMEI'},
    ],
  };
  vi.mocked(api).mockResolvedValue(report);
  const element=document.createElement('div');
  const root=createRoot(element);
  const actEnvironment=globalThis as typeof globalThis&{IS_REACT_ACT_ENVIRONMENT?:boolean};
  const previousEnvironment=actEnvironment.IS_REACT_ACT_ENVIRONMENT;
  actEnvironment.IS_REACT_ACT_ENVIRONMENT=true;
  document.body.append(element);
  const select=(label:string)=>element.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
  const choices=(label:string)=>Array.from(select(label).options,option=>option.value);
  const change=async(label:string,value:string)=>act(async()=>{
    const input=select(label);
    input.value=value;
    input.dispatchEvent(new Event('change',{bubbles:true}));
  });
  try{
    await act(async()=>root.render(<MemoryRouter initialEntries={['/dispatch-warnings?kind=LOW_7&brand=ZHENYAN&departmentId=dept-a&teamId=team-a']}>
      <DispatchWarningsPage scopeKey="admin"/>
    </MemoryRouter>));
    expect(select('筛选小组').value).toBe('team-a');
    await change('筛选品牌','YEMEI');
    expect(api).toHaveBeenLastCalledWith('/metrics/dispatch-warnings?brand=YEMEI',expect.anything());
    expect(choices('筛选部门')).toEqual(['ALL','dept-b','dept-c']);
    expect(select('筛选小组').value).toBe('ALL');
    await change('筛选小组','team-b');
    await change('筛选部门','dept-c');
    expect(api).toHaveBeenLastCalledWith('/metrics/dispatch-warnings?brand=YEMEI&departmentId=dept-c',expect.anything());
    expect(choices('筛选小组')).toEqual(['ALL','team-c']);
    expect(select('预警类别').value).toBe('LOW_7');
    await act(async()=>Array.from(element.querySelectorAll('button')).find(button=>button.textContent==='今日加班判定')!.click());
    expect(api).toHaveBeenLastCalledWith('/metrics/dispatch-warnings?brand=YEMEI&departmentId=dept-c&section=overtime',expect.anything());
    expect(element.querySelector('select[aria-label="预警类别"]')).toBeNull();
    expect(choices('加班判定')).toEqual(['ALL','BELOW_THRESHOLD','EXEMPT','PENDING']);
    await change('加班判定','BELOW_THRESHOLD');
    expect(api).toHaveBeenLastCalledWith('/metrics/dispatch-warnings?brand=YEMEI&departmentId=dept-c&section=overtime&status=BELOW_THRESHOLD',expect.anything());
    await change('加班判定','EXEMPT');
    expect(api).toHaveBeenLastCalledWith('/metrics/dispatch-warnings?brand=YEMEI&departmentId=dept-c&section=overtime&status=EXEMPT',expect.anything());
  }finally{
    await act(async()=>root.unmount());
    element.remove();
    actEnvironment.IS_REACT_ACT_ENVIRONMENT=previousEnvironment;
  }
});
