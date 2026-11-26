// @vitest-environment jsdom
import React,{act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {beforeEach,afterEach,expect,it,vi} from 'vitest';
import {AppsAdminPage} from './AppsAdminPage';
import {api} from '../../api';
vi.mock('../../api',()=>({api:vi.fn()}));
vi.mock('../../shared/components/BoundedTable',()=>({BoundedTable:({dataSource,columns}:any)=><div>{dataSource.map((row:any)=><div key={row.id}>{row.name}{columns.at(-1).render(null,row)}</div>)}</div>}));
vi.mock('antd',()=>{const Box=({children}:any)=><div>{children}</div>;return {Alert:({message}:any)=><div role="alert">{message}</div>,Button:({children,onClick,disabled,loading}:any)=><button disabled={disabled||loading} onClick={onClick}>{children}</button>,Modal:({open,title,children,onOk,onCancel,okText,cancelText,confirmLoading}:any)=>open?<section role="dialog"><h2>{title}</h2>{children}<button disabled={confirmLoading} onClick={onOk}>{okText}</button><button disabled={confirmLoading} onClick={onCancel}>{cancelText}</button></section>:null,Flex:Box,Col:Box,Row:Box,Space:Box,Tag:Box,Input:Object.assign(()=>null,{TextArea:()=>null}),InputNumber:()=>null,Select:()=>null,Switch:()=>null,Form:Object.assign(Box,{Item:Box,useForm:()=>[{resetFields:vi.fn(),setFieldsValue:vi.fn()}]}),Typography:{Title:Box,Paragraph:Box,Text:Box},message:{useMessage:()=>[{success:vi.fn()},null]}};});
let root:Root,container:HTMLDivElement;
const app={id:'app-test',name:'示例工具',enabled:true,roles:[],sort:1};
const flush=()=>act(async()=>{for(let i=0;i<10;i++)await Promise.resolve();});
const click=async(text:string)=>{await act(async()=>[...container.querySelectorAll('button')].find(b=>b.textContent===text)!.click());await flush();};
beforeEach(()=>{(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;vi.mocked(api).mockReset();container=document.createElement('div');document.body.append(container);root=createRoot(container);});
afterEach(async()=>{await act(async()=>root.unmount());container.remove();});
const render=async(reload=async()=>{})=>{await act(async()=>root.render(<AppsAdminPage reloadWorkspace={reload}/>));await flush();};
it('opens an actual controlled confirmation before deleting and refreshes the workspace',async()=>{
 let deleted=false;vi.mocked(api).mockImplementation(async(_,init)=>init?.method==='DELETE'?(deleted=true,{success:true}):deleted?[]:[app] as any);
 const reload=vi.fn().mockResolvedValue(undefined);await render(reload);await click('删除');expect(container.querySelector('[role="dialog"]')?.textContent).toContain('删除应用“示例工具”');
 expect(vi.mocked(api).mock.calls.filter(([,init])=>init?.method==='DELETE')).toHaveLength(0);
 await click('确认删除');expect(reload).toHaveBeenCalledOnce();expect(container.textContent).not.toContain('示例工具');
});
it('keeps the confirmation open with a useful error and supports retry',async()=>{
 vi.mocked(api).mockImplementation(async(_,init)=>{if(init?.method==='DELETE')throw new Error('FORBIDDEN');return [app] as any;});
 await render();await click('删除');await click('确认删除');expect(container.querySelector('[role="dialog"]')).not.toBeNull();expect(container.textContent).toContain('当前账号没有应用管理权限');
});
it('distinguishes a successful delete from a failed subsequent refresh',async()=>{
 let deleted=false;vi.mocked(api).mockImplementation(async(_,init)=>{if(init?.method==='DELETE'){deleted=true;return {success:true} as any;}if(deleted)throw Error('offline');return [app] as any;});
 await render();await click('删除');await click('确认删除');expect(container.querySelector('[role="dialog"]')).toBeNull();expect(container.textContent).toContain('应用已删除，部分列表刷新失败');expect(container.textContent).not.toContain('示例工具');
});
