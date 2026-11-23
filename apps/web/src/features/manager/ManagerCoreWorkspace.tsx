import {useEffect,useRef,useState} from 'react';
import {RightOutlined} from '@ant-design/icons';
import {Button,DatePicker,Drawer,Empty,Progress,Skeleton,Space,Tag,Typography} from 'antd';
import dayjs from 'dayjs';
import type {ManagerDashboard,ManagerDashboardRecords,ManagementFollowUp,Summary} from '../../types';
import {api} from '../../api';
import {ManagerRecordsPreview} from './ManagerRecordsPreview';
import {ManagerBoardTabs,type ManagerBoardView} from './ManagerBoardTabs';
export {ManagerBoardTabs,type ManagerBoardView} from './ManagerBoardTabs';
import {FeedbackState} from '../../shared/components/FeedbackState';
import {NewcomerTag} from '../../shared/components/NewcomerTag';
import './manager-core-workspace.css';
import './manager-mobile-feed.css';

type View=ManagerBoardView;
type Row=ManagerDashboard['rows'][number];
type Alert=Row['alerts'][number];
type MonthlyMemberMetrics={validLeads:number;dispatchCustomers:number;gmv:number};

function AnimatedMetricNumber({value}:{value:number}){
  const [shown,setShown]=useState(value);
  const previous=useRef<number|undefined>(undefined);
  useEffect(()=>{
    const startValue=previous.current;
    previous.current=value;
    if(startValue===undefined||startValue===value){setShown(value);return;}
    const start=performance.now(),duration=420;
    let frame=0;
    const tick=(now:number)=>{const progress=Math.min(1,(now-start)/duration);const eased=1-Math.pow(1-progress,3);setShown(Math.round(startValue+(value-startValue)*eased));if(progress<1)frame=requestAnimationFrame(tick);};
    frame=requestAnimationFrame(tick);
    return()=>cancelAnimationFrame(frame);
  },[value]);
  return <span className="animated-metric-number">{shown.toLocaleString()}</span>;
}

const light=(row:Row)=>row.light==='GREEN'?{label:'已达标',className:'green'}:row.light==='RED'?{label:'立即处理',className:'red'}:row.light==='YELLOW'?{label:'待跟进',className:'yellow'}:{label:row.dataStatus==='ON_LEAVE'?'休假中':row.dataStatus==='MISSING_REPORT'?'未提交':'待判断',className:'gray'};
const mobileDailyLight=(row:Row)=>!row.crmBound?{label:'待绑定 CRM',className:'gray'}:!row.crmReadable||row.firstDispatchCustomers==null||row.syncStatus!=='SUCCESS'?{label:'数据待同步',className:'gray'}:row.dailyLeadTarget===0||(row.firstDispatchCustomers??-1)>=row.dailyLeadTarget?{label:row.dailyLeadTarget===0?'无需考核':'昨日已完成',className:'green'}:{label:'昨日未完成',className:'red'};
const followUpLabel=(item:ManagementFollowUp)=>item.status==='GREEN'?'已闭环':item.status==='RED'?'已逾期':'跟进中';
const currentValue=(row:Row,item:ManagementFollowUp)=>item.dimension==='ACCOUNT_COUNT'?row.accountCount:item.dimension==='PRIVATE_MESSAGES'?row.privateMessages:row.conversionRate;

