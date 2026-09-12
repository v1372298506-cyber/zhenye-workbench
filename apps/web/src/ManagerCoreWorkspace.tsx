import {useEffect,useRef,useState,type CSSProperties} from 'react';
import {RightOutlined} from '@ant-design/icons';
import {Button,DatePicker,Drawer,Empty,Progress,Skeleton,Space,Tag,Typography} from 'antd';
import dayjs from 'dayjs';
import type {ManagerDashboard,ManagementFollowUp,Summary} from './types';
import {FeedbackState} from './FeedbackState';
import {NewcomerTag} from './NewcomerTag';
import './manager-core-workspace.css';

export type ManagerBoardView='MEMBERS'|'TEAM'|'SALES';
type View=ManagerBoardView;
type Row=ManagerDashboard['rows'][number];
type Alert=Row['alerts'][number];

const viewTabs:Array<{value:View;label:string}>=[{label:'组员经营',value:'MEMBERS'},{label:'团队目标',value:'TEAM'},{label:'成交分析',value:'SALES'}];

/** Shared-layout tabs without introducing another UI runtime to the workbench. */
export function ManagerBoardTabs({value,onChange,labels='short'}:{value:View;onChange:(value:View)=>void;labels?:'short'|'full'}){
  const activeIndex=viewTabs.findIndex(item=>item.value===value);
  return <div className="manager-board-tabs" style={{'--active-tab':Math.max(0,activeIndex)} as CSSProperties} role="tablist" aria-label="组长看板切换">
    {viewTabs.map(item=><button key={item.value} type="button" role="tab" aria-selected={item.value===value} className={item.value===value?'is-active':''} onClick={()=>onChange(item.value)}>{labels==='full'?item.value==='MEMBERS'?'组员三维看板':item.value==='TEAM'?'团队目标看板':'成交看板':item.label}</button>)}
  </div>;
}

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

const light=(row:Row)=>row.light==='GREEN'?{label:'已达标',className:'green'}:row.light==='RED'?{label:'立即处理',className:'red'}:row.light==='YELLOW'?{label:'待跟进',className:'yellow'}:{label:row.dataStatus==='MISSING_REPORT'?'未提交':'待判断',className:'gray'};
const followUpLabel=(item:ManagementFollowUp)=>item.status==='GREEN'?'已闭环':item.status==='RED'?'已逾期':'跟进中';
const currentValue=(row:Row,item:ManagementFollowUp)=>item.dimension==='ACCOUNT_COUNT'?row.accountCount:item.dimension==='PRIVATE_MESSAGES'?row.privateMessages:row.conversionRate;

