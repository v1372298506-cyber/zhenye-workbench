import {RefreshDataButton} from '../../shared/components/RefreshDataButton';
import dayjs from 'dayjs';
import {useEffect,useRef,useState,useSyncExternalStore,type ReactNode} from 'react';
import { ReloadOutlined } from '@ant-design/icons';
import { Button,Card,Drawer,Empty,Progress,Segmented,Skeleton,Space,Tag,Typography } from 'antd';
import {api} from '../../api';
import type { User, YesterdayLeadCompletion } from '../../types';
import { readHomeMetric } from '../home/read-home-metric';
import { DispatchWarningsEntry } from './DispatchWarnings';
import { FeedbackState } from '../../shared/components/FeedbackState';
import { NewcomerTag } from '../../shared/components/NewcomerTag';
import './manager-yesterday-lead-completion.css';

const desktopQuery='(min-width: 1024px)';
const subscribe=(listener:()=>void)=>{const media=window.matchMedia(desktopQuery);media.addEventListener('change',listener);return()=>media.removeEventListener('change',listener);};
const desktopSnapshot=()=>window.matchMedia(desktopQuery).matches;

const streakTag=(days:number|null)=>{
  if(days==null)return <Tag>连续情况待确认</Tag>;
  if(days>=4)return <Tag color="red">连续 {days} 天未完成</Tag>;
  if(days===3)return <Tag color="volcano">连续 3 天未完成</Tag>;
  if(days===2)return <Tag color="gold">连续 2 天未完成</Tag>;
  return <Tag color="orange">昨日未完成</Tag>;
};

type CompletionScope = 'DEPARTMENT'|'OWN_TEAM'|'ACTIVE_TEAM';
type HistoricalCompletion={
  section:'history';date:string;
  historyRows:Array<{memberId:string;history:YesterdayLeadCompletion['rows'][number]['history'];consecutiveMissedDays:number|null}>;
};

function withDispatchHistory(daily:YesterdayLeadCompletion,earlier:HistoricalCompletion):YesterdayLeadCompletion{
  if(daily.date!==earlier.date||!Array.isArray(earlier.historyRows))return daily;
  const byMember=new Map(earlier.historyRows.map(row=>[row.memberId,row]));
  const rows=daily.rows.map(row=>{
    const history=byMember.get(row.memberId);
    if(!history)return row;
    return {...row,history:[row.history[0],...history.history],
      consecutiveMissedDays:row.status==='BELOW_TARGET'?history.consecutiveMissedDays:row.consecutiveMissedDays};
  });
  const incomplete=rows.filter(row=>row.status==='BELOW_TARGET');
  return {...daily,rows,summary:{...daily.summary,
    consecutive2:incomplete.filter(row=>row.consecutiveMissedDays===2).length,
    consecutive3:incomplete.filter(row=>(row.consecutiveMissedDays??0)>=3).length,
    consecutive4:incomplete.filter(row=>(row.consecutiveMissedDays??0)>=4).length,
  }};
}


export function HomeYesterdayLeadCompletion({user,updatedAt}:{user:User;updatedAt?:string|null}) {
  const scopeKey=JSON.stringify([user.id,user.role,user.departmentAdmin,user.ownManagerTeamId,user.departmentTeamId,user.teamId]);
  return <ScopedYesterdayLeadCompletion key={scopeKey} user={user} scopeKey={scopeKey} updatedAt={updatedAt}/>;
}

