import {useEffect,useMemo,useRef,useState} from 'react';
import {Button,Progress,Skeleton,Tag} from 'antd';
import dayjs from 'dayjs';
import {api} from './api';
import {NewcomerTag} from './NewcomerTag';
import {newcomerInfo} from './newcomer';
import type {Goal,ManagerDashboard,NewcomerStatus,Summary,User} from './types';
import './mobile-daily-briefing.css';

type MonthlyValues={validLeads:number;dispatchCustomers:number;gmv:number};
type PersonalYesterday={date:string;privateMessages:number|null;totalCustomers:number|null;validLeads:number|null;dispatchCustomers:number|null;dailyLeadTarget:number;syncStatus:Summary['syncStatus'];warning:string|null};
type AcquisitionDirection={name:'三大项'|'微整注射'|'其他';dispatchCustomers:number;share:number;details:Array<{name:string;dispatchCustomers:number;share:number}>};
type DirectionResult={month:string;asOf:string;memberId:string;syncStatus:'SUCCESS'|'STALE';warning:string|null;totalDispatchCustomers:number|null;directions:AcquisitionDirection[]};
type BriefingCard={id:string;name:string;newcomer:NewcomerStatus;tone:'green'|'red'|'gray';status:string;date:string;dailyActual:number|null;dailyTarget:number;privateMessages:number|null;totalCustomers:number|null;dispatchCustomers:number|null;monthValid:number|null;monthValidTarget:number;monthGmv:number|null;monthGmvTarget:number;warning?:string|null};

const beijingDate=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const goalTarget=(goals:Goal[],userId:string,month:string,metricCode:string)=>Number(goals.find(goal=>goal.scope==='USER'&&goal.userId===userId&&goal.month===month&&goal.metricCode===metricCode)?.target??0);
const completion=(actual:number|null,target:number)=>target>0&&actual!==null?Math.max(0,Math.round(actual/target*100)):null;
const expectedMonthProgress=(month:string)=>{const today=beijingDate(),current=today.slice(0,7);if(month<current)return 100;if(month>current)return 0;const cutoff=dayjs(today).subtract(1,'day');if(cutoff.format('YYYY-MM')!==month)return 0;const [year,value]=month.split('-').map(Number);return cutoff.date()/new Date(Date.UTC(year,value,0)).getUTCDate()*100;};
const progressBehind=(actual:number|null,target:number,month:string)=>{const percent=completion(actual,target);return percent!==null&&percent<expectedMonthProgress(month)-5;};

