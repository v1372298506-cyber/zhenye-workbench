import {useEffect,useMemo,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {Button,Progress,Skeleton,Tag} from 'antd';
import {CloseOutlined} from '@ant-design/icons';
import dayjs from 'dayjs';
import {readHomeMetric} from '../home/read-home-metric';
import {NewcomerTag} from '../../shared/components/NewcomerTag';
import {newcomerInfo} from '../../newcomer';
import type {AdminYesterdayBriefing,Goal,ManagerDashboard,NewcomerStatus,Summary,User,YesterdayLeadCompletion} from '../../types';
import './mobile-daily-briefing.css';

type MonthlyValues={firstDispatchCustomers?:number;validLeads:number;dispatchCustomers:number;gmv:number};
type PersonalYesterday={date:string;privateMessages:number|null;totalCustomers:number|null;validLeads:number|null;firstDispatchCustomers?:number|null;dispatchCustomers:number|null;dailyLeadTarget:number;syncStatus:Summary['syncStatus'];warning:string|null};
type AcquisitionDirection={name:'三大项'|'微整注射'|'其他';dispatchCustomers:number;share:number;details:Array<{name:string;dispatchCustomers:number;share:number}>};
type DirectionResult={month:string;asOf:string;memberId:string;syncStatus:'SUCCESS'|'STALE';warning:string|null;newCustomerDispatchCustomers:number|null;totalDispatchCustomers:number|null;directions:AcquisitionDirection[]};
type BriefingCard={id:string;name:string;newcomer:NewcomerStatus;tone:'green'|'red'|'gray';status:string;date:string;dailyActual:number|null;dailyTarget:number;privateMessages:number|null;totalCustomers:number|null;dispatchCustomers:number|null;monthValid:number|null;monthValidTarget:number;monthGmv:number|null;monthGmvTarget:number;consecutiveMissedDays?:number|null;warning?:string|null};

const beijingDate=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const goalTarget=(goals:Goal[],userId:string,month:string,metricCode:string)=>Number(goals.find(goal=>goal.scope==='USER'&&goal.userId===userId&&goal.month===month&&goal.metricCode===metricCode)?.target??0);
const completion=(actual:number|null,target:number)=>target>0&&actual!==null?Math.max(0,Math.round(actual/target*100)):null;
const expectedMonthProgress=(month:string)=>{const today=beijingDate(),current=today.slice(0,7);if(month<current)return 100;if(month>current)return 0;const cutoff=dayjs(today).subtract(1,'day');if(cutoff.format('YYYY-MM')!==month)return 0;const [year,value]=month.split('-').map(Number);return cutoff.date()/new Date(Date.UTC(year,value,0)).getUTCDate()*100;};
const progressBehind=(actual:number|null,target:number,month:string)=>{const percent=completion(actual,target);return percent!==null&&percent<expectedMonthProgress(month)-5;};
const teamGoalTarget=(goals:Goal[],teamId:string|null,month:string,metricCode:string,fallback:number)=>Number(goals.find(goal=>goal.scope==='TEAM'&&goal.teamId===teamId&&goal.month===month&&goal.metricCode===metricCode)?.target??fallback);
const dayBriefingEvent='zhenye:open-daily-briefing';
const isAdminRole=(role:User['role'])=>role==='SUPER_ADMIN'||role==='ZHENYAN_ADMIN'||role==='YEMEI_ADMIN';

export function MobileDailyBriefing({user,month,goals,members=[],dashboard,dashboardError,monthlyByMember:providedMonthly,monthlyLoading=false,leadCompletion,teamSummary,automaticEnabled=true}:{user:User;month:string;goals:Goal[];members?:User[];dashboard?:ManagerDashboard;dashboardError?:string;monthlyByMember?:Record<string,MonthlyValues>;monthlyLoading?:boolean;leadCompletion?:YesterdayLeadCompletion;teamSummary?:Summary;automaticEnabled?:boolean}){
  const [mobile,setMobile]=useState(false);
  const [dismissed,setDismissed]=useState(false);
  const [manualOpen,setManualOpen]=useState(false);
  const [loadedDashboard,setLoadedDashboard]=useState<ManagerDashboard>();
  const [loadedDashboardError,setLoadedDashboardError]=useState('');
  const [loadedLeadCompletion,setLoadedLeadCompletion]=useState<YesterdayLeadCompletion>();
  const [personal,setPersonal]=useState<PersonalYesterday>();
  const [personalError,setPersonalError]=useState('');
  const [queriedMonthly,setQueriedMonthly]=useState<{key:string;values:Record<string,MonthlyValues>}>();
  const [adminOverview,setAdminOverview]=useState<AdminYesterdayBriefing>();
  const [adminOverviewError,setAdminOverviewError]=useState('');
  const [directionsByMember,setDirectionsByMember]=useState<Record<string,DirectionResult|undefined>>({});
  const [directionLoading,setDirectionLoading]=useState<string>();
  const [index,setIndex]=useState(0);
  const [visited,setVisited]=useState<Set<string>>(()=>new Set());
  const feedRef=useRef<HTMLDivElement>(null);
  const directionLoadingRef=useRef(new Set<string>());
  const briefingDate=beijingDate(),asOf=dayjs(briefingDate).subtract(1,'day').format('YYYY-MM-DD');
  const storageKey=`zhenye:daily-mobile-briefing:v3:${user.id}:${briefingDate}`;
  const adminUser=isAdminRole(user.role);

  useEffect(()=>{const media=window.matchMedia('(max-width: 900px)');const update=()=>setMobile(media.matches);update();media.addEventListener?.('change',update);return()=>media.removeEventListener?.('change',update);},[]);
  useEffect(()=>{const open=()=>{setManualOpen(true);setIndex(0);setVisited(new Set());};window.addEventListener(dayBriefingEvent,open);return()=>window.removeEventListener(dayBriefingEvent,open);},[]);
  useEffect(()=>{try{setDismissed(localStorage.getItem(storageKey)==='done');}catch{setDismissed(false);}setIndex(0);setVisited(new Set());},[storageKey]);
  const automaticOpen=automaticEnabled&&!dismissed&&(user.role==='MANAGER'||user.role==='OPERATOR');
  const open=(mobile&&automaticOpen)||manualOpen;
  const hasDispatchMonth=Object.values(providedMonthly??{}).some(row=>row.firstDispatchCustomers!=null);
  const monthlyKey=`${user.id}:${month}`;
  const monthlyByMember=useMemo(()=>queriedMonthly?.key===monthlyKey
    ?{...providedMonthly,...queriedMonthly.values}
    :providedMonthly,[monthlyKey,providedMonthly,queriedMonthly]);
  useEffect(()=>{
    if(!open||!['MANAGER','OPERATOR'].includes(user.role)||hasDispatchMonth)return;
    const periodEnd=month===briefingDate.slice(0,7)?asOf:dayjs(`${month}-01`).endOf('month').format('YYYY-MM-DD');
    if(periodEnd<`${month}-01`)return;
    const controller=new AbortController();
    // The open briefing needs scoped month data, not growth/brand benchmarks.
    // Missing or unreliable members remain absent rather than becoming zero.
    void readHomeMetric<{rows:Array<{memberId:string;syncStatus:string;warning?:string;values:Record<string,number>}>}>(`/metrics/member-progress?teamId=${encodeURIComponent(user.teamId??'')}&startDate=${month}-01&endDate=${periodEnd}`,controller.signal).then(result=>{if(!controller.signal.aborted)setQueriedMonthly({key:monthlyKey,values:Object.fromEntries(result.rows.filter(row=>row.syncStatus==='SUCCESS'&&!row.warning&&['valid_leads','dispatch_customers','gmv'].every(field=>Number.isFinite(row.values[field]))).map(row=>[row.memberId,{firstDispatchCustomers:row.values.first_dispatch_customers,validLeads:row.values.valid_leads,dispatchCustomers:row.values.dispatch_customers,gmv:row.values.gmv}]))});}).catch(()=>{/* Daily completion stays readable without month data. */});
    return()=>controller.abort();
  },[open,user.id,user.role,user.teamId,month,hasDispatchMonth,monthlyKey,asOf,briefingDate]);
  useEffect(()=>{if(!open)return;const previous=document.body.style.overflow;document.body.style.overflow='hidden';return()=>{document.body.style.overflow=previous;};},[open]);
  useEffect(()=>{if(!open||user.role!=='OPERATOR')return;const controller=new AbortController();const yesterday=dayjs(beijingDate()).subtract(1,'day').format('YYYY-MM-DD');setPersonal(undefined);setPersonalError('');void readHomeMetric<PersonalYesterday>(`/metrics/personal-dashboard?date=${yesterday}`,controller.signal).then(value=>{if(!controller.signal.aborted)setPersonal(value);}).catch(()=>{if(!controller.signal.aborted)setPersonalError('昨日数据暂时无法读取');});return()=>controller.abort();},[open,user.id,user.role]);
  useEffect(()=>{if(!open||user.role!=='MANAGER'||dashboard)return;const controller=new AbortController();setLoadedDashboard(undefined);setLoadedDashboardError('');void readHomeMetric<ManagerDashboard>(`/metrics/manager-dashboard?date=${asOf}`,controller.signal).then(value=>{if(!controller.signal.aborted)setLoadedDashboard(value);}).catch(()=>{if(!controller.signal.aborted)setLoadedDashboardError('昨日团队数据暂时无法读取');});return()=>controller.abort();},[asOf,dashboard,open,user.role,user.teamId]);
  useEffect(()=>{if(!open||user.role!=='MANAGER'||leadCompletion)return;const controller=new AbortController();setLoadedLeadCompletion(undefined);void readHomeMetric<YesterdayLeadCompletion>('/metrics/yesterday-lead-completion?scope=ACTIVE_TEAM',controller.signal).then(value=>{if(!controller.signal.aborted)setLoadedLeadCompletion(value);}).catch(()=>{/* The brief remains available without streak labels. */});return()=>controller.abort();},[leadCompletion,open,user.role,user.teamId]);
  useEffect(()=>{if(!open||!adminUser)return;const controller=new AbortController();setAdminOverview(undefined);setAdminOverviewError('');void readHomeMetric<AdminYesterdayBriefing>('/metrics/admin-yesterday-briefing',controller.signal).then(value=>{if(!controller.signal.aborted)setAdminOverview(value);}).catch(()=>{if(!controller.signal.aborted)setAdminOverviewError('昨日品牌数据暂时无法读取');});return()=>controller.abort();},[adminUser,open,user.id]);
  const briefingDashboard=dashboard??loadedDashboard,briefingDashboardError=dashboardError??loadedDashboardError,briefingLeadCompletion=leadCompletion??loadedLeadCompletion;

  const cards=useMemo<BriefingCard[]>(()=>{
    if(adminUser)return [];
    if(user.role==='MANAGER'){if(!briefingDashboard)return [];const streaks=new Map((briefingLeadCompletion?.rows??[]).map(row=>[row.memberId,row.consecutiveMissedDays]));return briefingDashboard.rows.map(row=>{const monthValues=monthlyByMember?.[row.memberId],monthValid=monthValues?.firstDispatchCustomers??null,monthGmv=monthValues?.gmv??null,newJoiner=members.find(member=>member.id===row.memberId)?.joinedAt.slice(0,7)===month,monthValidTarget=newJoiner?0:goalTarget(goals,row.memberId,month,'first_dispatch_customers'),monthGmvTarget=newJoiner?0:goalTarget(goals,row.memberId,month,'gmv'),dailyReliable=row.syncStatus==='SUCCESS'&&row.firstDispatchCustomers!=null,missed=row.dailyLeadTarget>0&&(row.firstDispatchCustomers??0)<row.dailyLeadTarget,tone=!dailyReliable?'gray':missed?'red':'green',status=!dailyReliable?'数据待同步':missed?'昨日派单未完成':row.dailyLeadTarget===0?'昨日无需考核':'昨日派单已完成';return {id:row.memberId,name:row.name,newcomer:row.newcomer,tone,status,date:briefingDashboard.date,dailyActual:dailyReliable?row.firstDispatchCustomers??null:null,dailyTarget:row.dailyLeadTarget,privateMessages:row.reportUpdatedAt?row.privateMessages:null,totalCustomers:dailyReliable?row.totalCustomers:null,dispatchCustomers:dailyReliable?row.dispatchCustomers:null,monthValid,monthValidTarget,monthGmv,monthGmvTarget,consecutiveMissedDays:streaks.get(row.memberId)??null,warning:dailyReliable?null:'CRM 数据待同步'};});}
    if(!personal)return [];const ownMonth=monthlyByMember?.[user.id];
    const dailyReliable=personal.syncStatus==='SUCCESS'&&!personal.warning&&personal.firstDispatchCustomers!=null,monthValid=ownMonth?.firstDispatchCustomers??null,monthGmv=ownMonth?.gmv??null,monthValidTarget=goalTarget(goals,user.id,month,'first_dispatch_customers'),monthGmvTarget=goalTarget(goals,user.id,month,'gmv'),missed=personal.dailyLeadTarget>0&&(personal.firstDispatchCustomers??0)<personal.dailyLeadTarget,tone=!dailyReliable?'gray':missed?'red':'green',status=!dailyReliable?'数据待同步':missed?'昨日派单未完成':personal.dailyLeadTarget===0?'昨日无需考核':'昨日派单已完成';return [{id:user.id,name:user.name,newcomer:newcomerInfo(user.joinedAt),tone,status,date:personal.date,dailyActual:dailyReliable?personal.firstDispatchCustomers??null:null,dailyTarget:personal.dailyLeadTarget,privateMessages:personal.privateMessages,totalCustomers:personal.totalCustomers,dispatchCustomers:personal.dispatchCustomers,monthValid,monthValidTarget,monthGmv,monthGmvTarget,warning:personal.warning??(!ownMonth&&monthlyLoading?'本月数据正在后台校验':null)}];
  },[adminUser,briefingDashboard,briefingLeadCompletion,goals,members,month,monthlyByMember,monthlyLoading,personal,user]);

  useEffect(()=>{const card=cards[index];if(!open||!card)return;const timer=window.setTimeout(()=>setVisited(current=>current.has(card.id)?current:new Set(current).add(card.id)),450);return()=>window.clearTimeout(timer);},[cards,index,open]);
  useEffect(()=>{setDirectionsByMember({});setDirectionLoading(undefined);directionLoadingRef.current.clear();},[month,user.id,open]);
  const isSummaryPage=user.role==='MANAGER'&&index===cards.length;
  useEffect(()=>{const card=cards[index],key=isSummaryPage?'TEAM':card?.id;if(!open||!cards.length||!key||directionsByMember[key]||directionLoadingRef.current.has(key))return;let active=true;directionLoadingRef.current.add(key);setDirectionLoading(key);const path=isSummaryPage?`/metrics/acquisition-direction?month=${month}&scope=TEAM`:`/metrics/acquisition-direction?month=${month}&memberId=${key}`;void readHomeMetric<DirectionResult>(path).then(value=>{if(active)setDirectionsByMember(current=>({...current,[key]:value}));}).catch(()=>{if(active)setDirectionsByMember(current=>({...current,[key]:{month,asOf,memberId:key,syncStatus:'STALE',warning:'获客方向暂时无法读取',newCustomerDispatchCustomers:null,totalDispatchCustomers:null,directions:[]}}));}).finally(()=>{directionLoadingRef.current.delete(key);if(active)setDirectionLoading(current=>current===key?undefined:current);});return()=>{active=false;};},[asOf,cards,directionsByMember,index,isSummaryPage,month,open]);
  const waiting=cards.length===0&&(user.role==='MANAGER'?(!briefingDashboard&&!briefingDashboardError)||(!monthlyByMember&&monthlyLoading):!personal&&!personalError);
  const loadError=user.role==='MANAGER'?briefingDashboardError:personalError;
  const totalPages=cards.length+(user.role==='MANAGER'&&cards.length?1:0);
  const allViewed=cards.length>0&&visited.size>=cards.length;
  // 阅览门槛只看“成员卡与团队汇总是否看完”，获客方向是异步补充数据；
  // 不能因为一项延迟加载让用户已经看完日报却无法进入工作台。
  const canFinish=manualOpen||(allViewed&&(!automaticOpen||isSummaryPage||user.role!=='MANAGER'))||!!loadError||(!waiting&&cards.length===0);
  const goTo=(next:number)=>{const value=Math.max(0,Math.min(totalPages-1,next));const feed=feedRef.current;if(feed)feed.scrollTo({top:value*feed.clientHeight,behavior:'smooth'});setIndex(value);};
  const finish=()=>{if(!canFinish)return;if(automaticOpen){try{localStorage.setItem(storageKey,'done');}catch{/* Restricted storage: allow this session to continue. */}setDismissed(true);}setManualOpen(false);window.requestAnimationFrame(()=>{document.body.style.overflow='';});};
  if(!open)return null;
  if(adminUser)return <AdminYesterdayBriefingPanel overview={adminOverview} error={adminOverviewError} onClose={()=>setManualOpen(false)}/>;

  const content=<div className="daily-mobile-briefing" role="dialog" aria-modal="true" aria-label="每日经营简报">
    <header className="daily-briefing-top"><div><small>{user.role==='MANAGER'?'TEAM DAILY BRIEF':'MY DAILY BRIEF'}</small><b>{user.role==='MANAGER'?'昨日团队经营简报':'我的昨日经营简报'}</b><span>截至 {dayjs(asOf).format('M月D日')} · 昨日结算快照</span></div><div className="daily-briefing-counter"><strong>{totalPages?Math.min(index+1,totalPages):0}<i>/</i>{totalPages}</strong><small>{user.role==='MANAGER'?`已确认 ${visited.size} 人`:'昨日结果'}</small></div>{manualOpen&&<Button type="text" className="daily-briefing-close" aria-label="关闭经营简报" icon={<CloseOutlined/>} onClick={()=>setManualOpen(false)}/>}</header>
    {waiting?<div className="daily-briefing-state"><Skeleton active paragraph={{rows:5}}/><span>正在读取昨日结算快照…</span></div>:loadError&&!cards.length?<div className="daily-briefing-state is-error"><b>经营简报暂时无法读取</b><span>{loadError}。可以先进入工作台检查 CRM 状态。</span></div>:cards.length?<div className="daily-briefing-feed" ref={feedRef} onScroll={event=>{const element=event.currentTarget;const next=Math.max(0,Math.min(totalPages-1,Math.round(element.scrollTop/Math.max(1,element.clientHeight))));if(next!==index)setIndex(next);}}>{cards.map((card,cardIndex)=>{const leadPercent=completion(card.monthValid,card.monthValidTarget),gmvPercent=completion(card.monthGmv,card.monthGmvTarget),dailyPercent=card.dailyTarget?Math.min(100,Math.round((card.dailyActual??0)/card.dailyTarget*100)):100,leadBehind=progressBehind(card.monthValid,card.monthValidTarget,month),gmvBehind=progressBehind(card.monthGmv,card.monthGmvTarget,month),direction=directionsByMember[card.id],streak=card.consecutiveMissedDays??0;return <article className={`daily-briefing-card is-${card.tone}`} key={card.id}>
      <div className="daily-briefing-person"><div><Tag color={card.tone==='green'?'green':card.tone==='red'?'red':'default'}>{card.status}</Tag>{streak>=2&&<Tag color={streak>=4?'red':streak>=3?'volcano':'gold'}>连续 {streak} 天未完成</Tag>}<b>{card.name} <NewcomerTag value={card.newcomer}/></b></div><span>{dayjs(card.date).format('M月D日')}数据</span></div>
      <section className="daily-briefing-hero"><header><span>昨日首次派单完成</span><b>{card.dailyActual===null?'待确认':`${dailyPercent}%`}</b></header><div><strong>{card.dailyActual??'—'}</strong><i>/</i><b>{card.dailyTarget||'无要求'}</b></div><Progress percent={card.dailyActual===null?0:dailyPercent} showInfo={false} strokeColor="rgba(255,255,255,.95)" trailColor="rgba(255,255,255,.16)"/><em>{card.dailyActual===null?'CRM 数据待确认':card.dailyTarget===0?'新人首周适应期':card.dailyActual>=card.dailyTarget?'昨日目标已完成':`还差 ${card.dailyTarget-card.dailyActual} 人`}</em></section>
      <div className="daily-briefing-month"><section className={leadBehind?'is-behind':''}><header><span>本月派单客资</span><b>{leadPercent===null?'未设目标':leadBehind?`${leadPercent}% · 落后`:`${leadPercent}% · 正常`}</b></header><strong>{card.monthValid===null?'—':card.monthValid.toLocaleString()} <small>/ {card.monthValidTarget?`${card.monthValidTarget.toLocaleString()} 人`:'—'}</small></strong><Progress percent={leadPercent===null?0:Math.min(100,leadPercent)} showInfo={false} strokeColor={leadBehind?'#e46863':'#6f5ee0'}/></section><section className={gmvBehind?'is-behind':''}><header><span>本月成交金额</span><b>{gmvPercent===null?'未设目标':gmvBehind?`${gmvPercent}% · 落后`:`${gmvPercent}% · 正常`}</b></header><strong>¥{card.monthGmv===null?'—':card.monthGmv.toLocaleString()} <small>/ {card.monthGmvTarget?`¥${card.monthGmvTarget.toLocaleString()}`:'—'}</small></strong><Progress percent={gmvPercent===null?0:Math.min(100,gmvPercent)} showInfo={false} strokeColor={gmvBehind?'#e46863':'#6f5ee0'}/></section></div>
      <section className="daily-briefing-direction"><header><div><span>本月获客方向</span><b>{direction?.directions[0]?.dispatchCustomers?`主攻 ${direction.directions[0].name}`:'根据 CRM 派单项目判断'}</b></div><DispatchPair direction={direction}/></header>{directionLoading===card.id&&!direction?<div className="direction-loading">正在读取本月派单方向…</div>:direction?.syncStatus==='SUCCESS'&&direction.directions.length?<div className="direction-bars">{direction.directions.map((item,order)=><div key={item.name}><span><i>{order+1}</i>{item.name}</span><b>{item.dispatchCustomers}人 · {item.share}%</b><em><i style={{width:`${item.share}%`}}/></em>{item.name==='其他'&&item.details.length>0&&<small>{item.details.slice(0,3).map(detail=>`${detail.name} ${detail.dispatchCustomers}人`).join('、')}</small>}</div>)}</div>:<div className="direction-loading">{direction?.warning??'本月暂无派单项目'}</div>}</section>
      <div className="daily-briefing-secondary"><div><span>昨日私信</span><b>{card.privateMessages??'—'}<small>次</small></b></div><div><span>昨日获客</span><b>{card.totalCustomers??'—'}<small>人</small></b></div><div><span>昨日派单</span><b>{card.dispatchCustomers??'—'}<small>人</small></b></div></div>
      <footer><span>{card.warning??(streak>=2?`已连续 ${streak} 天未完成昨日客资，建议优先跟进。`:card.tone==='green'?'昨日基础结果正常，继续保持。':'进入工作台后优先跟进这名成员。')}</span><em>{cardIndex<cards.length-1?'继续向上滑看下一位':'继续查看团队获客汇总'}</em></footer>
    </article>;})}{user.role==='MANAGER'&&<TeamBriefingSummary month={month} goals={goals} teamId={user.teamId} cards={cards} data={briefingLeadCompletion} summary={teamSummary} direction={directionsByMember.TEAM} loading={directionLoading==='TEAM'}/>}</div>:<div className="daily-briefing-state"><b>当前没有需要查看的成员</b><span>可以直接进入工作台。</span></div>}
    <footer className="daily-briefing-controls"><Button disabled={index===0||waiting} onClick={()=>goTo(index-1)}>上一页</Button><div><i style={{width:`${cards.length?visited.size/cards.length*100:100}%`}}/><span>{isSummaryPage?'团队获客汇总':cards.length>1?'上下滑动逐人查看':'今日简报已准备好'}</span></div>{index<totalPages-1?<Button type="primary" disabled={waiting} onClick={()=>goTo(index+1)}>下一页</Button>:<Button type="primary" disabled={!canFinish} onClick={finish}>{loadError?'进入工作台处理':manualOpen?'关闭简报':'已看完，进入工作台'}</Button>}</footer>
  </div>;
  return createPortal(content,document.body);
}

function AdminYesterdayBriefingPanel({overview,error,onClose}:{overview?:AdminYesterdayBriefing;error:string;onClose:()=>void}){
  const summary=overview?.summary;
  const amount=(value:number|null|undefined,prefix='')=>value===null||value===undefined?'—':`${prefix}${value.toLocaleString()}`;
  const rate=summary?.firstDispatchCustomers==null||!summary?.dailyLeadTarget?null:Math.round(summary.firstDispatchCustomers/summary.dailyLeadTarget*100);
  const content=<div className="daily-mobile-briefing daily-admin-briefing" role="dialog" aria-modal="true" aria-label="昨日品牌经营简报">
    <header className="daily-briefing-top"><div><small>BRAND DAILY BRIEF</small><b>{overview?`${overview.label}昨日经营总览`:'昨日品牌经营简报'}</b><span>截至 {overview?dayjs(overview.date).format('M月D日'):'昨日'} · 仅汇总当前权限范围</span></div><Button type="text" className="daily-briefing-close" aria-label="关闭经营简报" icon={<CloseOutlined/>} onClick={onClose}/></header>
    {!overview&&!error?<div className="daily-briefing-state"><Skeleton active paragraph={{rows:5}}/><span>正在读取昨日品牌结算数据…</span></div>:error?<div className="daily-briefing-state is-error"><b>品牌经营简报暂时无法读取</b><span>{error}。请稍后重试，系统不会把异常数据当作 0 展示。</span></div>:<article className={`daily-briefing-card daily-admin-summary is-${overview!.syncStatus==='SUCCESS'?'green':'gray'}`}>
      <div className="daily-briefing-person"><div><Tag color={overview!.syncStatus==='SUCCESS'?'purple':'default'}>{overview!.label}</Tag><b>昨日首次派单完成情况</b></div><span>{dayjs(overview!.date).format('M月D日')}结算</span></div>
      <section className="daily-briefing-hero"><header><span>昨日首次派单</span><b>{rate===null?'待确认':`${rate}%`}</b></header><div><strong>{amount(summary?.firstDispatchCustomers)}</strong><i>/</i><b>{amount(summary?.dailyLeadTarget)}</b></div><Progress percent={rate===null?0:Math.min(100,rate)} showInfo={false} strokeColor="rgba(255,255,255,.95)" trailColor="rgba(255,255,255,.16)"/><em>{overview!.syncStatus==='SUCCESS'?`有要求成员 ${summary?.targetMemberCount??0} 人 · 这是品牌合计，不以合计替代个人达标判断。`:'CRM 数据待确认，暂不展示为 0。'}</em></section>
      <div className="daily-briefing-month daily-admin-metrics"><section><header><span>昨日获客</span></header><strong>{amount(summary?.totalCustomers)} <small>人</small></strong></section><section><header><span>昨日实际派单</span></header><strong>{amount(summary?.dispatchCustomers)} <small>人</small></strong></section><section><header><span>昨日成交金额</span></header><strong>{amount(summary?.gmv,'¥')} <small>元</small></strong></section><section><header><span>在岗成员</span></header><strong>{amount(summary?.memberCount)} <small>人</small></strong></section></div>
      <section className="daily-briefing-direction daily-admin-scope"><header><div><span>昨日目标口径</span><b>仅统计当前品牌、昨日在岗的已纳入成员</b></div></header><div className="daily-admin-facts"><span>新人前两周/无要求 <b>{summary?.noRequirement??0} 人</b></span><span>休假 <b>{summary?.onLeave??0} 人</b></span><span>未绑 CRM <b>{summary?.unbound??0} 人</b></span></div>{overview!.warning&&<small>{overview!.warning}</small>}</section>
      <footer><span>品牌超管只查看 {overview!.label} 数据，不会穿透到另一品牌。</span><em>数据每 5 分钟更新一次</em></footer>
    </article>}
    <footer className="daily-briefing-controls"><span/><div><i style={{width:'100%'}}/><span>昨日品牌经营总览</span></div><Button type="primary" onClick={onClose}>关闭简报</Button></footer>
  </div>;
  return createPortal(content,document.body);
}

function DispatchPair({direction}:{direction?:DirectionResult}){
  const value=(item:number|null|undefined)=>item===null||item===undefined?'—':`${item} 人`;
  return <div className="daily-dispatch-pair"><span>本月新建客户派单 <b>{value(direction?.newCustomerDispatchCustomers)}</b></span><span>本月实际派单 <b>{value(direction?.totalDispatchCustomers)}</b></span></div>;
}

function TeamBriefingSummary({month,goals,teamId,cards,data,summary,direction,loading}:{month:string;goals:Goal[];teamId:string|null;cards:BriefingCard[];data?:YesterdayLeadCompletion;summary?:Summary;direction?:DirectionResult;loading:boolean}){
  const valid=Number(summary?.values.first_dispatch_customers??cards.reduce((sum,card)=>sum+Number(card.monthValid??0),0)),gmv=Number(summary?.values.gmv??cards.reduce((sum,card)=>sum+Number(card.monthGmv??0),0));
  const validFallback=cards.reduce((sum,card)=>sum+card.monthValidTarget,0),gmvFallback=cards.reduce((sum,card)=>sum+card.monthGmvTarget,0);
  const validTarget=teamGoalTarget(goals,teamId,month,'first_dispatch_customers',validFallback),gmvTarget=teamGoalTarget(goals,teamId,month,'gmv',gmvFallback);
  const validPercent=completion(valid,validTarget),gmvPercent=completion(gmv,gmvTarget),completed=(data?.rows??[]).filter(row=>row.status==='COMPLETED');
  return <article className="daily-briefing-card daily-briefing-summary" key="team-summary">
    <div className="daily-briefing-person"><div><Tag color="purple">团队汇总</Tag><b>昨日结果与本月获客方向</b></div><span>{dayjs(data?.date??dayjs().subtract(1,'day')).format('M月D日')}结算</span></div>
    <section className="daily-summary-completion"><span>昨日首次派单已完成</span><strong>{data?`${completed.length} / ${data.summary.memberCount}`:'待确认'}<small>{data?` 人${completed.length?` · ${completed.slice(0,4).map(row=>row.name).join('、')}${completed.length>4?'等':''}`:''}`:''}</small></strong><em>{data?.summary.consecutive2?`${data.summary.consecutive2} 人连续 2 天及以上未完成，已在成员卡标注。`:'昨日派单要求已正常完成。'}</em></section>
    <section className="daily-summary-progress"><div><header><span>团队派单客资进度</span><b>{validPercent===null?'未设目标':`${validPercent}%`}</b></header><strong>{valid.toLocaleString()} <small>/ {validTarget?`${validTarget.toLocaleString()} 人`:'—'}</small></strong><Progress percent={validPercent===null?0:Math.min(100,validPercent)} showInfo={false} strokeColor="#6f5ee0"/></div><div><header><span>团队成交进度</span><b>{gmvPercent===null?'未设目标':`${gmvPercent}%`}</b></header><strong>¥{gmv.toLocaleString()} <small>/ {gmvTarget?`¥${gmvTarget.toLocaleString()}`:'—'}</small></strong><Progress percent={gmvPercent===null?0:Math.min(100,gmvPercent)} showInfo={false} strokeColor="#2f9d72"/></div></section>
    <section className="daily-briefing-direction daily-summary-direction"><header><div><span>团队本月获客方向</span><b>{direction?.directions[0]?.dispatchCustomers?`主攻 ${direction.directions[0].name}`:'根据 CRM 实际派单项目判断'}</b></div><DispatchPair direction={direction}/></header>{loading&&!direction?<div className="direction-loading">正在读取团队本月派单项目…</div>:direction?.syncStatus==='SUCCESS'&&direction.directions.length?<div className="direction-bars">{direction.directions.map((item,order)=><div key={item.name}><span><i>{order+1}</i>{item.name}</span><b>{item.dispatchCustomers}人 · {item.share}%</b><em><i style={{width:`${item.share}%`}}/></em>{item.name==='其他'&&item.details.length>0&&<small>{item.details.slice(0,3).map(detail=>`${detail.name} ${detail.dispatchCustomers}人`).join('、')}</small>}</div>)}</div>:<div className="direction-loading">{direction?.warning??'本月暂无派单项目'}</div>}</section>
    <footer><span>以上派单数量仅统计本月 CRM 实际派单记录中的客户，并按项目方向去重归类。</span><em>团队汇总已查看</em></footer>
  </article>;
}
