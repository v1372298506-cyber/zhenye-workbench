import dayjs from 'dayjs';
import {useState,useSyncExternalStore} from 'react';
import { ReloadOutlined } from '@ant-design/icons';
import { Button,Card,Drawer,Empty,Progress,Skeleton,Space,Tag,Typography } from 'antd';
import type { YesterdayLeadCompletion } from '../../types';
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

export function ManagerYesterdayLeadCompletion({data,loading,error,onRetry}:{data?:YesterdayLeadCompletion;loading:boolean;error?:string;onRetry:()=>void}){
  const rows=data?.rows??[],summary=data?.summary;
  const desktop=useSyncExternalStore(subscribe,desktopSnapshot,()=>false);
  const [detailsOpen,setDetailsOpen]=useState(false);
  const memberDetails=<>
      <div className="manager-lead-member-list" role="list" tabIndex={0}>{rows.map(row=>{
        const percent=row.firstDispatchCustomers==null?0:row.target===0?100:Math.min(100,Math.round(row.firstDispatchCustomers/row.target*100));
        const emphasis=row.status==='ON_LEAVE'?'unavailable':row.status==='UNAVAILABLE'?'unavailable':(row.consecutiveMissedDays??0)>=4?'critical':(row.consecutiveMissedDays??0)>=3?'severe':(row.consecutiveMissedDays??0)>=2?'warning':row.status==='BELOW_TARGET'?'below':'complete';
        const historyText=row.history.map(day=>day.firstDispatchCustomers==null?`${dayjs(day.date).format('M/D')} 待确认`:`${dayjs(day.date).format('M/D')} ${day.firstDispatchCustomers}/${day.target}`).join(' · ');
        return <article key={row.memberId} className={`manager-lead-member is-${emphasis}`} role="listitem"><div className="manager-lead-member-head"><div><b>{row.name} <NewcomerTag value={row.newcomer}/></b><span>{row.username}</span></div>{row.status==='COMPLETED'?<Tag color="green">昨日达标</Tag>:row.status==='NOT_REQUIRED'?<Tag color="blue">前两周适应期</Tag>:row.status==='ON_LEAVE'?<Tag>排班休假</Tag>:row.status==='UNAVAILABLE'?<Tag color="gold">CRM 待确认</Tag>:streakTag(row.consecutiveMissedDays)}</div><div className="manager-lead-member-body"><div className="manager-lead-count"><b>{row.firstDispatchCustomers==null?'—':row.firstDispatchCustomers}</b><span>{row.status==='ON_LEAVE'?'已排班休假，不计未完成':row.target===0?'前两周不设派单要求':`/ ${row.target} 个首次派单客户`}</span></div><Progress percent={percent} showInfo={false} strokeColor={emphasis==='complete'?'#37a86b':emphasis==='critical'||emphasis==='severe'?'#dc625f':emphasis==='unavailable'?'#b6adcf':'#d59d2a'} trailColor="#eeeef4"/><div className="manager-lead-member-foot"><span>{row.status==='COMPLETED'?'已完成昨日要求':row.status==='NOT_REQUIRED'?'入职前两周：完成基础学习与流程熟悉':row.status==='ON_LEAVE'?'已按休假排班排除，不计入连续未完成':row.status==='UNAVAILABLE'?row.history[0]?.warning??'CRM 数据暂未确认':`还差 ${row.missing} 个首次派单客户`}</span><em>近 4 日：{historyText}</em></div></div></article>;
      })}</div>
  </>;
  return <Card className="manager-yesterday-lead-card" title={<div><span className="manager-lead-eyebrow">YESTERDAY LEAD CHECK</span><b>组员昨日派单完成度</b></div>} extra={<Space size={6}><Tag color="purple">前两周 0 · 第三周 2 · 第四周起 4</Tag><Button size="small" icon={<ReloadOutlined/>} onClick={onRetry} loading={loading}>刷新</Button></Space>}>
    <div className="manager-lead-description"><span>{data?`${dayjs(data.date).format('M月D日')} CRM 首次派单客户`:'正在读取昨日 CRM 首次派单客户'}</span><Typography.Text type="secondary">连续未完成仅按 CRM 已确认且有派单要求的自然日计算</Typography.Text>{data&&<Tag color={data.syncStatus==='SUCCESS'?'green':'gold'}>{data.syncStatus==='SUCCESS'?data.cacheTtlSeconds===0?`开放平台已查询${data.dataAsOf?` · 数据截至 ${dayjs(data.dataAsOf).format('HH:mm')}`:''}`:`CRM 已同步 · 缓存至 ${dayjs(data.cacheValidUntil).format('HH:mm')}`:'部分 CRM 数据待确认'}</Tag>}</div>
    {error?<FeedbackState kind="error" title="昨日派单完成度暂时无法读取" detail={error} onRetry={onRetry}/>:loading&&!data?<Skeleton active paragraph={{rows:3}}/>:!rows.length?<Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无在职组员"/>:<>
      <div className="manager-lead-summary">
        <div><span>昨日达标</span><b>{summary?.completed??0}<small> / {summary?.memberCount??0} 人</small></b></div>
        <div><span>前两周适应期</span><b>{summary?.notRequired??0}<small> 人</small></b></div>
        <div className={(summary?.belowTarget??0)>0?'attention':''}><span>昨日未完成</span><b>{summary?.belowTarget??0}<small> 人</small></b></div>
        <div className={(summary?.consecutive2??0)>0?'warning':''}><span>连续 2 天未完成</span><b>{summary?.consecutive2??0}<small> 人</small></b></div>
        <div className={(summary?.consecutive3??0)>0?'danger':''}><span>连续 3 天及以上</span><b>{summary?.consecutive3??0}<small> 人</small></b></div>
      </div>
      {desktop?<div className="manager-lead-detail-entry"><span>{rows.length} 位组员 · 昨日派单与近 4 日情况</span><Button type="primary" onClick={()=>setDetailsOpen(true)}>查看组员明细 →</Button></div>:memberDetails}
      {desktop&&<Drawer className="manager-lead-detail-drawer" title="组员昨日派单完成度 · 明细" width="min(720px, calc(100vw - 40px))" open={detailsOpen} onClose={()=>setDetailsOpen(false)} destroyOnHidden><Typography.Paragraph type="secondary">{data?.date} · 查看每位组员的昨日完成情况与近 4 日记录。</Typography.Paragraph>{memberDetails}</Drawer>}

      {summary?.unavailable? <Typography.Text className="manager-lead-disclaimer" type="secondary">{summary.unavailable} 位成员的 CRM 数据待确认，未计入未完成或连续未完成。</Typography.Text>:null}
    </>}
  </Card>;
}
