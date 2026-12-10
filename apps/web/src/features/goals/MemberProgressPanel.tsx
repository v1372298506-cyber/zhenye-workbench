import {BulkSelect} from '../../shared/components/BulkSelect';
import {readHomeMetric} from '../home/read-home-metric';
import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Card, DatePicker, Form, Input, InputNumber, Modal, Select, Space, Tag, message } from 'antd';
import { BoundedTable as Table } from '../../shared/components/BoundedTable';
import dayjs from 'dayjs';
import { api } from '../../api';
import type { Goal, Summary, User } from '../../types';
import { goalProgress, monthPace, paceLabels } from '../../goal-progress';
import { conversionMetrics, memberGoalState } from '../../member-metrics';
import { CrmDataStatus } from '../../shared/components/CrmDataStatus';
import { NewcomerTag } from '../../shared/components/NewcomerTag';
import { newcomerInfo } from '../../newcomer';
import './personal-goals.css';

const metrics=[{code:'total_customers',name:'录入客户',unit:'人'},{code:'first_dispatch_customers',name:'派单客资',unit:'人'},{code:'gmv',name:'成交金额',unit:'元'}];
type Result={teamId:string;startDate:string;endDate:string;confirmedThrough?:string;rows:Array<{memberId:string;values:Record<string,number>;syncStatus:Summary['syncStatus'];syncedAt:string;warning?:string;bound:boolean}>};
type HistoricalBenchmark={startDate:string;endDate:string;syncStatus:Summary['syncStatus'];warning:string|null;dispatchCustomerValue:number|null};
type HistoricalDispatchValue={month:string;startDate:string;endDate:string;syncStatus:Summary['syncStatus'];warning:string|null;dispatchCustomerValue:number|null;cached?:boolean;cachedAt?:string|null;benchmarks?:{team:HistoricalBenchmark;brand:HistoricalBenchmark;brandName:string}};
type MemberHistoricalDispatchValue=Omit<HistoricalDispatchValue,'month'>&{memberId:string};
type HistoricalDispatchValues={month:string;endDate:string;values:MemberHistoricalDispatchValue[];teamAverage?:HistoricalBenchmark&{memberCount:number;sampleCount:number}};
const fmt=(value:number|undefined)=>value===undefined?'—':value.toLocaleString('zh-CN',{maximumFractionDigits:2});
const today=()=>dayjs(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()));
const memberDate=(value:string|null|undefined)=>value?dayjs(value).format('YYYY-MM-DD'):null;
const memberInPeriod=(member:User,startDate:string,endDate:string)=>{const joined=memberDate(member.joinedAt),left=memberDate(member.leftAt);return !!joined&&joined<=endDate&&(!left||left>=startDate);};

