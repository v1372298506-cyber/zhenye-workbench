// @vitest-environment jsdom
import React,{act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {NotificationCenter,type NotificationItem} from './NotificationCenter';
import {api} from '../../api';

vi.mock('../../api',()=>({api:vi.fn()}));
const notices=vi.hoisted(()=>({success:vi.fn(),error:vi.fn(),warning:vi.fn(),navigate:vi.fn()}));
vi.mock('react-router-dom',()=>({useNavigate:()=>notices.navigate}));
vi.mock('@ant-design/icons',()=>({MailOutlined:()=>null,ReloadOutlined:()=>null}));
vi.mock('antd',()=>{
  const Box=({children}:any)=><div>{children}</div>;
  return {Alert:({message,action}:any)=><div role="alert">{message}{action}</div>,Badge:({children,dot}:any)=><div data-dot={dot?'yes':'no'}>{children}</div>,Button:({children,onClick,disabled,loading,'aria-label':label}:any)=><button aria-label={label} onClick={onClick} disabled={disabled||loading}>{children}</button>,Card:Box,Drawer:({children,open,onClose}:any)=>open?<div><button onClick={onClose}>关闭通知</button>{children}</div>:null,Empty:({children,description}:any)=><div>{description}{children}</div>,Flex:Box,Segmented:({value,onChange,options}:any)=><div>{options.map((option:any)=><button key={option.value} aria-pressed={value===option.value} onClick={()=>onChange(option.value)}>{option.label}</button>)}</div>,Space:Box,Spin:Box,Tag:Box,Typography:{Paragraph:Box,Text:Box},message:notices};
});
const deferred=<T,>()=>{let resolve!:(value:T)=>void,reject!:(reason:Error)=>void;const promise=new Promise<T>((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
const item:NotificationItem={id:'notice',kind:'LEAVE_REQUEST',createdAt:'2026-10-29T00:00:00Z',pending:true,title:'示例成员离职申请',detail:'请核对离职日期',status:'PENDING',leaveRequestId:'leave',memberName:'示例成员'};
const user={id:'admin',role:'SUPER_ADMIN'} as any;
let container:HTMLDivElement,root:Root;
const flush=()=>act(async()=>{for(let n=0;n<10;n++)await Promise.resolve();});
const button=(text:string)=>[...container.querySelectorAll('button')].find(node=>node.textContent===text)!;
const click=async(text:string)=>{await act(async()=>button(text).click());await flush();};
const open=async()=>{await act(async()=>container.querySelector<HTMLButtonElement>('[aria-label="打开通知中心"]')!.click());await flush();};
const render=async(selected=user,onChanged=async()=>{})=>{await act(async()=>root.render(<NotificationCenter user={selected} onChanged={onChanged}/>));await flush();};
beforeEach(()=>{(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;vi.useFakeTimers();vi.mocked(api).mockReset();notices.error.mockReset();notices.success.mockReset();notices.warning.mockReset();notices.navigate.mockReset();container=document.createElement('div');document.body.append(container);root=createRoot(container);});
afterEach(async()=>{await act(async()=>root.unmount());container.remove();vi.useRealTimers();});

it('does not present a failed notification read as an empty inbox and offers retry',async()=>{
 vi.mocked(api).mockRejectedValue(new Error('network'));
 await render();await open();expect(container.textContent).toContain('通知暂时无法读取');expect(container.textContent).not.toContain('暂无通知');
 vi.mocked(api).mockResolvedValue({items:[item]});await click('重试');expect(container.textContent).toContain(item.title);expect(container.textContent).not.toContain('通知暂时无法读取');
});
it('retains confirmed notifications and pending badge if refresh fails',async()=>{
 vi.mocked(api).mockResolvedValue({items:[item]});await render();await open();
 vi.mocked(api).mockRejectedValue(new Error('network'));await click('刷新通知');
 expect(container.textContent).toContain(item.title);expect(container.textContent).toContain('通知暂时无法读取');expect(container.querySelector('[data-dot="yes"]')).not.toBeNull();
});
it('distinguishes a saved approval from a later refresh failure and prevents resubmission',async()=>{
 vi.mocked(api).mockImplementation((_path,options)=>Promise.resolve(options?.method==='PATCH'?{}:{items:[item]}) as any);
 await render();await open();
 vi.mocked(api).mockImplementation((_path,options)=>options?.method==='PATCH'?Promise.resolve({}) as any:Promise.reject(new Error('network')));
 await click('批准离职');expect(notices.success).toHaveBeenCalled();expect(notices.error).not.toHaveBeenCalled();expect(container.textContent).toContain('审批已保存');expect(button('批准离职')).toBeUndefined();
 expect(vi.mocked(api).mock.calls.filter(([,options])=>options?.method==='PATCH')).toHaveLength(1);
});
it('ignores an old user request even when transport ignores cancellation',async()=>{
 const old=deferred<{items:NotificationItem[]}>();vi.mocked(api).mockReturnValueOnce(old.promise as any).mockResolvedValue({items:[]});
 await render();await render({...user,id:'other'});await open();old.resolve({items:[item]});await flush();expect(container.textContent).not.toContain(item.title);expect(container.textContent).toContain('暂无通知');
});
it('does not duplicate approval while its request is pending',async()=>{
 const patch=deferred<unknown>();vi.mocked(api).mockImplementation((_path,options)=>options?.method==='PATCH'?patch.promise as any:Promise.resolve({items:[item]}) as any);
 await render();await open();const approve=button('批准离职');await act(async()=>{approve.click();approve.click();});
 expect(vi.mocked(api).mock.calls.filter(([,options])=>options?.method==='PATCH')).toHaveLength(1);patch.resolve({});await flush();
});
it('discards a read that completes after the drawer was closed',async()=>{
 const old=deferred<{items:NotificationItem[]}>();vi.mocked(api).mockReturnValueOnce(old.promise as any).mockResolvedValue({items:[]});
 await render();await open();await click('关闭通知');await open();old.resolve({items:[item]});await flush();
 expect(container.textContent).not.toContain(item.title);expect(container.textContent).toContain('暂无通知');
});

const dispatchWarning:NotificationItem={
 ...item,id:'dispatch-warning:2026-10-28:team:LOW_7',kind:'DISPATCH_WARNING',
 title:'近 7 天首次派单不超过 7 人',actionPath:'/dispatch-warnings?teamId=team&kind=LOW_7',
};

it('acknowledges a warning before opening its details and clears the pending badge',async()=>{
 let viewed=false;
 const patch=deferred<unknown>();
 vi.mocked(api).mockImplementation((path,options)=>{
  if(path==='/notifications/dispatch-warnings/view'){
   expect(JSON.parse(options?.body as string)).toEqual({id:dispatchWarning.id});
   return patch.promise.then(result=>{viewed=true;return result;}) as any;
  }
  return Promise.resolve({items:viewed?[]:[dispatchWarning]}) as any;
 });
 await render();await open();
 await click('查看人员');
 expect(notices.navigate).not.toHaveBeenCalled();
 patch.resolve({viewed:true});await flush();
 expect(notices.navigate).toHaveBeenCalledWith(dispatchWarning.actionPath);
 expect(container.querySelector('[data-dot="no"]')).not.toBeNull();
 await open();
 expect(container.textContent).not.toContain(dispatchWarning.title);
});

it('still opens warning details and preserves an unread warning when its receipt fails',async()=>{
 vi.mocked(api).mockImplementation((path)=>path==='/notifications/dispatch-warnings/view'
  ? Promise.reject(new Error('network'))
  : Promise.resolve({items:[dispatchWarning]}) as any);
 await render();await open();await click('查看人员');
 expect(notices.warning).toHaveBeenCalled();
 expect(notices.navigate).toHaveBeenCalledWith(dispatchWarning.actionPath);
 expect(container.querySelector('[data-dot="yes"]')).not.toBeNull();
});
