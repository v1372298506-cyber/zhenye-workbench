import {useEffect,useRef,useState} from 'react';
import {Alert,Button,Empty,Input,Modal,Pagination,Segmented,Space,Spin,Tag,message} from 'antd';
import {GiftOutlined,PlusOutlined,ReloadOutlined} from '@ant-design/icons';
import dayjs from 'dayjs';
import {api} from '../../api';
import {pointRequestKey} from '../points/request-key';
import type {PointBrand} from '../points/types';
import {GiftEditor} from './GiftEditor';
import {GiftImage} from './GiftImage';
import type {Gift,GiftPage,Redemption,RedemptionPage} from './types';
import './points-shop.css';

const statusText={PENDING:'待审批',APPROVED:'已通过',REJECTED:'已驳回'};
const statusColor={PENDING:'orange',APPROVED:'green',REJECTED:'red'};
const failure=(e:unknown)=>e instanceof Error?e.message:'暂时无法完成，请重试';
type Action={kind:'REQUEST';gift:Gift;requestKey:string}|{kind:'APPROVE'|'REJECT';request:Redemption};
export function PointsShop({brand,canManage,balance,onPointsChanged,onOpenPolicy}:{brand:PointBrand;canManage:boolean;balance:number|null;onPointsChanged:()=>void;onOpenPolicy?:()=>void}){
 const [tab,setTab]=useState<'GIFTS'|'REQUESTS'>('GIFTS'),[page,setPage]=useState(1),[requestPage,setRequestPage]=useState(1),[pendingOnly,setPendingOnly]=useState(canManage);
 const [catalog,setCatalog]=useState<GiftPage>(),[requests,setRequests]=useState<RedemptionPage>();
 const [revision,setRevision]=useState(0),[loading,setLoading]=useState(false),[listError,setListError]=useState(''),[requestsError,setRequestsError]=useState('');
 const [editor,setEditor]=useState<{gift?:Gift}>(),[action,setAction]=useState<Action>(),[actionError,setActionError]=useState(''),[note,setNote]=useState('');
 const [working,setWorking]=useState(false),[operationError,setOperationError]=useState('');const busy=useRef(false);
 const [msg,context]=message.useMessage();const reload=()=>setRevision(v=>v+1);
 useEffect(()=>{
  const abort=new AbortController();setLoading(true);setListError('');setRequestsError('');
  const giftRead=api<GiftPage>(`/points/shop/gifts?brand=${brand}&page=${page}`,{signal:abort.signal}).then(value=>{if(!abort.signal.aborted)setCatalog(value);}).catch(e=>{if(!abort.signal.aborted)setListError(failure(e));});
  const requestsRead=api<RedemptionPage>(`/points/shop/requests?brand=${brand}&page=${requestPage}${pendingOnly?'&status=PENDING':''}`,{signal:abort.signal}).then(value=>{if(!abort.signal.aborted)setRequests(value);}).catch(e=>{if(!abort.signal.aborted)setRequestsError(failure(e));});
  void Promise.allSettled([giftRead,requestsRead]).then(()=>{if(!abort.signal.aborted)setLoading(false);});return()=>abort.abort();
 },[brand,page,requestPage,pendingOnly,revision]);
 const begin=(value:Action)=>{setActionError('');setNote('');setAction(value);};
 const perform=async()=>{
  if(!action||busy.current)return;
  if(action.kind==='REJECT'&&!note.trim()){setActionError('请填写驳回原因');return;}
  busy.current=true;setWorking(true);setActionError('');
  try{
   if(action.kind==='REQUEST'){
    await api('/points/shop/requests',{method:'POST',body:JSON.stringify({brand,giftId:action.gift.id,expectedCost:action.gift.cost,requestKey:action.requestKey})});
    msg.success('申请已提交，审批通过后扣积分');setRequestPage(1);setPendingOnly(false);setTab('REQUESTS');
   }else{
    await api(`/points/shop/requests/${encodeURIComponent(action.request.id)}`,{method:'PATCH',body:JSON.stringify({brand,decision:action.kind,note})});
    msg.success(action.kind==='APPROVE'?'已通过，积分和库存已扣减':'已驳回，积分未扣除');
    if(action.kind==='APPROVE')onPointsChanged();setRequestPage(1);
   }
   setAction(undefined);reload();
  }catch(e){setActionError(failure(e));}
  finally{busy.current=false;setWorking(false);}
 };
 const toggle=async(gift:Gift)=>{
  if(busy.current)return;
  busy.current=true;setWorking(true);setOperationError('');
  try{await api(`/points/shop/gifts/${encodeURIComponent(gift.id)}/availability`,{method:'PATCH',body:JSON.stringify({brand,version:gift.version,enabled:!gift.enabled})});msg.success(gift.enabled?'礼品已下架':'礼品已上架');reload();}
  catch(e){setOperationError(failure(e));}finally{busy.current=false;setWorking(false);}
 };
 return <section className="points-shop">
  {context}<header className="points-shop-header"><div><h3><GiftOutlined/> 积分商城</h3><p>提交申请不扣积分和库存，审批通过后扣减。</p></div><Space wrap>{onOpenPolicy&&<Button onClick={onOpenPolicy}>兑换说明</Button>}<Button icon={<ReloadOutlined/>} onClick={reload} loading={loading}>刷新</Button>{canManage&&<Button type="primary" icon={<PlusOutlined/>} onClick={()=>setEditor({})}>上传礼品</Button>}</Space></header>
  <Segmented value={tab} onChange={value=>setTab(value as typeof tab)} options={[{label:'礼品列表',value:'GIFTS'},{label:canManage?`兑换审批${requests?.pendingCount?`（${requests.pendingCount} 待审批）`:''}`:'我的申请',value:'REQUESTS'}]}/>
  {operationError&&<Alert type="error" showIcon message={operationError} action={<Button onClick={reload}>刷新礼品</Button>}/>}
  <Spin spinning={loading}>
  {tab==='GIFTS'?<>
   {listError&&<Alert type="error" showIcon message="礼品暂时无法读取" description={listError} action={<Button onClick={reload}>重试</Button>}/>}
   {catalog?.items.length?<div className="points-gift-grid">{catalog.items.map(gift=>{
    const affordable=balance!==null&&balance>=gift.cost;
    return <article className="points-gift" key={gift.id}><GiftImage gift={gift} brand={brand}/><div className="points-gift-body"><h4>{gift.name}</h4><div className="points-gift-meta"><b>{gift.cost.toLocaleString()} <small>积分</small></b><span>{gift.enabled?(gift.stock?`库存 ${gift.stock}`:'已兑完'):'已下架'}</span></div>
     {catalog.canRedeem&&<Button block type="primary" disabled={working||!gift.enabled||gift.stock<=0||!affordable} onClick={()=>begin({kind:'REQUEST',gift,requestKey:pointRequestKey()})}>{!gift.enabled?'已下架':gift.stock<=0?'已兑完':!affordable?'积分不足':'申请兑换'}</Button>}
     {canManage&&<Space wrap className="points-gift-manage"><Button size="small" onClick={()=>setEditor({gift})}>编辑</Button><Button size="small" disabled={working} onClick={()=>void toggle(gift)}>{gift.enabled?'下架':'上架'}</Button></Space>}
    </div></article>;
   })}</div>:!loading&&!listError&&<Empty description="暂时没有可展示的礼品"/>}
   {catalog&&<Pagination current={page} total={catalog.total} pageSize={catalog.pageSize} showSizeChanger={false} onChange={setPage}/>}
  </>:<div className="points-redemptions">
   {canManage&&<Segmented value={pendingOnly?'PENDING':'ALL'} onChange={value=>{setPendingOnly(value==='PENDING');setRequestPage(1);}} options={[{label:'待审批',value:'PENDING'},{label:'全部申请',value:'ALL'}]}/>}
   {requestsError&&<Alert type="error" showIcon message="申请暂时无法读取" description={requestsError} action={<Button onClick={reload}>重试</Button>}/>}
   {requests?.items.length?requests.items.map(item=><article key={item.id} className="points-redemption"><div><div className="points-redemption-title"><b>{item.giftName}</b><Tag color={statusColor[item.status]}>{statusText[item.status]}</Tag></div><p>{canManage?`${item.memberName} · `:''}{item.cost.toLocaleString()} 积分 · 申请于 {dayjs(item.createdAt).format('YYYY-MM-DD HH:mm')}</p>{item.reviewedAt&&<p>审批于 {dayjs(item.reviewedAt).format('YYYY-MM-DD HH:mm')}{item.reviewerName?` · ${item.reviewerName}`:''}</p>}{item.note&&<p className="points-redemption-note">备注：{item.note}</p>}</div>{canManage&&item.status==='PENDING'&&<Space><Button danger disabled={working} onClick={()=>begin({kind:'REJECT',request:item})}>驳回</Button><Button type="primary" disabled={working} onClick={()=>begin({kind:'APPROVE',request:item})}>通过并扣分</Button></Space>}</article>):!loading&&!requestsError&&<Empty description={canManage&&pendingOnly?'暂无待审批申请':'暂无兑换申请'}/>}
   {requests&&<Pagination current={requestPage} total={requests.total} pageSize={requests.pageSize} showSizeChanger={false} onChange={setRequestPage}/>}
  </div>}
  </Spin>
  {editor&&<GiftEditor gift={editor.gift} brand={brand} onClose={()=>setEditor(undefined)} onSaved={()=>{msg.success(editor.gift?'礼品已更新':'礼品已上架');setEditor(undefined);setPage(1);reload();}}/>}
  <Modal open={!!action} title={action?.kind==='REQUEST'?'确认申请兑换':action?.kind==='APPROVE'?'通过兑换申请':'驳回兑换申请'} confirmLoading={working} cancelButtonProps={{disabled:working}} okButtonProps={{danger:action?.kind==='REJECT'}} okText={action?.kind==='REQUEST'?'提交申请':action?.kind==='APPROVE'?'确认扣分':'确认驳回'} cancelText="取消" onOk={()=>void perform()} onCancel={()=>{if(!working)setAction(undefined);}}>
   {actionError&&<Alert type="error" showIcon message={actionError}/>}
   {action?.kind==='REQUEST'?<p>申请兑换「{action.gift.name}」，所需 {action.gift.cost.toLocaleString()} 积分。审批通过后扣除。</p>:action?<><p>{action.request.memberName} 申请兑换「{action.request.giftName}」，{action.request.cost.toLocaleString()} 积分。{action.kind==='APPROVE'?'确认后扣除积分及 1 件库存。':'驳回后不会扣除积分。'}</p><Input.TextArea aria-label="审批备注" value={note} onChange={e=>setNote(e.target.value)} maxLength={200} rows={3} placeholder={action.kind==='REJECT'?'请填写驳回原因':'审批备注（可选）'} disabled={working}/></>:null}
  </Modal>
 </section>;
}