export function ManagerCoreWorkspace({view,onView,date,onDateChange,dashboard,records,error,onRetry,allowFollowUps=true,onFollowUp,onAlert,onOpenReports,crmSummary,monthlyByMember,monthlyMonth}:{view:View;onView:(view:View)=>void;date:string;onDateChange:(date:string)=>void;dashboard?:ManagerDashboard;records?:ManagerDashboardRecords;error?:string;onRetry?:()=>void;allowFollowUps?:boolean;onFollowUp:(row:Row)=>void;onAlert:(row:Row,alert:Alert)=>void;onOpenReports:(row?:{memberId:string})=>void;crmSummary?:Summary;monthlyByMember?:Record<string,MonthlyMemberMetrics>;monthlyMonth?:string}){
  const [selected,setSelected]=useState<Row>();
  const [swipedMemberId,setSwipedMemberId]=useState<string>();
  const swipeStart=useRef<{memberId:string;x:number}|undefined>(undefined);
  useEffect(()=>{setSelected(undefined);setSwipedMemberId(undefined);},[date]);
  const [brandReference,setBrandReference]=useState<{benchmark?:{conversionRate:number|null};warning?:string}>();
  const [brandLoading,setBrandLoading]=useState(false);const brandEpoch=useRef(0);
  useEffect(()=>{brandEpoch.current++;setBrandReference(undefined);setBrandLoading(false);return()=>{brandEpoch.current++;};},[date,dashboard]);
  const readBrandReference=async()=>{if(!dashboard?.teamId||brandLoading)return;const epoch=brandEpoch.current;setBrandLoading(true);try{const result=await api<{benchmark:{conversionRate:number|null};warning?:string}>(`/metrics/manager-dashboard/benchmark?date=${date}&teamId=${encodeURIComponent(dashboard.teamId)}`);if(epoch===brandEpoch.current)setBrandReference(result);}catch{if(epoch===brandEpoch.current)setBrandReference({warning:'整体参考暂时无法读取，当前组员数据与已有预警不受影响。'});}finally{if(epoch===brandEpoch.current)setBrandLoading(false);}};
  const referenceRate=brandReference?brandReference.benchmark?.conversionRate:dashboard?.brandBenchmarks?.conversionRate;
  if(view==='MEMBERS'&&!dashboard&&records)return <><Space wrap><ManagerBoardTabs value={view} onChange={onView}/><DatePicker allowClear={false} value={dayjs(date)} disabledDate={value=>value.isAfter(dayjs(),'day')} onChange={value=>value&&onDateChange(value.format('YYYY-MM-DD'))}/></Space><ManagerRecordsPreview records={records} error={error} onRetry={onRetry} onOpenReports={onOpenReports}/></>;
  const rows=dashboard?.rows??[];
  const loading=!dashboard;
  const totals={accounts:rows.reduce((sum,row)=>sum+row.accountCount,0),messages:rows.reduce((sum,row)=>sum+row.privateMessages,0),customers:rows.filter(row=>row.crmReadable).reduce((sum,row)=>sum+row.totalCustomers,0)};
  const crmUnboundCount=rows.filter(row=>!row.crmBound).length;
  const crmUnreadableCount=rows.filter(row=>row.crmBound&&!row.crmReadable).length;
  const priorityRows=[...rows].sort((a,b)=>{
    const rank=(row:Row)=>row.light==='RED'?0:row.light==='YELLOW'?1:row.light==='GRAY'?2:3;
    return rank(a)-rank(b)||(a.reportStatus==='APPROVED'?1:0)-(b.reportStatus==='APPROVED'?1:0)||b.alerts.length-a.alerts.length;
  }).filter(row=>row.light!=='GREEN'||row.reportStatus!=='APPROVED').slice(0,3);
  const crmHealthy=crmSummary?.syncStatus==='SUCCESS';
  const viewCopy=view==='MEMBERS'?'先处理异常，再完成跟进。':view==='TEAM'?'看目标差距，决定今天要推进什么。':'看成交结果，找到下一步重点项目。';
  return <section className="manager-core-workspace">
    <div className="manager-core-toolbar">
      <div className="manager-core-heading"><span>TEAM COMMAND</span><b>团队经营看板</b><Typography.Text type="secondary">{viewCopy}</Typography.Text></div>
      <div className="manager-core-controls"><ManagerBoardTabs value={view} onChange={onView}/>{view==='MEMBERS'&&<Space wrap className="manager-core-filters"><DatePicker allowClear={false} value={dayjs(date)} format="YYYY年MM月DD日" disabledDate={value=>value.isAfter(dayjs(),'day')} onChange={value=>value&&onDateChange(value.format('YYYY-MM-DD'))}/><Tag>团队转化 {dashboard?.teamAverageConversion??0}%</Tag><Button size="small" loading={brandLoading} onClick={()=>void readBrandReference()}>查看整体参考</Button><Tag title={brandReference?.warning}>整体参考 {referenceRate??'—'}%</Tag><Tag color={crmHealthy?'green':'gold'}>{crmHealthy?'CRM 已同步':'CRM 数据待确认'}{crmSummary?.syncedAt?` · ${dayjs(crmSummary.syncedAt).format('HH:mm')}`:''}</Tag></Space>}</div>
    </div>
    {view==='MEMBERS'&&<>
      <div className="manager-core-summary"><div><span>正常运营账号</span><b><AnimatedMetricNumber value={totals.accounts}/><small>个</small></b><em>账号档案实时汇总</em></div><div><span>所选日私信</span><b><AnimatedMetricNumber value={totals.messages}/><small>次</small></b><em>来自组员每日填报</em></div><div><span>CRM 获客</span><b>{crmUnboundCount||crmUnreadableCount?'—':<AnimatedMetricNumber value={totals.customers}/>}<small>人</small></b><em>{crmUnboundCount?`${crmUnboundCount} 人待绑定 CRM 员工 ID，汇总不完整`:crmUnreadableCount?'CRM 数据待确认，汇总不完整':'CRM 实时回流数据'}</em></div><button onClick={()=>onOpenReports()}><span>日报核验</span><b><AnimatedMetricNumber value={rows.filter(row=>row.reportStatus!=='APPROVED').length}/><small>人待处理</small></b><em>进入核验队列 <RightOutlined/></em></button></div>
      {!loading&&priorityRows.length>0&&<div className="manager-priority-strip"><div><span>优先队列</span><b>先完成这 {priorityRows.length} 位成员的闭环</b><small>每处理一项，今日管理清单会自动更新</small></div><div className="manager-priority-actions">{priorityRows.map(row=>{const needsReport=row.reportStatus!=='APPROVED';const active=row.followUps.find(item=>item.status!=='GREEN');return <button key={row.memberId} disabled={!needsReport&&!allowFollowUps} onClick={()=>needsReport?onOpenReports(row):onFollowUp(row)}><i className={light(row).className}/><span>{row.name}</span><em>{needsReport?'核验日报':allowFollowUps?(active?'更新跟进':'处理异常'):'管理跟进未启用'}</em><RightOutlined/></button>;})}</div></div>}
      <div className="manager-list-heading"><div><b>组员经营状态</b><span>共 {rows.length} 名组员，红灯和黄灯优先</span></div><span>点击任意一行查看详情</span></div>
      <div className="manager-member-list" role="list" tabIndex={0}>{error?<FeedbackState kind="error" title="组员经营数据暂时无法读取" detail={error} onRetry={onRetry}/>:loading?<div className="manager-list-loading"><Skeleton active paragraph={{rows:5}}/></div>:rows.length?rows.map(row=>{const status=light(row),active=row.followUps.find(item=>item.status!=='GREEN'),primaryAlert=row.alerts[0];return <div role="button" tabIndex={0} aria-label={`查看${row.name}的经营详情`} key={row.memberId} className={`manager-member-card is-${status.className}`} onClick={()=>setSelected(row)} onKeyDown={event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();setSelected(row);}}}>
        <div className="member-card-heading"><div className={`member-light ${status.className}`}><i/>{status.label}</div><div><b>{row.name} <NewcomerTag value={row.newcomer}/></b><span>在职 {row.daysInRole} 天 · {row.tenureStage}</span></div><span>{row.reportUpdatedAt?`填报 ${dayjs(row.reportUpdatedAt).format('M月D日 HH:mm')}`:'所选日未提交'}</span></div>
        <div className="member-card-metrics has-dispatch"><div><span>账号</span><b>{row.accountCount}</b><small>同阶段 {row.tenureBenchmark?.accountAverage??0}</small></div><div><span>私信</span><b>{row.privateMessages}</b><small>同阶段 {row.tenureBenchmark?.privateMessageAverage??0}</small></div><div className={!row.crmBound?'is-crm-unbound':''}><span>获客</span><b>{row.crmReadable?row.totalCustomers:'—'}</b><small>{!row.crmBound?'待绑定 CRM 员工 ID':!row.crmReadable?'CRM 数据待确认':`同阶段 ${row.tenureBenchmark?.customerAverage??0}`}</small></div><div className="dispatch-emphasis" title="所选日期首次派单的去重客户，包含老客">
          <span>派单客户</span><b className={row.crmReadable&&row.firstDispatchCustomers!=null?'dispatch-value':undefined}>{row.crmReadable?(row.firstDispatchCustomers??'—'):'—'}</b>
          <small>{!row.crmBound?'待绑定 CRM 员工 ID':!row.crmReadable?'CRM 数据待确认':row.firstDispatchCustomers==null?'首次派单待确认':'首次派单'}</small>
        </div><div><span>转化率</span><b>{row.crmReadable&&row.privateMessages?`${row.conversionRate}%`:'—'}</b><small>{row.crmReadable?`同阶段 ${row.tenureBenchmark?.conversionRate??0}%`:!row.crmBound?'待绑定 CRM 员工 ID':'CRM 数据待确认'}</small></div></div>
        <div className="member-card-result"><div>{primaryAlert?<><Tag color={primaryAlert.level==='RED'?'red':'gold'}>{primaryAlert.label}</Tag><span>{primaryAlert.reason}</span></>:<>{row.light==='GREEN'&&row.dataStatus==='COMPLETE'?<><Tag color="green">达标</Tag><span>核心数据达到当前标准</span></>:<><Tag>待确认</Tag><span>{row.onLeave?'休假日不纳入考核':'数据或样本尚未确认，暂不判定达标'}</span></>}</>}</div><div className="member-card-actions">{allowFollowUps&&<Button type={row.light==='RED'?'primary':'default'} disabled={!active&&!row.alerts.length} onClick={event=>{event.stopPropagation();onFollowUp(row);}}>{active?'更新跟进':'建立跟进'}</Button>}<span>查看详情 <RightOutlined/></span></div></div>
      </div>}):<Empty description="所选日期暂无组员数据"/>}</div>
      <div className="mobile-manager-feed" aria-label="逐人经营卡片">
        {error?<FeedbackState kind="error" title="组员经营数据暂时无法读取" detail={error} onRetry={onRetry}/>:loading?<div className="manager-list-loading"><Skeleton active paragraph={{rows:4}}/></div>:rows.length?rows.map(row=>{const status=mobileDailyLight(row),active=row.followUps.find(item=>item.status!=='GREEN'),month=monthlyByMember?.[row.memberId],hasFollowUp=allowFollowUps&&(!!active||row.alerts.length>0),opened=swipedMemberId===row.memberId;const targetText=row.dailyLeadTarget?`${row.firstDispatchCustomers??'—'} / ${row.dailyLeadTarget}`:`${row.firstDispatchCustomers??'—'} 人`;return <div key={row.memberId} className={`mobile-manager-feed-row is-${status.className} ${opened?'is-action-open':''}`}>
          {allowFollowUps&&<div className="mobile-manager-feed-action"><Button type={status.className==='red'?'primary':'default'} danger={status.className==='red'} disabled={!hasFollowUp} onClick={()=>{setSwipedMemberId(undefined);onFollowUp(row);}}>{active?'更新跟进':'建立跟进'}</Button><small>{hasFollowUp?'将异常转为可验收的跟进':'暂无待处理异常'}</small></div>}
          <article className="mobile-manager-feed-card" onTouchStart={event=>{swipeStart.current={memberId:row.memberId,x:event.touches[0]?.clientX??0};}} onTouchEnd={event=>{const start=swipeStart.current;if(!start||start.memberId!==row.memberId)return;const distance=(event.changedTouches[0]?.clientX??start.x)-start.x;if(distance<-54)setSwipedMemberId(row.memberId);if(distance>38)setSwipedMemberId(undefined);swipeStart.current=undefined;}} onClick={()=>{if(!opened)setSelected(row);}}>
            <header><div><span className={`member-light ${status.className}`}><i/>{status.label}</span><b>{row.name} <NewcomerTag value={row.newcomer}/></b><small>在职 {row.daysInRole} 天 · {row.tenureStage}</small></div><span>{row.reportUpdatedAt?`填报 ${dayjs(row.reportUpdatedAt).format('HH:mm')}`:'未提交日报'}</span></header>
            <div className="mobile-manager-feed-hero"><span>{dayjs(date).format('M月D日')}首次派单</span><strong>{targetText}<small>{row.dailyLeadTarget?' 人':' · 新人前两周无目标'}</small></strong><em>{row.dailyLeadTarget?(row.firstDispatchCustomers??-1)>=row.dailyLeadTarget?'已完成昨日派单要求':`还差 ${Math.max(0,row.dailyLeadTarget-(row.firstDispatchCustomers??0))} 人`:'按新人规则暂不设客资要求'}</em></div>
            <div className="mobile-manager-feed-yesterday"><div><span>昨日私信</span><b>{row.privateMessages}<small>次</small></b></div><div className={!row.crmBound?'is-crm-unbound':''}><span>CRM获客</span><b>{row.crmReadable?row.totalCustomers:'—'}<small>{row.crmReadable?'人':!row.crmBound?'待绑定 CRM ID':'待确认'}</small></b></div><div className="dispatch-emphasis"><span>所选日派单</span><b className={row.crmReadable&&row.firstDispatchCustomers!=null?'dispatch-value':undefined}>{row.crmReadable?(row.firstDispatchCustomers??'—'):'—'}<small>{row.crmReadable&&row.firstDispatchCustomers!=null?'人':!row.crmBound?'待绑定 CRM ID':'待确认'}</small></b></div></div>
            <div className="mobile-manager-feed-month"><span>{monthlyMonth?dayjs(`${monthlyMonth}-01`).format('M月'):'本月'}累计</span><div><b>有效客资 {month?.validLeads??'—'} 人</b><b className="dispatch-value">派单 {month?.dispatchCustomers??'—'} 人</b><b>成交 ¥{month?.gmv===undefined?'—':Number(month.gmv).toLocaleString()}</b></div></div>
            <footer>{row.alerts[0]?<><Tag color={row.alerts[0].level==='RED'?'red':'gold'}>{row.alerts[0].label}</Tag><span>{row.alerts[0].reason}</span></>:<><Tag color={status.className==='green'?'green':'default'}>{status.className==='green'?'已通过':'待核验'}</Tag><span>{status.className==='green'?'昨日核心数据已达标':allowFollowUps?'向左滑动可建立跟进':'请联系管理员开通管理跟进'}</span></>}{allowFollowUps&&<em>← 左滑跟进</em>}</footer>
          </article>
        </div>}):<Empty description="所选日期暂无组员数据"/>}
      </div>
      {rows.length>6&&<div className="manager-list-foot">已固定列表高度 · 在区域内滚动查看全部 {rows.length} 人</div>}
      <Drawer width={560} title={selected?<Space>{selected.name}<NewcomerTag value={selected.newcomer}/><span>· 经营详情</span></Space>:''} open={!!selected} onClose={()=>setSelected(undefined)} extra={selected&&<Space><Button onClick={()=>onOpenReports(selected)}>查看日报</Button>{allowFollowUps&&<Button type="primary" disabled={!selected.followUps.some(item=>item.status!=='GREEN')&&!selected.alerts.length} onClick={()=>onFollowUp(selected)}>管理跟进</Button>}</Space>}>
        {selected&&<div className="manager-member-drawer"><div className={`drawer-status ${light(selected).className}`}><i/><div><b>{light(selected).label}</b><span>{selected.reportUpdatedAt?`最后填报 ${dayjs(selected.reportUpdatedAt).format('YYYY年M月D日 HH:mm')}`:'所选日期没有日报，部分指标无法判断'}</span></div></div>
          <div className="drawer-metrics">{[['运营账号',selected.accountCount,'个'],['私信次数',selected.privateMessages,'次'],['CRM获客',selected.crmReadable?selected.totalCustomers:'—',selected.crmReadable?'人':!selected.crmBound?'待绑定 CRM ID':'待确认'],['派单客户',selected.crmReadable?(selected.firstDispatchCustomers??'—'):'—',selected.crmReadable&&selected.firstDispatchCustomers!=null?'人 · 所选日首次派单':!selected.crmBound?'待绑定 CRM ID':'待确认'],['私信转化',selected.crmReadable&&selected.privateMessages?selected.conversionRate:'—',selected.crmReadable?'%':!selected.crmBound?'待绑定 CRM ID':'待确认']].map(([label,value,unit])=><div key={String(label)} className={label==='派单客户'?'dispatch-emphasis':undefined}><span>{label}</span><b className={label==='派单客户'&&typeof value==='number'?'dispatch-value':undefined}>{value}<small>{value==='—'&&String(label)!=='CRM获客'&&String(label)!=='私信转化'?'':unit}</small></b></div>)}</div>
          <section><h4>参考基准</h4><div className="drawer-benchmarks"><div><span>本组转化平均</span><b>{dashboard?.teamAverageConversion??0}%</b></div><div><span>整体参考平均</span><b>{referenceRate??'—'}%</b></div><div><span>{selected.tenureStage}同阶段</span><b>{selected.tenureBenchmark?.conversionRate??0}%</b></div></div></section>
          <section><h4>异常与建议动作</h4>{selected.alerts.length?<div className="drawer-alerts">{selected.alerts.map(alert=>allowFollowUps?<button key={alert.dimension} onClick={()=>onAlert(selected,alert)}><Tag color={alert.level==='RED'?'red':'gold'}>{alert.label}</Tag><div><b>{alert.currentValue} / 标准 {alert.benchmarkValue}</b><span>{alert.reason}</span></div><em>处理 →</em></button>:<div className="drawer-alert-readonly" key={alert.dimension}><Tag color={alert.level==='RED'?'red':'gold'}>{alert.label}</Tag><div><b>{alert.currentValue} / 标准 {alert.benchmarkValue}</b><span>{alert.reason}</span></div></div>)}</div>:<Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前没有需要处理的异常"/>}</section>
          <section><h4>跟进记录</h4>{selected.followUps.length?selected.followUps.map(item=>{const current=currentValue(selected,item),percent=Math.min(100,Math.round(current/Math.max(1,item.targetValue)*100));return <div className="drawer-follow-up" key={item.id}><div><Tag color={item.status==='GREEN'?'green':item.status==='RED'?'red':'gold'}>{followUpLabel(item)}</Tag><b>{current} / {item.targetValue}</b></div><span>{item.note}</span><Progress percent={percent} showInfo={false} strokeColor={item.status==='GREEN'?'#2ca66f':item.status==='RED'?'#dc625f':'#d6a11c'}/><small>截止 {dayjs(item.dueAt).format('M月D日 HH:mm')}</small></div>}):<Typography.Text type="secondary">尚未建立跟进记录</Typography.Text>}</section>
        </div>}
      </Drawer>
    </>}
  </section>;
}