function ScopedYesterdayLeadCompletion({user,scopeKey,updatedAt}:{user:User;scopeKey:string;updatedAt?:string|null}) {
  const departmentHead=Boolean(user.departmentAdmin);
  const [scope,setScope]=useState<CompletionScope>(departmentHead?'DEPARTMENT':'ACTIVE_TEAM');
  const [refresh,setRefresh]=useState(0);
  const attemptedRefresh=useRef(0);
  const [loaded,setLoaded]=useState<{scope:CompletionScope;refresh:number;data?:YesterdayLeadCompletion;
    failed?:boolean;historyLoading?:boolean}>();

  useEffect(()=>{
    const controller=new AbortController();
    const manual=attemptedRefresh.current!==refresh;
    attemptedRefresh.current=refresh;
    const path=`/metrics/yesterday-lead-completion?scope=${scope}${manual?'&refresh=true':''}`;
    const load=async()=>{
      let daily:YesterdayLeadCompletion;
      try{
        daily=await readHomeMetric<YesterdayLeadCompletion>(`${path}&section=yesterday`,controller.signal,
          data=>data.rows?.some(row=>row.firstDispatchCustomers!=null&&row.status!=='ON_LEAVE')??false);
      }catch{
        if(!controller.signal.aborted)setLoaded({scope,refresh,failed:true});
        return;
      }
      if(controller.signal.aborted)return;
      const historyLoading=daily.section==='yesterday'&&daily.rows.some(row=>row.firstDispatchCustomers!=null);
      setLoaded({scope,refresh,data:daily,historyLoading});
      if(!historyLoading)return;
      try{
        const history=await api<HistoricalCompletion>(`${path}&section=history`,
          {signal:controller.signal,dataLoadFeedback:false});
        if(!controller.signal.aborted)setLoaded({scope,refresh,data:withDispatchHistory(daily,history)});
      }catch{
        if(!controller.signal.aborted)setLoaded({scope,refresh,data:daily});
      }
    };
    void load();
    return ()=>controller.abort();
  },[scope,refresh,updatedAt]);

  const result=loaded?.scope===scope&&loaded.refresh===refresh?loaded:undefined;
  const departmentView=scope==='DEPARTMENT';
  const teamId=departmentView?undefined:(scope==='OWN_TEAM'?user.ownManagerTeamId:user.teamId)??undefined;
  const scopeControl=departmentHead&&user.ownManagerTeamId?<Segmented
    size="small" aria-label="昨日派单完成度范围" value={scope} onChange={setScope}
    options={[{value:'DEPARTMENT',label:'整个部门'},{value:'OWN_TEAM',label:'本组'}]}/>
    :departmentView?<Tag color="purple">整个部门</Tag>:undefined;
  return <ManagerYesterdayLeadCompletion key={scope} anchorId="yesterday-dispatch"
    data={result?.data} loading={!result} historyLoading={!!result?.historyLoading} departmentView={departmentView} scopeControl={scopeControl}
    error={result?.failed?'请检查 CRM 连接后重新读取。':undefined} onRetry={()=>setRefresh(value=>value+1)}
    warningEntry={<DispatchWarningsEntry compact scopeKey={scopeKey+':'+scope} teamId={teamId} department={departmentHead}/>}/>;
}