export function MemberProgressPanel({month,teamId,members,goals,onSaved,personal=false,editable=true}:{month:string;teamId:string;members:User[];goals:Goal[];onSaved:()=>Promise<unknown>;personal?:boolean;editable?:boolean}) {
  const [range,setRange]=useState<[string,string]>([`${month}-01`,dayjs(`${month}-01`).endOf('month').format('YYYY-MM-DD')]);
  const [result,setResult]=useState<Result>();const [busy,setBusy]=useState(false);const [error,setError]=useState('');
  const [rateResult,setRateResult]=useState<Result>();const [rateLoading,setRateLoading]=useState(false);const [rateError,setRateError]=useState('');
  const [rateRefresh,setRateRefresh]=useState(0);
  const [historicalValue,setHistoricalValue]=useState<HistoricalDispatchValue>();const [historicalLoading,setHistoricalLoading]=useState(false);
  const [historyReferences,setHistoryReferences]=useState<Partial<Record<'TEAM'|'BRAND',HistoricalBenchmark>>>({});
  const [referenceLoading,setReferenceLoading]=useState<Partial<Record<'TEAM'|'BRAND',boolean>>>({});
  const historyEpoch=useRef(0);
  const [memberHistoricalValues,setMemberHistoricalValues]=useState<Record<string,MemberHistoricalDispatchValue>>({});const [memberHistoricalLoading,setMemberHistoricalLoading]=useState(false);
  const [query,setQuery]=useState('');const [filter,setFilter]=useState('ALL');const [open,setOpen]=useState(false);const [saving,setSaving]=useState(false);
  const [form]=Form.useForm();const [msg,context]=message.useMessage();
  const operators=members.filter(m=>(m.teamId??'')===teamId&&m.active&&m.employmentStatus!=='LEFT'&&m.role!=='SUPER_ADMIN'&&memberInPeriod(m,range[0],range[1]));
  const operatorIds=operators.map(member=>member.id).sort().join(',');
  useEffect(()=>setRange([`${month}-01`,dayjs(`${month}-01`).endOf('month').format('YYYY-MM-DD')]),[month]);
  useEffect(()=>{let live=true;const controller=new AbortController();setBusy(true);setError('');setResult(undefined);setRateResult(undefined);setRateError('');setRateLoading(true);
    readHomeMetric<Result>(`/metrics/member-progress?teamId=${encodeURIComponent(teamId)}&startDate=${range[0]}&endDate=${range[1]}&includeRate=false`,controller.signal).then(value=>{if(live)setResult(value);}).catch(e=>{if(live&&!controller.signal.aborted){setError(e.message);setRateLoading(false);}}).finally(()=>{if(live)setBusy(false);});
    return()=>{live=false;controller.abort();};
  },[teamId,range[0],range[1]]);
  const goalMonth=range[0].slice(0,7);
  useEffect(()=>{historyEpoch.current++;setHistoryReferences({});setReferenceLoading({});setHistoricalValue(undefined);return()=>{historyEpoch.current++;};},[goalMonth,personal,teamId]);
  useEffect(()=>{if(!personal)return;let live=true;const controller=new AbortController();setHistoricalLoading(true);
    readHomeMetric<HistoricalDispatchValue>(`/metrics/historical-dispatch-value?month=${goalMonth}&teamId=${encodeURIComponent(teamId)}`,controller.signal).then(value=>{if(live)setHistoricalValue(value);}).catch(()=>{if(live)setHistoricalValue(undefined);}).finally(()=>{if(live)setHistoricalLoading(false);});
    return()=>{live=false;controller.abort();};
  },[goalMonth,personal,teamId]);
  const loadHistoryReference=async(scope:'TEAM'|'BRAND')=>{const epoch=historyEpoch.current;setReferenceLoading(previous=>({...previous,[scope]:true}));try{const value=await api<HistoricalBenchmark>(`/metrics/historical-dispatch-value?month=${goalMonth}&teamId=${encodeURIComponent(teamId)}&reference=${scope}`);if(epoch===historyEpoch.current)setHistoryReferences(previous=>({...previous,[scope]:value}));}catch{if(epoch===historyEpoch.current)setHistoryReferences(previous=>({...previous,[scope]:{startDate:'',endDate:'',syncStatus:'STALE',warning:'该参考暂时无法读取，可重试；当前成员价值不受影响。',dispatchCustomerValue:null}}));}finally{if(epoch===historyEpoch.current)setReferenceLoading(previous=>({...previous,[scope]:false}));}};
  useEffect(()=>{if(personal){setMemberHistoricalValues({});setMemberHistoricalLoading(false);return;}let live=true;const controller=new AbortController();setMemberHistoricalValues({});setMemberHistoricalLoading(true);setHistoricalLoading(true);
    readHomeMetric<HistoricalDispatchValues>(`/metrics/historical-dispatch-values?month=${goalMonth}&teamId=${encodeURIComponent(teamId)}&memberIds=${encodeURIComponent(operatorIds)}&includeTeamAverage=true`,controller.signal).then(value=>{if(live){setMemberHistoricalValues(Object.fromEntries(value.values.map(item=>[item.memberId,item])));setHistoricalValue(value.teamAverage?{month:goalMonth,...value.teamAverage}:undefined);}}).catch(()=>{if(live){setMemberHistoricalValues({});setHistoricalValue(undefined);}}).finally(()=>{if(live){setMemberHistoricalLoading(false);setHistoricalLoading(false);}});
    return()=>{live=false;controller.abort();};
  },[goalMonth,personal,teamId,operatorIds]);
  const isMonth=range[0]===`${goalMonth}-01`&&range[1]===dayjs(range[0]).endOf('month').format('YYYY-MM-DD');
  const pace=monthPace(goalMonth);
  const current=result?.teamId===teamId&&result.startDate===range[0]&&result.endDate===range[1]?result:undefined;
  const actualEndDate=current?.confirmedThrough??range[1];
  const cutoffNotice=current?.confirmedThrough&&<Alert type="info" showIcon
    message={`CRM 数据截至 ${dayjs(actualEndDate).format('M月D日')}（北京时间），之后的数据待确认。`}/>;
  useEffect(()=>{
    if(!current)return;
    if(!current.rows.length){setRateLoading(false);return;}
    const controller=new AbortController();setRateLoading(true);setRateError('');
    readHomeMetric<Result>(`/metrics/member-progress?teamId=${encodeURIComponent(teamId)}&startDate=${range[0]}&endDate=${actualEndDate}&section=rate`,controller.signal)
      .then(value=>{if(!controller.signal.aborted)setRateResult(value);})
      .catch(()=>{if(!controller.signal.aborted)setRateError('派单率暂时无法读取，请稍后刷新；其他进度不受影响。');})
      .finally(()=>{if(!controller.signal.aborted)setRateLoading(false);});
    return()=>controller.abort();
  },[current,teamId,range[0],actualEndDate,rateRefresh]);
  const rateCurrent=rateResult?.teamId===teamId&&rateResult.startDate===range[0]&&rateResult.endDate===actualEndDate?rateResult:undefined;
  const pendingRates=rateCurrent?.rows.some(row=>row.bound&&(
    row.syncStatus!=='SUCCESS'||row.warning||row.values.first_dispatch_customers===undefined||row.values.rate_total_customers===undefined));
  const rateNotice=rateError||(pendingRates?'部分派单数据待确认。':'');
  const rateFeedback=rateNotice&&<Alert type="warning" showIcon message={rateNotice}
    action={<Button size="small" loading={rateLoading} onClick={()=>setRateRefresh(value=>value+1)}>重试派单指标</Button>}/>;
  const crmDataState=current?{syncStatus:current.rows.some(row=>row.syncStatus!=='SUCCESS')?'STALE' as const:'SUCCESS' as const,syncedAt:current.rows.map(row=>row.syncedAt).sort().at(-1)??new Date().toISOString(),warning:current.rows.some(row=>!row.bound)?'部分成员尚未绑定 CRM 员工ID':current.rows.find(row=>row.warning)?.warning}:undefined;
  const rows=operators.map(member=>{
    const core=current?.rows.find(r=>r.memberId===member.id);
    const rateRow=rateCurrent?.rows.find(r=>r.memberId===member.id);
    const data:Result['rows'][number]|undefined=core?{...core,values:{...core.values,...(rateRow?.bound&&rateRow.syncStatus==='SUCCESS'&&!rateRow.warning&&rateRow.values.first_dispatch_customers!==undefined?{first_dispatch_customers:rateRow.values.first_dispatch_customers,rate_total_customers:rateRow.values.rate_total_customers}:{})}}:undefined;
    const reliable=!!data?.bound&&data.syncStatus==='SUCCESS';
    const goalExcludedForNewHire=isMonth&&memberDate(member.joinedAt)?.slice(0,7)===goalMonth;
    const items=metrics.slice(1).map(metric=>goalProgress(data?.values[metric.code],isMonth&&!goalExcludedForNewHire?goals.find(g=>g.scope==='USER'&&g.userId===member.id&&g.month===goalMonth&&g.metricCode===metric.code)?.target:undefined,pace.percent,reliable));
    const state=!reliable?'UNAVAILABLE':!isMonth?'RANGE':memberGoalState(items);
    return {id:member.id,name:member.name,username:member.username,role:member.role,newcomer:newcomerInfo(member.joinedAt,range[1]),values:data?.values,items,state,reliable,goalExcludedForNewHire,historicalValue:memberHistoricalValues[member.id]};
  });
  const visible=rows.filter(r=>(!query||`${r.name} ${r.username}`.toLowerCase().includes(query.toLowerCase()))&&(filter==='ALL'||r.state===filter));
  const totalValues=current?Object.fromEntries(['total_customers','valid_leads','dispatch_customers','first_dispatch_customers','rate_total_customers','gmv','deal_orders','deal_customers','dispatch_deal_customers'].map(key=>[key,rows.every(r=>r.values?.[key]!==undefined)?rows.reduce((sum,r)=>sum+r.values![key],0):undefined])) as Record<string,number>:undefined;
  const rates=(values:Record<string,number>|undefined)=>{const rate=conversionMetrics(values);return <div className="member-conversion-grid">{[['有效率',rate.validRate,'%'],['派单率',rate.dispatchRate,'%'],['派单成交率',rate.dealRate,'%'],['平均每单金额',rate.orderValue,'元']].map(([label,value,unit])=><span key={String(label)} className={label==='派单率'?'dispatch-emphasis':undefined} title={label==='派单率'?'仅计全生命周期首次派单在所选范围内的客户（含老客）；首次派单数据缺失显示 —。其他派单人数口径不变。':undefined}>{label}<b className={label==='派单率'&&typeof value==='number'?'dispatch-value':undefined}>{typeof value==='number'?`${fmt(Math.round(value*100)/100)} ${unit}`:label==='派单率'&&rateLoading?'读取中':'—'}</b></span>)}</div>;};
  const benchmarkHint=(label:string,benchmark:HistoricalBenchmark|undefined)=>{const personalValue=historicalValue?.dispatchCustomerValue,reference=benchmark?.dispatchCustomerValue;if(historicalLoading)return <span className="dispatch-value-benchmark">{label}读取中</span>;if(personalValue==null||reference==null||historicalValue?.syncStatus!=='SUCCESS'||historicalValue.warning||benchmark?.syncStatus!=='SUCCESS'||benchmark.warning)return <span className="dispatch-value-benchmark">{label} —</span>;const delta=personalValue-reference,rate=reference?Math.abs(delta/reference*100):0;return <span className={`dispatch-value-benchmark ${delta>=0?'above':'below'}`}>{label} ¥ {fmt(reference)} · {delta>=0?'高于':'低于'} {rate.toFixed(0)}%</span>;};
  const historyValueCard=<div className="dispatch-customer-value"><div><span>历史派单客户价值</span><b>{historicalLoading?'读取中':historicalValue?.dispatchCustomerValue==null?'—':`¥ ${fmt(historicalValue.dispatchCustomerValue)}`}</b>{personal&&<div className="dispatch-value-benchmarks">{(['TEAM','BRAND'] as const).map(scope=><div key={scope}><Button size="small" loading={referenceLoading[scope]} onClick={()=>void loadHistoryReference(scope)}>{scope==='TEAM'?'查看本组参考':'查看整体参考'}</Button>{benchmarkHint(scope==='TEAM'?'本组平均':'整体参考平均',historyReferences[scope])}{historyReferences[scope]?.warning&&<small>{historyReferences[scope]?.warning}</small>}</div>)}</div>}</div><small>{historicalValue?.warning??(historicalValue?historicalValue.dispatchCustomerValue===null?'历史派单客户数为 0，暂不计算价值':`截至 ${dayjs(historicalValue.endDate).format('YYYY年M月D日')} · ${historicalValue.cached?'回滚缓存':'按需查询'}`:historicalLoading?'历史价值正在读取':'核心进度加载后读取历史价值')}</small></div>;
  const complete=!!current&&rows.every(r=>r.reliable);
  const targetEligibleOperators=operators.filter(member=>!isMonth||memberDate(member.joinedAt)?.slice(0,7)!==goalMonth);
  const startEdit=(id?:string)=>{if(!editable)return;const ids=id?[id]:targetEligibleOperators.map(m=>m.id);if(!ids.length){msg.info('本月入职成员的实际业绩会计入团队进度，个人目标不纳入团队目标合计');return;}form.setFieldsValue({month:dayjs(`${goalMonth}-01`),targetIds:ids,...Object.fromEntries(metrics.slice(1).map(m=>[m.code,id?goals.find(g=>g.userId===id&&g.month===goalMonth&&g.metricCode===m.code)?.target:undefined]))});setOpen(true);};
  const save=async()=>{
    if(personal)return;
    let values;try{values=await form.validateFields();}catch{return;}
    const metricTargets=metrics.slice(1).filter(m=>values[m.code]!==undefined&&values[m.code]!==null).map(m=>({metricCode:m.code,target:values[m.code]}));
    if(!metricTargets.length){msg.warning('请至少填写一项目标');return;}
    setSaving(true);try{await api('/admin/goals',{method:'POST',body:JSON.stringify({scope:'USER',month:values.month.format('YYYY-MM'),targetIds:values.targetIds,metricTargets})});setOpen(false);msg.success('目标已保存');await onSaved();}catch(e){msg.error(e instanceof Error?e.message:'保存失败');}finally{setSaving(false);}
  };
  if(personal){
    const row=rows[0];const values=row?.reliable?row.values:undefined;
    return <section className="personal-goals">
      <header className="personal-goals-header"><div><span className="personal-goals-eyebrow">把目标变成今天的进步</span><h2>我的目标与进度 <NewcomerTag value={row?.newcomer}/></h2><p>{isMonth?`${goalMonth.replace('-','年')}月 · 已过 ${pace.elapsed} / ${pace.days} 天`:'按所选日期查看实际表现，不与整月目标比较'}</p></div><div className="personal-goals-pace"><span>{isMonth?'本月时间进度':'当前统计周期'}</span><strong>{isMonth?`${Math.round(pace.percent)}%`:`${range[0]} — ${range[1]}`}</strong></div></header>
      <div className="personal-goals-toolbar"><Space><Button onClick={()=>setRange([`${month}-01`,dayjs(`${month}-01`).endOf('month').format('YYYY-MM-DD')])}>整月</Button><Button onClick={()=>setRange([today().format('YYYY-MM-DD'),today().format('YYYY-MM-DD')])}>今天</Button><Button onClick={()=>setRange([today().subtract(1,'day').format('YYYY-MM-DD'),today().subtract(1,'day').format('YYYY-MM-DD')])}>昨天</Button><DatePicker.RangePicker allowClear={false} value={[dayjs(range[0]),dayjs(range[1])]} format="MM月DD日" onChange={v=>v?.[0]&&v[1]&&setRange([v[0].format('YYYY-MM-DD'),v[1].format('YYYY-MM-DD')])}/></Space><span>目标由组长 / 超管设置</span></div>
      {error&&<Alert type="error" message="数据加载失败，请重新选择日期重试"/>}
      <CrmDataStatus data={crmDataState ? {...crmDataState,source:'CRM_GATEWAY'} : undefined}/>
      {!busy&&current&&!row?.reliable&&<Alert type="warning" message="本人 CRM 数据暂不可用，请检查员工绑定或稍后重试"/>}
      {cutoffNotice}
      {rateFeedback}
      <div className="personal-target-grid">{metrics.slice(1).map((m,i)=>{const item=row?.items[i];const state=item?.state??'UNAVAILABLE';const percent=row?.reliable?item?.percent:undefined;return <article className={`personal-target-card ${m.code==='gmv'?'is-money':m.code==='first_dispatch_customers'?'dispatch-emphasis':''}`} key={m.code}><div className="personal-target-top"><span>{m.name}</span><Tag color={isMonth?paceLabels[state].color:'default'}>{busy?'加载中':isMonth?paceLabels[state].label:'所选时段实际'}</Tag></div><div className={`personal-target-number ${m.code==='first_dispatch_customers'&&values?.[m.code]!=null?'dispatch-value':''}`}>{fmt(values?.[m.code])}<small>{m.unit}</small></div><div className="personal-target-caption">{isMonth?`月目标 ${fmt(item?.target)} ${m.unit}`:'实际完成数量'}<b>{percent===undefined?'':`${percent.toFixed(1)}%`}</b></div>{isMonth&&<><div className="personal-target-track"><span style={{width:`${Math.min(100,percent??0)}%`}}/>{item?.target!==undefined&&<i style={{left:`${pace.percent}%`}}/>}</div><p>{item?.target===undefined?'尚未设置目标，请联系组长':values?.[m.code]===undefined?'等待 CRM 数据同步':values[m.code]>=item.target?'已完成本月目标，继续保持':`距目标还差 ${fmt(Math.max(0,item.target-values[m.code]))} ${m.unit}`}</p></>}</article>;})}</div>
      <div className="personal-conversion-strip"><div className="personal-entry-count"><span>录入客户</span><strong>{fmt(values?.total_customers)}<small>人</small></strong><small>仅统计实际，不设目标</small></div>{rates(values)}</div>{historyValueCard}
      <details className="personal-goals-help"><summary>统计口径与进度说明</summary><p>{range[0]} 至 {range[1]}，仅展示本人数据。进度条竖线表示北京时间的月进度，日期区间不按月目标折算。</p><p>有效率＝有效 / 录入；派单率＝所选范围首次派单的去重客户数（含老客） / 同范围建档客户数。派单成交率＝本期派单且本期成交人数 / 本期派单人数。平均每单金额＝成交金额 / 成交单量。历史派单客户价值＝所选月开始日前的历史成交金额 ÷ 历史派单客户数，不包含所选月当期数据。分母为零时显示 —。</p></details>
    </section>;
  }
  return <>{context}
    <Card className="member-goals-overview">
      <div className="member-goals-heading"><div><span className="goal-section-kicker">TEAM TARGET OVERVIEW</span><h3>团队目标总览 <small>{operators.length} 人</small></h3><p>{isMonth?'整月实际 / 月目标，按北京时间判断进度。当月入职成员的实际业绩会计入，个人目标不纳入团队目标合计。':'当前展示所选日期的实际数据，不与整月目标比较。'}</p></div>{editable&&<Button type="primary" onClick={()=>startEdit()} disabled={!targetEligibleOperators.length}>设置组员目标</Button>}</div>
      <div className="member-period-toolbar"><Space wrap><Button onClick={()=>setRange([`${month}-01`,dayjs(`${month}-01`).endOf('month').format('YYYY-MM-DD')])}>所选月份</Button><Button onClick={()=>setRange([today().format('YYYY-MM-DD'),today().format('YYYY-MM-DD')])}>今天</Button><Button onClick={()=>setRange([today().subtract(1,'day').format('YYYY-MM-DD'),today().subtract(1,'day').format('YYYY-MM-DD')])}>昨天</Button><DatePicker.RangePicker allowClear={false} format="YYYY年MM月DD日" value={[dayjs(range[0]),dayjs(range[1])]} onChange={v=>{if(v?.[0]&&v[1])setRange([v[0].format('YYYY-MM-DD'),v[1].format('YYYY-MM-DD')]);}}/></Space><Space><Input allowClear placeholder="搜索组员 / 账号" value={query} onChange={e=>setQuery(e.target.value)}/><Select style={{width:130}} value={filter} onChange={setFilter} options={[{value:'ALL',label:'全部组员'},{value:'BEHIND',label:'存在落后'},{value:'UNSET',label:'目标未齐'},{value:'DONE',label:'全部达标'},{value:'UNAVAILABLE',label:'数据待核验'}]}/></Space></div>
      <div className="member-range-totals">{metrics.map(m=><div key={m.code} className={m.code==='first_dispatch_customers'?'dispatch-emphasis':undefined}><span>团队合计 · {m.name}</span><b className={m.code==='first_dispatch_customers'&&current?'dispatch-value':undefined}>{fmt(current&&rows.every(r=>r.values?.[m.code]!==undefined)?rows.reduce((sum,r)=>sum+r.values![m.code],0):undefined)} <small>{m.unit}</small></b></div>)}</div>
      <p className="goal-board-note">{range[0]} 至 {range[1]} · 仅汇总当前在职且启用成员的实际业绩，不随搜索筛选变化。录入客户仅展示实际数量。{isMonth&&rows.some(row=>row.goalExcludedForNewHire)?' 本月入职成员的客资与成交已计入，个人目标不纳入团队目标合计。':''}{!complete&&current?' 部分成员未绑定或数据异常，合计尚不完整。':''}</p>
      <CrmDataStatus data={crmDataState ? {...crmDataState,source:'CRM_GATEWAY'} : undefined}/>
      {cutoffNotice}
      {rates(totalValues)}
      {rateFeedback}
      {historyValueCard}
      <p className="goal-board-note">有效率＝有效/录入；派单率＝所选范围首次派单的去重客户数（含老客）/同范围建档客户数；派单成交率＝本期实际派单且本期成交人数/本期实际派单人数。平均每单金额＝本期成交金额/成交单量。历史派单客户价值＝所选月开始日前的历史成交金额÷历史派单客户数，不包含当期数据。分母为零显示 —。</p>
    </Card>
    <Card className="member-goals-panel">
      <div className="member-goals-heading member-progress-heading"><div><span className="goal-section-kicker">MEMBER PROGRESS</span><h3>组员与组长目标进度 <small>{operators.length} 人</small></h3><p>按目标完成率排序，优先查看需要帮助的成员；本月入职成员标记为不纳入目标。</p></div></div>
      {error&&<Alert type="error" showIcon message={`数据加载失败：${error}`}/>}
      <div className="mobile-member-progress-list">{visible.map((row)=>{const dispatch=row.items[0],gmv=row.items[1],history=row.historicalValue;return <article key={row.id} className={`mobile-member-progress-card ${row.state.toLowerCase()}`}><header><div><b>{row.name} <NewcomerTag value={row.newcomer}/></b><small>{row.role==='MANAGER'?'组长 · ':''}{row.username}</small></div><Tag color={row.goalExcludedForNewHire?'purple':row.state==='BEHIND'?'red':row.state==='DONE'?'green':'default'}>{row.goalExcludedForNewHire?'本月入职 · 不纳入目标':row.state==='RANGE'?'所选时段实际':row.state==='UNSET'?'目标未齐':paceLabels[row.state as keyof typeof paceLabels].label}</Tag></header><div className="mobile-member-progress-metrics"><span>录入客户<b>{fmt(row.values?.total_customers)}</b></span>{[["派单客资",dispatch],["成交金额",gmv]].map(([label,item])=>{const progress=item as typeof dispatch;return <span key={String(label)} className={label==='派单客资'?'dispatch-emphasis':undefined}>{String(label)}<b className={label==='派单客资'&&progress?.current!=null?'dispatch-value':undefined}>{fmt(progress?.current)}{isMonth&&<small> / {fmt(progress?.target)}</small>}</b>{isMonth&&<small>{progress?.percent===undefined?'—':`${progress.percent.toFixed(1)}%`} · {paceLabels[progress.state].label}</small>}</span>})}<span>历史派单客户价值<b>{memberHistoricalLoading?'读取中':history?.dispatchCustomerValue==null?'—':`¥ ${fmt(history.dispatchCustomerValue)}`}</b><small>{history?.warning??(history?history.dispatchCustomerValue===null?'历史派单客户数为 0':`截至 ${dayjs(history.endDate).format('M月D日')} · ${history.cached?'已缓存':'已生成'}`:'历史快照正在生成')}</small></span></div>{rates(row.values)}{editable&&!personal&&!row.goalExcludedForNewHire&&<Button block onClick={()=>startEdit(row.id)}>设置此成员目标</Button>}</article>;})}</div>
      <Table rowKey="id" className="member-progress-table" tableLayout="fixed" loading={busy} dataSource={visible} pagination={{pageSize:10,hideOnSinglePage:true}} scroll={{y:'min(800px, 80vh)'}} columns={[
      {title:'组员 / 录入客户',width:'16%',sorter:(a,b)=>(a.values?.total_customers??-1)-(b.values?.total_customers??-1),render:(_,r)=><div className="goal-member"><div><b>{r.name} {r.role==='MANAGER'&&<Tag color="purple">组长</Tag>} <NewcomerTag value={r.newcomer}/></b><small>{r.username}</small><small>录入客户 <strong>{fmt(r.values?.total_customers)}</strong> 人</small><Tag color={r.goalExcludedForNewHire?'purple':r.state==='BEHIND'?'red':r.state==='DONE'?'green':'default'}>{r.goalExcludedForNewHire?'本月入职 · 不纳入目标':r.state==='RANGE'?'所选时段实际':r.state==='UNSET'?'目标未齐':paceLabels[r.state as keyof typeof paceLabels].label}</Tag>{editable&&!personal&&!r.goalExcludedForNewHire&&<Button size="small" onClick={()=>startEdit(r.id)}>设置目标</Button>}</div></div>},
      ...metrics.slice(1).map((m,i)=>({title:`${m.name} · ${m.unit}`,className:m.code==='first_dispatch_customers'?'dispatch-column':undefined,width:'14%',sorter:(a:typeof rows[number],b:typeof rows[number])=>isMonth?(a.items[i].percent??-1)-(b.items[i].percent??-1):(a.values?.[m.code]??-1)-(b.values?.[m.code]??-1),render:(_:unknown,r:typeof rows[number])=>{const item=r.items[i];return <div className="goal-member-metric"><div><b className={m.code==='first_dispatch_customers'&&item.current!=null?'dispatch-value':undefined}>{fmt(item.current)}{isMonth&&<small> / {fmt(item.target)}</small>}</b>{isMonth&&<strong>{item.percent===undefined?'—':`${item.percent.toFixed(1)}%`}</strong>}</div>{isMonth&&<><div className="goal-pace-track"><span style={{width:`${Math.min(100,item.percent??0)}%`,background:item.state==='BEHIND'?'#dd716d':'#7361e8'}}/>{item.target!==undefined&&<i style={{left:`${pace.percent}%`}}/>}</div><span className={`goal-cell-status ${item.state.toLowerCase()}`}>{paceLabels[item.state].label}</span></>}</div>;}})),
      {title:'历史派单客户价值 · 元',width:'15%',render:(_,r)=>{const value=r.historicalValue;return <div className="goal-member-history-value"><b>{memberHistoricalLoading?'读取中':value?.dispatchCustomerValue==null?'—':`¥ ${fmt(value.dispatchCustomerValue)}`}</b><small>{value?.warning??(value?value.dispatchCustomerValue===null?'历史派单客户数为 0':`截至 ${dayjs(value.endDate).format('M月D日')} · ${value.cached?'已缓存':'已生成'}`:'历史快照正在生成')}</small></div>;}},
      {title:'转化与客单',width:'27%',render:(_,r)=>rates(r.values)},
    ]}/>

    </Card>
    {editable&&<Modal title="设置组员月目标" open={open} confirmLoading={saving} onCancel={()=>setOpen(false)} onOk={save} okText="保存目标"><Form form={form} layout="vertical"><Form.Item name="month" label="目标月份" rules={[{required:true}]}><DatePicker picker="month" format="YYYY年MM月"/></Form.Item><Form.Item name="targetIds" label="选择组员（可多选）" rules={[{required:true}]}><BulkSelect options={operators.map(m=>({value:m.id,label:m.name}))}/></Form.Item>{metrics.slice(1).map(m=><Form.Item key={m.code} name={m.code} label={`${m.name}目标（${m.unit}）`}><InputNumber min={0} precision={m.code==='gmv'?2:0} style={{width:'100%'}} placeholder="留空则保留原目标"/></Form.Item>)}<p>批量设置时，每位选中组员使用相同目标值；留空的指标保持不变。</p></Form></Modal>}
  </>;
}
