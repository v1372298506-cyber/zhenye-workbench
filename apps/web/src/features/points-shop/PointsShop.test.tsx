// @vitest-environment jsdom
import React,{act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {PointsShop} from './PointsShop';
import {api} from '../../api';
import type {Gift,Redemption} from './types';
vi.mock('../../api',()=>({api:vi.fn()}));
vi.mock('./GiftImage',()=>({GiftImage:()=>null}));
vi.mock('./GiftEditor',()=>({GiftEditor:()=>null}));
vi.mock('@ant-design/icons',()=>({GiftOutlined:()=>null,PlusOutlined:()=>null,ReloadOutlined:()=>null}));
vi.mock('antd',()=>{
 const Box=({children}:any)=><div>{children}</div>;
 return {Alert:({message,description,action}:any)=><div role="alert">{message}{description}{action}</div>,Button:({children,onClick,disabled,loading}:any)=><button disabled={disabled||loading} onClick={onClick}>{children}</button>,Empty:({description}:any)=><div>{description}</div>,Input:{TextArea:()=>null},Modal:({open,title,children,onOk,okText,confirmLoading}:any)=>open?<div role="dialog"><h2>{title}</h2>{children}<button onClick={onOk} disabled={confirmLoading}>{okText}</button></div>:null,Pagination:()=>null,Segmented:({options,onChange}:any)=><div>{options.map((o:any)=><button key={o.value} onClick={()=>onChange(o.value)}>{o.label}</button>)}</div>,Space:Box,Spin:Box,Tag:Box,message:{useMessage:()=>[{success:vi.fn()},null]}};
});
const gift:Gift={id:'g',name:'随行杯',cost:50,stock:2,enabled:true,version:1,createdAt:'2026-11-11T00:00:00Z'};
const pending:Redemption={id:'r',giftId:'g',giftName:gift.name,cost:gift.cost,memberId:'m',memberName:'示例同学',status:'PENDING',createdAt:gift.createdAt,reviewedAt:null,reviewerName:null,note:null};
let root:Root,container:HTMLDivElement;
const flush=()=>act(async()=>{for(let i=0;i<10;i++)await Promise.resolve();});
const click=async(label:string)=>{await act(async()=>[...container.querySelectorAll('button')].find(b=>b.textContent===label)!.click());await flush();};
const render=async(manage:boolean,changed=vi.fn())=>{await act(async()=>root.render(<PointsShop brand="ZHENYAN" balance={120} canManage={manage} onPointsChanged={changed}/>));await flush();return changed;};
beforeEach(()=>{(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;vi.mocked(api).mockReset();container=document.createElement('div');document.body.append(container);root=createRoot(container);});
afterEach(async()=>{await act(async()=>root.unmount());container.remove();});

it('submits a priced employee request without changing balance or showing admin actions',async()=>{
 let submitted=false;
 vi.mocked(api).mockImplementation(async(path,init)=>{
  if(init?.method==='POST'){submitted=true;return pending as any;}
  return path.includes('/gifts?')?{items:[gift],pageSize:12,total:1,canRedeem:true}:{items:submitted?[pending]:[],total:submitted?1:0,pendingCount:submitted?1:0,pageSize:10} as any;
 });
 const changed=await render(false);expect(container.textContent).not.toContain('上传礼品');
 await click('申请兑换');expect(container.querySelector('[role="dialog"]')?.textContent).toContain('审批通过后扣除');expect(submitted).toBe(false);
 await click('提交申请');expect(container.textContent).toContain('待审批');expect(changed).not.toHaveBeenCalled();
 const sent=vi.mocked(api).mock.calls.find(([,init])=>init?.method==='POST');expect(JSON.parse(String(sent?.[1]?.body))).toMatchObject({giftId:'g',expectedCost:50,brand:'ZHENYAN'});
});
it('keeps a failed approval actionable and refreshes points only after approval succeeds',async()=>{
 let attempts=0,processed=false;
 vi.mocked(api).mockImplementation(async(path,init)=>{
  if(init?.method==='PATCH'){if(++attempts===1)throw Error('可用积分不足');processed=true;return {...pending,status:'APPROVED'} as any;}
  return path.includes('/gifts?')?{items:[gift],pageSize:12,total:1,canRedeem:false}:{items:processed?[]:[pending],total:processed?0:1,pendingCount:processed?0:1,pageSize:10} as any;
 });
 const changed=await render(true);await click('兑换审批（1 待审批）');await click('通过并扣分');await click('确认扣分');
 expect(container.querySelector('[role="dialog"]')?.textContent).toContain('可用积分不足');expect(changed).not.toHaveBeenCalled();
 await click('确认扣分');expect(changed).toHaveBeenCalledOnce();expect(container.textContent).toContain('暂无待审批申请');
});