function ManagerYesterdayLeadCompletion({data,loading,historyLoading,error,onRetry,warningEntry,anchorId,departmentView,scopeControl}:{
  anchorId:string;data?:YesterdayLeadCompletion;loading:boolean;historyLoading:boolean;error?:string;onRetry:()=>void;
  warningEntry:ReactNode;departmentView:boolean;scopeControl?:ReactNode;
}){
  const rows=data?.rows??[],summary=data?.summary;
  const assessedRows=rows.filter(row=>row.target>0&&row.status!=='ON_LEAVE');
  const expected=assessedRows.length;
  const adaptationCount=rows.filter(row=>row.target===0&&row.status!=='ON_LEAVE').length;
  const yesterdayPending=assessedRows.some(row=>row.status==='UNAVAILABLE');
  const streakPending=yesterdayPending||assessedRows.some(row=>row.status==='BELOW_TARGET'&&row.consecutiveMissedDays===null);
  const displayCount=(count:number,pending:boolean)=>pending?(count>0?`≥ ${count}`:'—'):count;
  const desktop=useSyncExternalStore(subscribe,desktopSnapshot,()=>false);
  const [detail,setDetail]=useState<'ALL'|'YESTERDAY'|'MISSED_2'|'MISSED_3'>();
  const peopleLabel=departmentView?'部门成员':'组员';
  const detailTitle=departmentView?'部门成员明细':'组员明细';
  const detailLabels={ALL:detailTitle,YESTERDAY:'昨日未完成',MISSED_2:'连续 2 天未完成',MISSED_3:'连续 3 天及以上'};
  const detailRows=rows.filter(row=>!detail||detail==='ALL'||(
    row.status==='BELOW_TARGET'&&(detail==='YESTERDAY'||(detail==='MISSED_2'?row.consecutiveMissedDays===2:(row.consecutiveMissedDays??0)>=3))
  ));
  const detailPending=detail==='YESTERDAY'?yesterdayPending:detail==='MISSED_2'||detail==='MISSED_3'?streakPending:false;
  const memberDetails=<>
      <div className="manager-lead-member-list" role="list" tabIndex={0}>{detailRows.map(row=>{
        const percent=row.firstDispatchCustomers==null?0:row.target===0?100:Math.min(100,Math.round(row.firstDispatchCustomers/row.target*100));
        const emphasis=row.status==='ON_LEAVE'?'unavailable':row.status==='UNAVAILABLE'?'unavailable':(row.consecutiveMissedDays??0)>=4?'critical':(row.consecutiveMissedDays??0)>=3?'severe':(row.consecutiveMissedDays??0)>=2?'warning':row.status==='BELOW_TARGET'?'below':'complete';
        const historyText=row.history.map(day=>`${dayjs(day.date).format('M/D')} ${day.onLeave?'排休':day.firstDispatchCustomers==null?'待确认':`${day.firstDispatchCustomers}/${day.target}`}`).join(' · ');
        return <article key={row.memberId} className={`manager-lead-member is-${emphasis}`} role="listitem"><div className="manager-lead-member-head"><div><b>{row.name} <NewcomerTag value={row.newcomer}/></b><span>{departmentView&&row.teamName?`${row.teamName} · ${row.username}`:row.username}</span></div>{row.status==='COMPLETED'?<Tag color="green">昨日达标</Tag>:row.status==='NOT_REQUIRED'?<Tag color="blue">前两周适应期</Tag>:row.status==='ON_LEAVE'?<Tag>排班休假</Tag>:row.status==='UNAVAILABLE'?<Tag color="gold">CRM 待确认</Tag>:streakTag(row.consecutiveMissedDays)}</div><div className="manager-lead-member-body"><div className="manager-lead-count"><b>{row.firstDispatchCustomers==null?'—':row.firstDispatchCustomers}</b><span>{row.status==='ON_LEAVE'?'已排班休假，不计未完成':row.target===0?'前两周不设派单要求':`/ ${row.target} 个首次派单客户`}</span></div>{row.firstDispatchCustomers!=null&&<Progress percent={percent} showInfo={false} strokeColor={emphasis==='complete'?'#37a86b':emphasis==='critical'||emphasis==='severe'?'#dc625f':emphasis==='unavailable'?'#b6adcf':'#d59d2a'} trailColor="#eeeef4"/>}<div className="manager-lead-member-foot"><span>{row.status==='COMPLETED'?'已完成昨日要求':row.status==='NOT_REQUIRED'?'入职前两周：完成基础学习与流程熟悉':row.status==='ON_LEAVE'?'已按休假排班排除，不计入连续未完成':row.status==='UNAVAILABLE'?row.history[0]?.warning??'CRM 数据暂未确认':`还差 ${row.missing} 个首次派单客户`}</span><em>近 4 日：{historyText}</em></div></div></article>;
      })}</div>
  </>;
  return <Card id={anchorId} className="manager-yesterday-lead-card workspace-home-anchor" title={<div><span className="manager-lead-eyebrow">YESTERDAY LEAD CHECK</span><b>{departmentView?'部门昨日派单完成度':'组员昨日派单完成度'}</b></div>} extra={<Space size={6} wrap>{scopeControl}<Tag color="purple">前两周 0 · 第三周 2 · 第四周起 3</Tag><RefreshDataButton size="small" icon={<ReloadOutlined/>} onClick={onRetry} loading={loading}>刷新</RefreshDataButton></Space>}>
    <div className="manager-lead-description"><span>{data?`${dayjs(data.date).format('M月D日')} CRM 首次派单客户`:'正在读取昨日 CRM 首次派单客户'}</span><Typography.Text type="secondary">连续未完成仅按 CRM 已确认且有派单要求的自然日计算</Typography.Text>{data&&<Tag color={data.syncStatus==='SUCCESS'?'green':'gold'}>{data.syncStatus==='SUCCESS'?data.cacheTtlSeconds===0?`开放平台已查询${data.dataAsOf?` · 数据截至 ${dayjs(data.dataAsOf).format('HH:mm')}`:''}`:`CRM 已同步 · 缓存至 ${dayjs(data.cacheValidUntil).format('HH:mm')}`:'部分 CRM 数据待确认'}</Tag>}</div>
    {error?<FeedbackState kind="error" title="昨日派单完成度暂时无法读取" detail={error} onRetry={onRetry}/>:loading&&!data?<Skeleton active paragraph={{rows:3}}/>:!rows.length?<Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={`暂无在职${peopleLabel}`}/>:<>
      <div className="manager-lead-summary">
        <div><span>昨日达标 / 应达标</span><b>{displayCount(summary?.completed??0,yesterdayPending)}<small> / {expected} 人</small></b></div>
        <div><span>前两周适应期</span><b>{adaptationCount}<small> 人</small></b></div>
        <button type="button" onClick={()=>setDetail('YESTERDAY')} className={(summary?.belowTarget??0)>0?'attention':''}><span>昨日未完成</span><b>{displayCount(summary?.belowTarget??0,yesterdayPending)}<small> 人</small></b></button>
        <button type="button" onClick={()=>setDetail('MISSED_2')} className={(summary?.consecutive2??0)>0?'warning':''}><span>连续 2 天未完成</span><b>{displayCount(summary?.consecutive2??0,streakPending)}<small> 人</small></b></button>
        <button type="button" onClick={()=>setDetail('MISSED_3')} className={(summary?.consecutive3??0)>0?'danger':''}><span>连续 3 天及以上</span><b>{displayCount(summary?.consecutive3??0,streakPending)}<small> 人</small></b></button>
      </div>
      {desktop?<div className="manager-lead-detail-entry"><span>{rows.length} 位{peopleLabel} · 昨日派单与近 4 日情况</span><Button type="primary" onClick={()=>setDetail('ALL')}>查看{detailTitle} →</Button></div>:!detail&&memberDetails}
      <Drawer className="manager-lead-detail-drawer" title={detail?detailLabels[detail]:detailTitle} width="min(720px, calc(100vw - 40px))"
        open={!!detail} onClose={()=>setDetail(undefined)} destroyOnHidden>
        <Typography.Paragraph type="secondary">{data?.date} · {detailPending?'部分成员待确认':`${detailRows.length} 人`}</Typography.Paragraph>
        {detailRows.length?memberDetails:<Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={detailPending?'暂无已确认的结果':`暂无符合条件的${peopleLabel}`}/>}
      </Drawer>

      {historyLoading?<Typography.Text className="manager-lead-disclaimer" type="secondary">正在读取前几天的派单数据。</Typography.Text>:streakPending&&<Typography.Text className="manager-lead-disclaimer" type="secondary">待确认的指标显示「—」，已确认的部分人数显示「≥」。</Typography.Text>}
      {summary?.onLeave?<Typography.Text className="manager-lead-disclaimer" type="secondary">昨日排休 {summary.onLeave} 人，已从昨日考核排除。</Typography.Text>:null}
      {summary?.unavailable? <Typography.Text className="manager-lead-disclaimer" type="secondary">{summary.unavailable} 位成员的 CRM 数据待确认，未计入未完成或连续未完成。</Typography.Text>:null}
    </>}
    {warningEntry}
  </Card>;
}
