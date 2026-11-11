// @vitest-environment jsdom
import React,{act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {beforeEach,afterEach,expect,it,vi} from 'vitest';
import dayjs from 'dayjs';
import {PointsCenter} from './PointsCenter';
import {api} from '../../api';
import {pointRequestKey} from './request-key';
vi.mock('../../api',()=>({api:vi.fn()}));
vi.mock('@ant-design/icons',()=>({GiftOutlined:()=>null,NotificationOutlined:()=>null,PlusOutlined:()=>null,ReloadOutlined:()=>null,TrophyOutlined:()=>null}));
vi.mock('../points-shop/PointsShop',()=>({PointsShop:({onOpenPolicy}:{onOpenPolicy?:()=>void})=>onOpenPolicy?<button onClick={onOpenPolicy}>兑换说明</button>:null}));
vi.mock('antd',()=>{const Box=({children}:any)=><div>{children}</div>;return {Alert:({message,description,action}:any)=><div role="alert">{message}{description}{action}</div>,Button:({children,onClick,disabled,loading,...rest}:any)=><button aria-label={rest['aria-label']} disabled={disabled||loading} onClick={onClick}>{children}</button>,Drawer:({open,children}:any)=>open?<section role="dialog">{children}</section>:null,Modal:({open,children,onOk,okText,footer}:any)=>open?<section role="dialog">{children}{footer??<button onClick={onOk}>{okText}</button>}</section>:null,Tabs:({items,defaultActiveKey}:any)=>items.find((item:any)=>item.key===defaultActiveKey)?.children,Empty:({description}:any)=><div>{description}</div>,Space:Box,Spin:Box,Tag:Box,Pagination:({current,total,onChange}:any)=><div>第{current}页{total>10&&<button onClick={()=>onChange(2)}>第二页</button>}</div>,Segmented:({options,onChange}:any)=><div>{options.map((o:any)=><button key={o.value} onClick={()=>onChange(o.value)}>{o.label}</button>)}</div>,Input:{TextArea:()=>null},InputNumber:()=>null,DatePicker:()=>null,Select:()=>null,Form:Object.assign(Box,{Item:Box,useForm:()=>[{resetFields:vi.fn(),setFieldsValue:vi.fn(),validateFields:async()=>({memberId:'member',kind:'REDEEM',amount:10,businessDate:dayjs('2026-11-10'),reason:'兑换奖励'})}]}),message:{useMessage:()=>[{success:vi.fn()},null]}};});
let root:Root,container:HTMLDivElement;
const user={id:'member',role:'OPERATOR',teamId:'t'} as any;
const member={memberId:'member',name:'示例同学',teamName:'示例组',balance:100,rank:1};
const overview={brand:'ZHENYAN',canManage:false,canSwitchBrand:false,page:1,pageSize:10,total:13,ranking:[member],me:member};
const flush=()=>act(async()=>{for(let i=0;i<10;i++)await Promise.resolve();});
const click=async(text:string)=>{await act(async()=>[...container.querySelectorAll('button')].find(b=>b.textContent===text||b.getAttribute('aria-label')===text)!.click());await flush();};
const render=async(actor=user)=>{await act(async()=>root.render(<PointsCenter user={actor}/>));await flush();await click('打开积分中心');};
beforeEach(()=>{(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;vi.mocked(api).mockReset();container=document.createElement('div');document.body.append(container);root=createRoot(container);});
afterEach(async()=>{await act(async()=>root.unmount());container.remove();});
it('shows same-brand ranking and own ledger only, without revealing other brand names or management controls',async()=>{
 vi.mocked(api).mockImplementation(async path=>path.startsWith('/points/ledger')?{items:[],total:0}:overview as any);await render();expect(container.textContent).toContain('示例同学');expect(container.textContent).not.toMatch(/野美|帧颜|登记积分/);await click('我的明细');expect(container.textContent).toContain('暂无积分变动记录');expect(vi.mocked(api).mock.calls.filter(([path])=>path.includes('memberId='))).toHaveLength(0);
});
it('opens the relevant policy section from both entries and hides them in the other brand',async()=>{
 const policy={training:[{title:'运营专业培训',points:'15 积分'}],regular:[],redemption:[{title:'补卡券',points:'40 积分'}]};
 vi.mocked(api).mockImplementation(async path=>{
  if(path.startsWith('/points/policy'))return {policy} as any;
  if(path.startsWith('/points/ledger'))return {items:[],total:0} as any;
  return {...overview,brand:path.includes('brand=YEMEI')?'YEMEI':'ZHENYAN'} as any;
 });
 await render({...user,role:'SUPER_ADMIN'});
 expect(vi.mocked(api).mock.calls.some(([path])=>path.startsWith('/points/policy'))).toBe(false);
 await click('查看规则');
 expect(container.textContent).toContain('运营专业培训');
 await click('关闭');
 await click('积分商城');
 await act(async()=>{await vi.dynamicImportSettled();});
 await click('兑换说明');
 expect(container.textContent).toContain('补卡券');
 await click('关闭');
 await click('野美');
 expect(container.textContent).not.toMatch(/Q4 积分政策|查看规则|兑换说明|补卡券/);
});
it('reads the second ranking page and keeps failed reads visibly distinct from empty data',async()=>{
 vi.mocked(api).mockImplementation(async path=>path.includes('page=2')?{...overview,page:2,ranking:[{...member,name:'第二页同学',rank:11}]}:path.startsWith('/points/ledger')?{items:[],total:0}:overview as any);await render();await click('第二页');expect(container.textContent).toContain('第二页同学');
 vi.mocked(api).mockRejectedValue(new Error('network'));await click('刷新积分');expect(container.textContent).toContain('积分暂时无法读取');expect(container.textContent).not.toContain('当前范围暂无在职员工');
});
it('reuses the identical redemption request after an ambiguous network failure',async()=>{
 let failed=false;vi.mocked(api).mockImplementation(async(path,init)=>{if(init?.method==='POST'){if(!failed){failed=true;throw Error('network');}return {success:true} as any;}return path.startsWith('/points/ledger')?{items:[],total:0}:({...overview,canManage:true,members:[{id:'member',name:'示例同学',balance:100}]}) as any;});
 await render({...user,role:'ZHENYAN_ADMIN'});await click('登记积分');await click('确认登记');expect(container.textContent).toContain('防止重复记账');await click('重试本次登记');
 const calls=vi.mocked(api).mock.calls.filter(([,init])=>init?.method==='POST');expect(calls).toHaveLength(2);expect(calls[0][1]?.body).toBe(calls[1][1]?.body);
});
it('creates a valid submission ID even on HTTP where randomUUID is unavailable',()=>{
 const original=globalThis.crypto;Object.defineProperty(globalThis,'crypto',{configurable:true,value:{}});
 try{expect(pointRequestKey()).toMatch(/^[a-f0-9-]{36}$/);}finally{Object.defineProperty(globalThis,'crypto',{configurable:true,value:original});}
});