export function ManagerCoreWorkspace({view,onView,date,onDateChange,dashboard,error,onRetry,onFollowUp,onAlert,onOpenReports,crmSummary}:{view:View;onView:(view:View)=>void;date:string;onDateChange:(date:string)=>void;dashboard?:ManagerDashboard;error?:string;onRetry?:()=>void;onFollowUp:(row:Row)=>void;onAlert:(row:Row,alert:Alert)=>void;onOpenReports:(row?:Row)=>void;crmSummary?:Summary}){
  const [selected,setSelected]=useState<Row>();
  useEffect(()=>setSelected(undefined),[date]);
  const rows=dashboard?.rows??[];
  const loading=!dashboard;
  const totals={accounts:rows.reduce((sum,row)=>sum+row.accountCount,0),messages:rows.reduce((sum,row)=>sum+row.privateMessages,0),customers:rows.reduce((sum,row)=>sum+row.totalCustomers,0)};
  const priorityRows=[...rows].sort((a,b)=>{
    const rank=(row:Row)=>row.light==='RED'?0:row.light==='YELLOW'?1:row.light==='GRAY'?2:3;
    return rank(a)-rank(b)||(a.reportStatus==='APPROVED'?1:0)-(b.reportStatus==='APPROVED'?1:0)||b.alerts.length-a.alerts.length;
  }).filter(row=>row.light!=='GREEN'||row.reportStatus!=='APPROVED').slice(0,3);
  const crmHealthy=crmSummary?.syncStatus==='SUCCESS';
  const viewCopy=view==='MEMBERS'?'先处理异常，再完成跟进。':view==='TEAM'?'看目标差距，决定今天要推进什么。':'看成交结果，找到下一步重点项目。';
  return <section className="manager-core-workspace">
    <div className="manager-core-toolbar">
      <div className="manager-core-heading"><span>TEAM COMMAND</span><b>团队经营看板</b><Typography.Text type="secondary">{viewCopy}</Typography.Text></div>
      <div className="manager-core-controls"><ManagerBoardTabs value={view} onChange={onView}/>{view==='MEMBERS'&&<Space wrap className="manager-core-filters"><DatePicker allowClear={false} value={dayjs(date)} format="YYYY年MM月DD日" disabledDate={value=>value.isAfter(dayjs(),'day')} onChange={value=>value&&onDateChange(value.format('YYYY-MM-DD'))}/><Tag>团队转化 {dashboard?.teamAverageConversion??0}%</Tag><Tag>{dashboard?.brandBenchmarks?.brand==='YEMEI'?'野美':'帧颜'}大盘 {dashboard?.brandBenchmarks?.conversionRate??0}%</Tag><Tag color={crmHealthy?'green':'gold'}>{crmHealthy?'CRM 已同步':'CRM 数据待确认'}{crmSummary?.syncedAt?` · ${dayjs(crmSummary.syncedAt).format('HH:mm')}`:''}</Tag></Space>}</div>
    </div>
    {view==='MEMBERS'&&<>
      <div className="manager-core-summary"><div><span>正常运营账号</span><b><AnimatedMetricNumber value={totals.accounts}/><small>个</small></b><em>账号档案实时汇总</em></div><div><span>所选日私信</span><b><AnimatedMetricNumber value={totals.messages}/><small>次</small></b><em>来自组员每日填报</em></div><div><span>CRM 获客</span><b><AnimatedMetricNumber value={totals.customers}/><small>人</small></b><em>CRM 实时回流数据</em></div><button onClick={()=>onOpenReports()}><span>日报核验</span><b><AnimatedMetricNumber value={rows.filter(row=>row.reportStatus!=='APPROVED').length}/><small>人待处理</small></b><em>进入核验队列 <RightOutlined/></em></button></div>
      {!loading&&priorityRows.length>0&&<div className="manager-priority-strip"><div><span>优先队列</span><b>先完成这 {priorityRows.length} 位成员的闭环</b><small>每处理一项，今日管理清单会自动更新</small></div><div className="manager-priority-actions">{priorityRows.map(row=>{const needsReport=row.reportStatus!=='APPROVED';const active=row.followUps.find(item=>item.status!=='GREEN');return <button key={row.memberId} onClick={()=>needsReport?onOpenReports(row):onFollowUp(row)}><i className={light(row).className}/><span>{row.name}</span><em>{needsReport?'核验日报':active?'更新跟进':'处理异常'}</em><RightOutlined/></button>;})}</div></div>}
      <div className="manager-list-heading"><div><b>组员经营状态</b><span>共 {rows.length} 名组员，红灯和黄灯优先</span></div><span>点击任意一行查看详情</span></div>
      <div className="manager-member-list" role="list" tabIndex={0}>{error?<FeedbackState kind="error" title="组员经营数据暂时无法读取" detail={error} onRetry={onRetry}/>:loading?<div className="manager-list-loading"><Skeleton active paragraph={{rows:5}}/></div>:rows.length?rows.map(row=>{const status=light(row),active=row.followUps.find(item=>item.status!=='GREEN'),primaryAlert=row.alerts[0];return <div role="button" tabIndex={0} aria-label={`查看${row.name}的经营详情`} key={row.memberId} className={`manager-member-card is-${status.className}`} onClick={()=>setSelected(row)} onKeyDown={event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();setSelected(row);}}}>
        <div className="member-card-heading"><div className={`member-light ${status.className}`}><i/>{status.label}</div><div><b>{row.name} <NewcomerTag value={row.newcomer}/></b><span>在职 {row.daysInRole} 天 · {row.tenureStage}</span></div><span>{row.reportUpdatedAt?`填报 ${dayjs(row.reportUpdatedAt).format('M月D日 HH:mm')}`:'所选日未提交'}</span></div>
        <div className="member-card-metrics"><div><span>账号</span><b>{row.accountCount}</b><small>同阶段 {row.tenureBenchmark?.accountAverage??0}</small></div><div><span>私信</span><b>{row.privateMessages}</b><small>同阶段 {row.tenureBenchmark?.privateMessageAverage??0}</small></div><div><span>获客</span><b>{row.totalCustomers}</b><small>同阶段 {row.tenureBenchmark?.customerAverage??0}</small></div><div><span>转化率</span><b>{row.privateMessages?`${row.conversionRate}%`:'—'}</b><small>同阶段 {row.tenureBenchmark?.conversionRate??0}%</small></div></div>
        <div className="member-card-result"><div>{primaryAlert?<><Tag color={primaryAlert.level==='RED'?'red':'gold'}>{primaryAlert.label}</Tag><span>{primaryAlert.reason}</span></>:<><Tag color="green">达标</Tag><span>核心数据达到当前标准</span></>}</div><div className="member-card-actions"><Button type={row.light==='RED'?'primary':'default'} disabled={!active&&!row.alerts.length} onClick={event=>{event.stopPropagation();onFollowUp(row);}}>{active?'更新跟进':'建立跟进'}</Button><span>查看详情 <RightOutlined/></span></div></div>
      </div>}):<Empty description="所选日期暂无组员数据"/>}</div>
      {rows.length>6&&<div className="manager-list-foot">已固定列表高度 · 在区域内滚动查看全部 {rows.length} 人</div>}
      <Drawer width={560} title={selected?<Space>{selected.name}<NewcomerTag value={selected.newcomer}/><span>· 经营详情</span></Space>:''} open={!!selected} onClose={()=>setSelected(undefined)} extra={selected&&<Space><Button onClick={()=>onOpenReports(selected)}>查看日报</Button><Button type="primary" disabled={!selected.followUps.some(item=>item.status!=='GREEN')&&!selected.alerts.length} onClick={()=>onFollowUp(selected)}>管理跟进</Button></Space>}>
        {selected&&<div className="manager-member-drawer"><div className={`drawer-status ${light(selected).className}`}><i/><div><b>{light(selected).label}</b><span>{selected.reportUpdatedAt?`最后填报 ${dayjs(selected.reportUpdatedAt).format('YYYY年M月D日 HH:mm')}`:'所选日期没有日报，部分指标无法判断'}</span></div></div>
          <div className="drawer-metrics">{[['运营账号',selected.accountCount,'个'],['私信次数',selected.privateMessages,'次'],['CRM获客',selected.totalCustomers,'人'],['私信转化',selected.privateMessages?selected.conversionRate:'—','%']].map(([label,value,unit])=><div key={String(label)}><span>{label}</span><b>{value}<small>{value==='—'?'':unit}</small></b></div>)}</div>
          <section><h4>参考基准</h4><div className="drawer-benchmarks"><div><span>本组转化平均</span><b>{dashboard?.teamAverageConversion??0}%</b></div><div><span>{dashboard?.brandBenchmarks?.brand==='YEMEI'?'野美':'帧颜'}大盘平均</span><b>{dashboard?.brandBenchmarks?.conversionRate??0}%</b></div><div><span>{selected.tenureStage}同阶段</span><b>{selected.tenureBenchmark?.conversionRate??0}%</b></div></div></section>
          <section><h4>异常与建议动作</h4>{selected.alerts.length?<div className="drawer-alerts">{selected.alerts.map(alert=><button key={alert.dimension} onClick={()=>onAlert(selected,alert)}><Tag color={alert.level==='RED'?'red':'gold'}>{alert.label}</Tag><div><b>{alert.currentValue} / 标准 {alert.benchmarkValue}</b><span>{alert.reason}</span></div><em>处理 →</em></button>)}</div>:<Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前没有需要处理的异常"/>}</section>
          <section><h4>跟进记录</h4>{selected.followUps.length?selected.followUps.map(item=>{const current=currentValue(selected,item),percent=Math.min(100,Math.round(current/Math.max(1,item.targetValue)*100));return <div className="drawer-follow-up" key={item.id}><div><Tag color={item.status==='GREEN'?'green':item.status==='RED'?'red':'gold'}>{followUpLabel(item)}</Tag><b>{current} / {item.targetValue}</b></div><span>{item.note}</span><Progress percent={percent} showInfo={false} strokeColor={item.status==='GREEN'?'#2ca66f':item.status==='RED'?'#dc625f':'#d6a11c'}/><small>截止 {dayjs(item.dueAt).format('M月D日 HH:mm')}</small></div>}):<Typography.Text type="secondary">尚未建立跟进记录</Typography.Text>}</section>
        </div>}
      </Drawer>
    </>}
  </section>;
}