export function MobileDailyBriefing({user,month,goals,dashboard,dashboardError,monthlyByMember,monthlyLoading=false}:{user:User;month:string;goals:Goal[];dashboard?:ManagerDashboard;dashboardError?:string;monthlyByMember?:Record<string,MonthlyValues>;monthlyLoading?:boolean}){
  const [mobile,setMobile]=useState(false);
  const [dismissed,setDismissed]=useState(false);
  const [personal,setPersonal]=useState<PersonalYesterday>();
  const [personalError,setPersonalError]=useState('');
  const [directionsByMember,setDirectionsByMember]=useState<Record<string,DirectionResult|undefined>>({});
  const [directionLoading,setDirectionLoading]=useState<string>();
  const [cachedCards,setCachedCards]=useState<BriefingCard[]>([]);
  const [index,setIndex]=useState(0);
  const [visited,setVisited]=useState<Set<string>>(()=>new Set());
  const feedRef=useRef<HTMLDivElement>(null);
  const directionLoadingRef=useRef(new Set<string>());
  const briefingDate=beijingDate(),asOf=dayjs(briefingDate).subtract(1,'day').format('YYYY-MM-DD');
  const storageKey=`zhenye:daily-mobile-briefing:v3:${user.id}:${briefingDate}`;
  const snapshotKey=`zhenye:daily-mobile-snapshot:v1:${user.id}:${briefingDate}`;

  useEffect(()=>{const media=window.matchMedia('(max-width: 767px)');const update=()=>setMobile(media.matches);update();media.addEventListener?.('change',update);return()=>media.removeEventListener?.('change',update);},[]);
  useEffect(()=>{try{setDismissed(localStorage.getItem(storageKey)==='done');const saved=localStorage.getItem(snapshotKey);setCachedCards(saved?JSON.parse(saved) as BriefingCard[]:[]);}catch{setDismissed(false);setCachedCards([]);}setIndex(0);setVisited(new Set());},[snapshotKey,storageKey]);
  const open=mobile&&!dismissed&&(user.role==='MANAGER'||user.role==='OPERATOR');
  useEffect(()=>{if(!open)return;const previous=document.body.style.overflow;document.body.style.overflow='hidden';return()=>{document.body.style.overflow=previous;};},[open]);
  useEffect(()=>{if(!open||user.role!=='OPERATOR')return;let active=true;const yesterday=dayjs(beijingDate()).subtract(1,'day').format('YYYY-MM-DD');setPersonal(undefined);setPersonalError('');void api<PersonalYesterday>(`/metrics/personal-dashboard?date=${yesterday}`).then(value=>{if(active)setPersonal(value);}).catch(()=>{if(active)setPersonalError('昨日数据暂时无法读取');});return()=>{active=false;};},[open,user.id,user.role]);

  const cards=useMemo<BriefingCard[]>(()=>{
    if(user.role==='MANAGER'){if(!dashboard)return cachedCards;return dashboard.rows.map(row=>{const monthValues=monthlyByMember?.[row.memberId],monthValid=monthValues?.validLeads??null,monthGmv=monthValues?.gmv??null,monthValidTarget=goalTarget(goals,row.memberId,month,'valid_leads'),monthGmvTarget=goalTarget(goals,row.memberId,month,'gmv'),dailyReliable=row.syncStatus==='SUCCESS',missed=row.dailyLeadTarget>0&&row.validLeads<row.dailyLeadTarget,tone=!dailyReliable?'gray':missed?'red':'green',status=!dailyReliable?'数据待同步':missed?'昨日客资未完成':row.dailyLeadTarget===0?'昨日无需考核':'昨日客资已完成';return {id:row.memberId,name:row.name,newcomer:row.newcomer,tone,status,date:dashboard.date,dailyActual:dailyReliable?row.validLeads:null,dailyTarget:row.dailyLeadTarget,privateMessages:row.reportUpdatedAt?row.privateMessages:null,totalCustomers:dailyReliable?row.totalCustomers:null,dispatchCustomers:dailyReliable?row.dispatchCustomers:null,monthValid,monthValidTarget,monthGmv,monthGmvTarget,warning:dailyReliable?null:'CRM 数据待同步'};});}
    if(!personal)return cachedCards;const ownMonth=monthlyByMember?.[user.id];
    const dailyReliable=personal.syncStatus==='SUCCESS'&&!personal.warning,monthValid=ownMonth?.validLeads??null,monthGmv=ownMonth?.gmv??null,monthValidTarget=goalTarget(goals,user.id,month,'valid_leads'),monthGmvTarget=goalTarget(goals,user.id,month,'gmv'),missed=personal.dailyLeadTarget>0&&(personal.validLeads??0)<personal.dailyLeadTarget,tone=!dailyReliable?'gray':missed?'red':'green',status=!dailyReliable?'数据待同步':missed?'昨日客资未完成':personal.dailyLeadTarget===0?'昨日无需考核':'昨日客资已完成';return [{id:user.id,name:user.name,newcomer:newcomerInfo(user.joinedAt),tone,status,date:personal.date,dailyActual:dailyReliable?personal.validLeads:null,dailyTarget:personal.dailyLeadTarget,privateMessages:personal.privateMessages,totalCustomers:personal.totalCustomers,dispatchCustomers:personal.dispatchCustomers,monthValid,monthValidTarget,monthGmv,monthGmvTarget,warning:personal.warning??(!ownMonth&&monthlyLoading?'本月数据正在后台校验':null)}];
  },[cachedCards,dashboard,goals,month,monthlyByMember,monthlyLoading,personal,user]);

  const hasLiveCards=user.role==='MANAGER'?!!dashboard:!!personal;
  useEffect(()=>{if(!hasLiveCards||!cards.length)return;try{localStorage.setItem(snapshotKey,JSON.stringify(cards));}catch{/* A fresh network response remains available for this session. */}},[cards,hasLiveCards,snapshotKey]);
  useEffect(()=>{const card=cards[index];if(!open||!card)return;const timer=window.setTimeout(()=>setVisited(current=>current.has(card.id)?current:new Set(current).add(card.id)),450);return()=>window.clearTimeout(timer);},[cards,index,open]);
  useEffect(()=>{setDirectionsByMember({});setDirectionLoading(undefined);directionLoadingRef.current.clear();},[month,user.id]);
  useEffect(()=>{const card=cards[index];if(!open||!card||directionsByMember[card.id]||directionLoadingRef.current.has(card.id))return;const directionKey=`zhenye:daily-mobile-direction:v1:${card.id}:${month}:${asOf}`;try{const saved=localStorage.getItem(directionKey);if(saved){setDirectionsByMember(current=>({...current,[card.id]:JSON.parse(saved) as DirectionResult}));return;}}catch{/* Read from API below. */}let active=true;directionLoadingRef.current.add(card.id);setDirectionLoading(card.id);void api<DirectionResult>(`/metrics/acquisition-direction?month=${month}&memberId=${card.id}`).then(value=>{if(active){setDirectionsByMember(current=>({...current,[card.id]:value}));try{localStorage.setItem(directionKey,JSON.stringify(value));}catch{/* API result remains in memory. */}}}).catch(()=>{if(active)setDirectionsByMember(current=>({...current,[card.id]:{month,asOf,memberId:card.id,syncStatus:'STALE',warning:'获客方向暂时无法读取',totalDispatchCustomers:null,directions:[]}}));}).finally(()=>{directionLoadingRef.current.delete(card.id);if(active)setDirectionLoading(current=>current===card.id?undefined:current);});return()=>{active=false;};},[asOf,cards,directionsByMember,index,month,open]);
  const waiting=cards.length===0&&(user.role==='MANAGER'?(!dashboard&&!dashboardError)||(!monthlyByMember&&monthlyLoading):!personal&&!personalError);
  const loadError=user.role==='MANAGER'?dashboardError:personalError;
  const allViewed=cards.length>0&&visited.size>=cards.length;
  const canFinish=allViewed||!!loadError||(!waiting&&cards.length===0);
  const goTo=(next:number)=>{const value=Math.max(0,Math.min(cards.length-1,next));const feed=feedRef.current;if(feed)feed.scrollTo({top:value*feed.clientHeight,behavior:'smooth'});setIndex(value);};
  const finish=()=>{if(!canFinish)return;try{localStorage.setItem(storageKey,'done');}catch{/* Restricted storage: allow this session to continue. */}setDismissed(true);};
  if(!open)return null;

  return <div className="daily-mobile-briefing" role="dialog" aria-modal="true" aria-label="每日经营简报">
    <header className="daily-briefing-top"><div><small>{user.role==='MANAGER'?'TEAM DAILY BRIEF':'MY DAILY BRIEF'}</small><b>{user.role==='MANAGER'?'昨日团队经营简报':'我的昨日经营简报'}</b><span>截至 {dayjs(asOf).format('M月D日')} · 昨日结算快照</span></div><div><strong>{cards.length?Math.min(index+1,cards.length):0}<i>/</i>{cards.length}</strong><small>已确认 {visited.size} 人</small></div></header>
    {waiting?<div className="daily-briefing-state"><Skeleton active paragraph={{rows:5}}/><span>正在读取昨日结算快照…</span></div>:loadError&&!cards.length?<div className="daily-briefing-state is-error"><b>经营简报暂时无法读取</b><span>{loadError}。可以先进入工作台检查 CRM 状态。</span></div>:cards.length?<div className="daily-briefing-feed" ref={feedRef} onScroll={event=>{const element=event.currentTarget;const next=Math.max(0,Math.min(cards.length-1,Math.round(element.scrollTop/Math.max(1,element.clientHeight))));if(next!==index)setIndex(next);}}>{cards.map((card,cardIndex)=>{const leadPercent=completion(card.monthValid,card.monthValidTarget),gmvPercent=completion(card.monthGmv,card.monthGmvTarget),dailyPercent=card.dailyTarget?Math.min(100,Math.round((card.dailyActual??0)/card.dailyTarget*100)):100,leadBehind=progressBehind(card.monthValid,card.monthValidTarget,month),gmvBehind=progressBehind(card.monthGmv,card.monthGmvTarget,month),direction=directionsByMember[card.id];return <article className={`daily-briefing-card is-${card.tone}`} key={card.id}>
      <div className="daily-briefing-person"><div><Tag color={card.tone==='green'?'green':card.tone==='red'?'red':'default'}>{card.status}</Tag><b>{card.name} <NewcomerTag value={card.newcomer}/></b></div><span>{dayjs(card.date).format('M月D日')}数据</span></div>
      <section className="daily-briefing-hero"><header><span>昨日有效客资完成</span><b>{card.dailyActual===null?'待确认':`${dailyPercent}%`}</b></header><div><strong>{card.dailyActual??'—'}</strong><i>/</i><b>{card.dailyTarget||'无要求'}</b></div><Progress percent={card.dailyActual===null?0:dailyPercent} showInfo={false} strokeColor="rgba(255,255,255,.95)" trailColor="rgba(255,255,255,.16)"/><em>{card.dailyActual===null?'CRM 数据待确认':card.dailyTarget===0?'新人首周适应期':card.dailyActual>=card.dailyTarget?'昨日目标已完成':`还差 ${card.dailyTarget-card.dailyActual} 人`}</em></section>
      <div className="daily-briefing-month"><section className={leadBehind?'is-behind':''}><header><span>本月有效客资</span><b>{leadPercent===null?'未设目标':leadBehind?`${leadPercent}% · 落后`:`${leadPercent}% · 正常`}</b></header><strong>{card.monthValid===null?'—':card.monthValid.toLocaleString()} <small>/ {card.monthValidTarget?`${card.monthValidTarget.toLocaleString()} 人`:'—'}</small></strong><Progress percent={leadPercent===null?0:Math.min(100,leadPercent)} showInfo={false} strokeColor={leadBehind?'#e46863':'#6f5ee0'}/></section><section className={gmvBehind?'is-behind':''}><header><span>本月成交金额</span><b>{gmvPercent===null?'未设目标':gmvBehind?`${gmvPercent}% · 落后`:`${gmvPercent}% · 正常`}</b></header><strong>¥{card.monthGmv===null?'—':card.monthGmv.toLocaleString()} <small>/ {card.monthGmvTarget?`¥${card.monthGmvTarget.toLocaleString()}`:'—'}</small></strong><Progress percent={gmvPercent===null?0:Math.min(100,gmvPercent)} showInfo={false} strokeColor={gmvBehind?'#e46863':'#6f5ee0'}/></section></div>
      <section className="daily-briefing-direction"><header><div><span>本月获客方向</span><b>{direction?.directions[0]?.dispatchCustomers?`主攻 ${direction.directions[0].name}`:'根据 CRM 派单项目判断'}</b></div><small>{!direction?'读取中':direction.totalDispatchCustomers===null?'待同步':`${direction.totalDispatchCustomers} 位派单客户`}</small></header>{directionLoading===card.id&&!direction?<div className="direction-loading">正在读取本月派单方向…</div>:direction?.syncStatus==='SUCCESS'&&direction.directions.length?<div className="direction-bars">{direction.directions.map((item,order)=><div key={item.name}><span><i>{order+1}</i>{item.name}</span><b>{item.share}%</b><em><i style={{width:`${item.share}%`}}/></em>{item.name==='其他'&&item.details.length>0&&<small>{item.details.slice(0,3).map(detail=>detail.name).join('、')}</small>}</div>)}</div>:<div className="direction-loading">{direction?.warning??'本月暂无派单项目'}</div>}</section>
      <div className="daily-briefing-secondary"><div><span>昨日私信</span><b>{card.privateMessages??'—'}<small>次</small></b></div><div><span>昨日获客</span><b>{card.totalCustomers??'—'}<small>人</small></b></div><div><span>昨日派单</span><b>{card.dispatchCustomers??'—'}<small>人</small></b></div></div>
      <footer><span>{card.warning??(card.tone==='green'?'昨日基础结果正常，继续保持。':'进入工作台后优先跟进这名成员。')}</span><em>{cardIndex<cards.length-1?'继续向上滑看下一位':'最后一位已看完'}</em></footer>
    </article>;})}</div>:<div className="daily-briefing-state"><b>当前没有需要查看的成员</b><span>可以直接进入工作台。</span></div>}
    <footer className="daily-briefing-controls"><Button disabled={index===0||waiting} onClick={()=>goTo(index-1)}>上一位</Button><div><i style={{width:`${cards.length?visited.size/cards.length*100:100}%`}}/><span>{cards.length>1?'上下滑动逐人查看':'今日简报已准备好'}</span></div>{index<cards.length-1?<Button type="primary" disabled={waiting} onClick={()=>goTo(index+1)}>下一位</Button>:<Button type="primary" disabled={!canFinish} onClick={finish}>{loadError?'进入工作台处理':'已看完，进入工作台'}</Button>}</footer>
  </div>;
}
