import {RefreshDataButton} from '../../shared/components/RefreshDataButton';
import {lazy,Suspense,useEffect,useRef,useState} from 'react';
import {Alert,Button,DatePicker,Drawer,Empty,Form,Input,InputNumber,Modal,Pagination,Segmented,Select,Space,Spin,Tag,message} from 'antd';
import {GiftOutlined,NotificationOutlined,PlusOutlined,ReloadOutlined,TrophyOutlined} from '@ant-design/icons';
import dayjs from 'dayjs';
import {api} from '../../api';
import type {User} from '../../types';
import type {PointBrand,PointsOverview,PointsLedger} from './types';
import {PointsPolicy,type PolicySection} from './PointsPolicy';
import './points.css';
import {pointRequestKey} from './request-key';
const PointsShop=lazy(()=>import('../points-shop/PointsShop').then(module=>({default:module.PointsShop})));
const labels={ADD:'加分',DEDUCT:'扣分',REDEEM:'兑换'};
const failure=(error:unknown)=>error instanceof Error?error.message:'暂时无法完成，请重试。';
export function PointsCenter({user}:{user:User}){
 const [open,setOpen]=useState(false),[brand,setBrand]=useState<PointBrand>('ZHENYAN');
 const [overview,setOverview]=useState<PointsOverview>(),[ledger,setLedger]=useState<PointsLedger>();
 const [rankPage,setRankPage]=useState(1),[ledgerPage,setLedgerPage]=useState(1),[ledgerMember,setLedgerMember]=useState<string>();
 const [view,setView]=useState<'RANK'|'LEDGER'|'SHOP'>('RANK'),[loading,setLoading]=useState(false),[error,setError]=useState(''),[ledgerError,setLedgerError]=useState('');
 const [refresh,setRefresh]=useState(0),[editing,setEditing]=useState(false),[saving,setSaving]=useState(false),[saveError,setSaveError]=useState('');
 const [policySection,setPolicySection]=useState<PolicySection>();
 const [form]=Form.useForm();const [msg,context]=message.useMessage();
 const pending=useRef(false),requestKey=useRef(''),submitted=useRef<Record<string,unknown>|null>(null);
 const globalAdmin=user.role==='SUPER_ADMIN',identity=`${user.id}:${user.role}:${user.teamId}`;
 useEffect(()=>{setOpen(false);setOverview(undefined);setLedger(undefined);setLedgerMember(undefined);setEditing(false);setPolicySection(undefined);},[identity]);
 useEffect(()=>{
  if(!open)return;
  const controller=new AbortController();setLoading(true);setError('');setLedgerError('');
  const scope=globalAdmin?`brand=${brand}&`:'';
  const readOverview=api<PointsOverview>(`/points?${scope}page=${rankPage}`,{signal:controller.signal}).then(value=>{if(!controller.signal.aborted)setOverview(value);}).catch(e=>{if(!controller.signal.aborted)setError(failure(e));});
  const readLedger=api<PointsLedger>(`/points/ledger?${scope}page=${ledgerPage}${ledgerMember?`&memberId=${encodeURIComponent(ledgerMember)}`:''}`,{signal:controller.signal}).then(value=>{if(!controller.signal.aborted)setLedger(value);}).catch(e=>{if(!controller.signal.aborted)setLedgerError(failure(e));});
  void Promise.allSettled([readOverview,readLedger]).then(()=>{if(!controller.signal.aborted)setLoading(false);});
  return()=>controller.abort();
 },[open,identity,brand,rankPage,ledgerPage,ledgerMember,refresh]);
 const changeBrand=(value:PointBrand)=>{setBrand(value);setRankPage(1);setLedgerPage(1);setLedgerMember(undefined);setOverview(undefined);setLedger(undefined);setError('');setLedgerError('');setPolicySection(undefined);};
 const startEntry=()=>{requestKey.current=pointRequestKey();submitted.current=null;setSaveError('');form.resetFields();form.setFieldsValue({kind:'ADD',businessDate:dayjs()});setEditing(true);};
 const submit=async()=>{
  if(pending.current||!overview)return;
  pending.current=true;
  try{
   const values=submitted.current??await form.validateFields();
   const payload=submitted.current??{brand:overview.brand,...values,businessDate:values.businessDate.format('YYYY-MM-DD'),requestKey:requestKey.current};
   submitted.current=payload;setSaving(true);setSaveError('');
   await api('/points/entries',{method:'POST',body:JSON.stringify(payload)});
   setEditing(false);submitted.current=null;msg.success('积分已登记，明细已保存');setLedgerPage(1);setRefresh(v=>v+1);
  }catch(e){
   const status=(e as {status?:number}).status;
   if(status&&status>=400&&status<500){submitted.current=null;requestKey.current=pointRequestKey();}
   if(!(e as {errorFields?:unknown}).errorFields)setSaveError(`${failure(e)} 若未确认保存结果，请直接重试本次登记，系统会防止重复记账。`);
  }finally{pending.current=false;setSaving(false);}
 };
 const canManage=overview?.canManage===true,policyAvailable=overview?.brand==='ZHENYAN';
 return <>{context}<Button type="text" className="points-entry" icon={<GiftOutlined/>} aria-label="打开积分中心" title="积分中心" onClick={()=>setOpen(true)}><span>积分</span></Button>
  <Drawer title="积分中心" placement="right" width="min(1100px, 100vw)" open={open} onClose={()=>{setOpen(false);setPolicySection(undefined);}} className="points-drawer" destroyOnHidden>
   <div className="points-toolbar"><div><h2>每一份努力，都有记录</h2><p>本品牌独立记账 · 排名按当前可用积分 · 每页 10 人</p></div><Space wrap>{globalAdmin&&<Segmented aria-label="选择积分品牌" value={brand} onChange={v=>changeBrand(v as PointBrand)} options={[{label:'帧颜',value:'ZHENYAN'},{label:'野美',value:'YEMEI'}]}/>}<RefreshDataButton aria-label="刷新积分" icon={<ReloadOutlined/>} loading={loading} onClick={()=>setRefresh(v=>v+1)}>刷新</RefreshDataButton>{canManage&&<Button type="primary" icon={<PlusOutlined/>} onClick={startEntry}>登记积分</Button>}</Space></div>
   {error&&<Alert type="error" showIcon message="积分暂时无法读取" description={error} action={<Button onClick={()=>setRefresh(v=>v+1)}>重试</Button>}/>}
   <Spin spinning={loading&&!overview}>
    {overview&&<><section className="points-summary"><div><span>{globalAdmin?'当前范围':'我的可用积分'}</span><strong>{globalAdmin?overview.total.toLocaleString():overview.me?.balance.toLocaleString()??'—'}<small>{globalAdmin?'位员工':'分'}</small></strong></div><div><span>{globalAdmin?'管理方式':'我的排名'}</span><b>{globalAdmin?'加分 / 扣分 / 兑换':overview.me?`第 ${overview.me.rank} 名`:'尚未进入在职名单'}</b><p>{canManage?'可登记本范围员工积分，所有操作永久留痕。':'积分变动请联系管理员；可查看自己的每一笔记录。'}</p></div></section>
    {policyAvailable&&<div className="points-policy-notice"><strong><NotificationOutlined/> Q4 积分政策与兑换说明</strong><Button onClick={()=>setPolicySection('training')}>查看规则</Button></div>}
    <div className="points-tabs"><Segmented value={view} onChange={v=>setView(v as typeof view)} options={[{label:'积分排名',value:'RANK'},{label:canManage?'积分明细':'我的明细',value:'LEDGER'},{label:'积分商城',value:'SHOP'}]}/></div>
    {view==='RANK'?<section className="points-panel"><header><h3><TrophyOutlined/> {rankPage===1?'积分榜 · 前 10 名':'积分榜'}</h3><span>共 {overview.total} 位在职员工</span></header>{overview.ranking.length?<div className="points-ranking">{overview.ranking.map(row=><div className={`points-rank-row ${row.memberId===user.id?'is-me':''}`} key={row.memberId}><span className={`points-position top-${row.rank}`}>{row.rank}</span><div className="points-person"><b>{row.name}{row.memberId===user.id&&<Tag color="purple">我</Tag>}</b><small>{row.teamName}</small></div><strong>{row.balance.toLocaleString()}<small>分</small></strong>{canManage&&<Button type="link" onClick={()=>{setLedgerMember(row.memberId);setLedgerPage(1);setLedger(undefined);setView('LEDGER');}}>明细</Button>}</div>)}</div>:<Empty description="当前范围暂无在职员工"/>}<Pagination current={rankPage} total={overview.total} pageSize={10} showSizeChanger={false} onChange={setRankPage}/></section>:
    view==='LEDGER'?<section className="points-panel"><header><h3>{canManage?'积分明细':'我的积分明细'}</h3>{canManage&&<Select aria-label="筛选积分员工" allowClear showSearch optionFilterProp="label" placeholder="全部员工" value={ledgerMember} options={overview.members?.map(m=>({value:m.id,label:`${m.name} · ${m.teamName}`}))} onChange={value=>{setLedgerMember(value);setLedgerPage(1);setLedger(undefined);}} style={{minWidth:200}}/>}</header>
     {ledgerError&&<Alert type="error" showIcon message="明细暂时无法读取" description={ledgerError} action={<Button onClick={()=>setRefresh(v=>v+1)}>重试</Button>}/>}
     {ledger?.items.length?<div className="points-ledger">{ledger.items.map(item=><article key={item.id}><div className="points-ledger-head"><b>{canManage?`${item.memberName} · `:''}{labels[item.kind]}</b><strong className={item.delta>0?'is-plus':'is-minus'}>{item.delta>0?'+':''}{item.delta}</strong></div><p>{item.reason}</p><div className="points-ledger-meta"><span>业务日期 {item.businessDate}</span><span>登记于 {dayjs(item.createdAt).format('YYYY-MM-DD HH:mm')}</span><span>操作人 {item.actorName}</span><span>变动后 {item.balanceAfter} 分</span></div></article>)}</div>:!ledgerError&&!loading&&<Empty description="暂无积分变动记录"/>}
     <Pagination current={ledgerPage} total={ledger?.total??0} pageSize={10} showSizeChanger={false} onChange={setLedgerPage}/></section>:<Suspense fallback={<Spin/>}><PointsShop key={overview.brand} brand={overview.brand} canManage={canManage} balance={overview.me?.balance??null} onPointsChanged={()=>setRefresh(v=>v+1)} onOpenPolicy={policyAvailable?()=>setPolicySection('redemption'):undefined}/></Suspense>}</>}
   </Spin>
  </Drawer>
  {open&&overview&&policyAvailable&&policySection&&<PointsPolicy key={identity} brand={overview.brand} section={policySection} onClose={()=>setPolicySection(undefined)}/>}
  <Modal title="登记积分" open={editing} confirmLoading={saving} okText={submitted.current?'重试本次登记':'确认登记'} cancelText="取消" onOk={()=>void submit()} onCancel={()=>{if(!saving)setEditing(false);}} cancelButtonProps={{disabled:saving}} destroyOnHidden>
   <p className="points-form-note">兑换会扣减可用积分。请填写原因或兑换内容，保存后会形成不可覆盖的明细。</p>
   {saveError&&<Alert type="error" showIcon message={saveError}/>}<Form form={form} layout="vertical" disabled={saving||!!submitted.current} preserve={false}>
    <Form.Item name="memberId" label="员工" rules={[{required:true,message:'请选择员工'}]}><Select showSearch optionFilterProp="label" placeholder="选择在职员工" options={overview?.members?.map(m=>({value:m.id,label:`${m.name} · 可用 ${m.balance} 分`}))}/></Form.Item>
    <div className="points-form-grid"><Form.Item name="kind" label="操作" rules={[{required:true}]}><Select options={Object.entries(labels).map(([value,label])=>({value,label}))}/></Form.Item><Form.Item name="amount" label="积分数量" rules={[{required:true,message:'请填写正整数积分'}]}><InputNumber min={1} max={1_000_000_000} precision={0} style={{width:'100%'}}/></Form.Item></div>
    <Form.Item name="businessDate" label="业务日期" rules={[{required:true,message:'请选择日期'}]}><DatePicker allowClear={false} format="YYYY年M月D日" disabledDate={d=>d.isAfter(dayjs(),'day')} style={{width:'100%'}}/></Form.Item>
    <Form.Item name="reason" label="原因 / 兑换内容" rules={[{required:true,whitespace:true,message:'请填写原因或兑换内容'}]}><Input.TextArea rows={3} maxLength={300} showCount placeholder="例如：分享优秀案例；兑换学习奖励"/></Form.Item>
   </Form>
  </Modal>
 </>;
}
