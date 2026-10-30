// @vitest-environment jsdom
import React,{act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router-dom';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {TasksPage} from './TasksPage';
import {api} from '../../api';
const state=vi.hoisted(()=>({success:vi.fn(),warning:vi.fn(),error:vi.fn()}));
vi.mock('../../api',()=>({api:vi.fn()}));
vi.mock('../../shared/components/BoundedTable',()=>({BoundedTable:({dataSource,columns}:any)=><div>{dataSource.map((row:any)=><div key={row.id}>{columns.map((column:any,index:number)=><div key={index}>{column.render?column.render(row[column.dataIndex],row):row[column.dataIndex]}</div>)}</div>)}</div>}));
vi.mock('antd',()=>{const Box=({children}:any)=><div>{children}</div>;const Input=Object.assign(()=>null,{TextArea:()=>null});const Form=Object.assign(Box,{useForm:()=>[{setFieldsValue:vi.fn(),resetFields:vi.fn(),isFieldsTouched:()=>false}],Item:Box});return {Alert:({message}:any)=><div>{message}</div>,Button:({children,onClick,loading,disabled}:any)=><button disabled={loading||disabled} onClick={onClick}>{children}</button>,Card:Box,Checkbox:Box,DatePicker:Box,Drawer:({children,open,footer}:any)=>open?<div>{children}{footer}</div>:null,Empty:Box,Flex:Box,Form,Input,Modal:Object.assign(({open,children}:any)=>open?<div>{children}</div>:null,{confirm:vi.fn()}),Select:()=>null,Space:Box,Switch:Box,Tag:Box,Typography:{Title:Box,Paragraph:Box,Text:Box},message:{useMessage:()=>[state,null]}};});
let element:HTMLDivElement,root:Root;
beforeEach(()=>{(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;vi.mocked(api).mockReset();Object.values(state).forEach(mock=>mock.mockClear());element=document.createElement('div');document.body.append(element);root=createRoot(element);});
afterEach(async()=>{await act(async()=>root.unmount());element.remove();});
it('suppresses repeated clicks and reports a saved action separately from a failed refresh',async()=>{
 let resolve!:(value:unknown)=>void;const pending=new Promise(yes=>{resolve=yes;});vi.mocked(api).mockReturnValue(pending as any);
 const reload=vi.fn().mockRejectedValue(Error('refresh failed'));const data={user:{id:'operator',role:'OPERATOR'},members:[{id:'operator',name:'示例成员'}],tasks:[{id:'task',title:'检查主页',description:'清晰的行动',assigneeId:'operator',creatorId:'manager',teamId:'team',dueAt:'2099-01-01T18:00:00+08:00',requiresApproval:false,status:'TODO'}],reload} as any;
 await act(async()=>root.render(<MemoryRouter><TasksPage data={data}/></MemoryRouter>));const button=[...element.querySelectorAll('button')].find(item=>item.textContent==='完成')!;
 await act(async()=>{button.click();button.click();});expect(api).toHaveBeenCalledTimes(1);expect(api).toHaveBeenCalledWith('/tasks/task/submit',{method:'PATCH'});
 await act(async()=>{resolve({status:'DONE'});for(let n=0;n<6;n++)await Promise.resolve();});expect(reload).toHaveBeenCalledTimes(1);expect(state.success).toHaveBeenCalled();expect(state.warning).toHaveBeenCalledWith(expect.stringContaining('操作已保存'));expect(element.textContent).not.toContain('操作暂未成功');
});
