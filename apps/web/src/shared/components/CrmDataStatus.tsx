import { Tag } from 'antd';
import dayjs from 'dayjs';
import type { Summary } from '../../types';
import './crm-data-status.css';

type CrmState = Omit<Pick<Summary,'syncStatus'|'syncedAt'|'warning'|'source'|'cacheValidUntil'|'cacheTtlSeconds'|'metricSource'|'dataAsOf'|'currentSnapshot'>,'warning'|'syncedAt'> & {syncedAt?:string;warning?:string|null};

/** A single, intentionally plain explanation of whether CRM values are safe to use. */
export function CrmDataStatus({data,compact=false}:{data?:CrmState;compact?:boolean}) {
  if (!data) return null;
  const at = data.syncedAt ? dayjs(data.syncedAt).format('M月D日 HH:mm:ss') : '—';
  const cache = data.cacheTtlSeconds ? `缓存有效至 ${data.cacheValidUntil ? dayjs(data.cacheValidUntil).format('HH:mm:ss') : '—'}（约 ${Math.ceil(data.cacheTtlSeconds / 60)} 分钟）` : '本次未使用指标缓存';
  let color:'green'|'gold'|'red'|'default' = 'green';
  let label=data.metricSource==='OA_CHANNEL_SUMMARY'?'OA 同口径已同步':'CRM 已同步';
  let detail=`数据更新时间 ${at}；${cache}。`;
  if(data.metricSource==='OA_CHANNEL_SUMMARY') detail=`OA 数据截至 ${data.dataAsOf?dayjs(data.dataAsOf).format('M月D日 HH:mm:ss'):at}；${cache}。`;
  if(data.metricSource==='OPEN_PLATFORM_QUERY'){label='开放平台已查询';detail=`${data.dataAsOf?`数据截至 ${dayjs(data.dataAsOf).format('M月D日 HH:mm:ss')}`:`查询完成时间 ${at}`}；按当前范围查询。`;}
  if (data.syncStatus === 'STALE') {
    color='gold'; label='CRM 待确认';
    detail=`${data.warning ?? 'CRM 暂时不可用'}。${data.cacheValidUntil ? `当前仅显示 ${at} 的最近可用数据` : '当前不展示 CRM 数值'}，不会用 0 代替。`;
  } else if (data.syncStatus === 'MOCK') {
    color='red'; label='模拟数据'; detail='当前为测试数据，不能用于经营判断。';
  } else if (data.currentSnapshot && data.dataAsOf && !data.warning) {
    label='CRM 已确认';
    const cutoff=new Date(data.dataAsOf).toLocaleString('zh-CN',{
      timeZone:'Asia/Shanghai',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23',
    });
    detail=`数据截至 ${cutoff}（北京时间），今日数据仍在更新。`;
  } else if (data.warning) {
    color='gold'; label='数据不完整'; detail=`${data.warning}。相关 CRM 数值不作为目标、预警或项目判断依据。`;
  }
  return <div className={`crm-data-status ${compact?'is-compact':''} is-${color}`} role="status"><Tag color={color}>{label}</Tag><span>{detail}</span></div>;
}
