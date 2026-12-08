import {useEffect,useRef,useState} from 'react';
import {RefreshDataButton} from '../../shared/components/RefreshDataButton';
import dayjs from 'dayjs';
import {api} from '../../api';

type Value={startDate:string;endDate:string;syncStatus:string;warning?:string|null;dispatchCustomerValue:number|null;memberCount?:number;sampleCount?:number};
export function WeeklyHistoricalDispatchValue({month,brand,departmentId,teamId,userId,active}:{month:string;brand:string;departmentId?:string;teamId?:string;userId?:string;active:boolean}){
  const root=useRef<HTMLDivElement>(null),shown=useRef<{key:string;data:Value}|undefined>(undefined);
  const [visible,setVisible]=useState(false),[data,setData]=useState<Value>(),[busy,setBusy]=useState(false),[error,setError]=useState(''),[revision,setRevision]=useState(0);
  const key=JSON.stringify([month,brand,departmentId,teamId,userId,revision]);
  useEffect(()=>{
    if(visible)return;
    if(typeof IntersectionObserver==='undefined'){setVisible(true);return;}
    const observer=new IntersectionObserver(entries=>{if(entries.some(entry=>entry.isIntersecting)){setVisible(true);observer.disconnect();}},{rootMargin:'160px'});
    if(root.current)observer.observe(root.current);return()=>observer.disconnect();
  },[visible]);
  useEffect(()=>{
    if(shown.current?.key!==key){shown.current=undefined;setData(undefined);setError('');}
    if(!active||!visible){setBusy(false);return;}
    if(shown.current){setData(shown.current.data);setBusy(false);return;}
    const controller=new AbortController();setBusy(true);
    const query=new URLSearchParams({month,brand,...(departmentId?{departmentId}:{}),...(teamId?{teamId}:{}),...(userId?{userId}:{})});
    api<Value>(`/metrics/historical-dispatch-value?${query}`,{signal:controller.signal}).then(value=>{
      if(controller.signal.aborted)return;
      if(typeof value.startDate!=='string'||typeof value.endDate!=='string'||!['SUCCESS','STALE'].includes(value.syncStatus)||!(value.dispatchCustomerValue===null||typeof value.dispatchCustomerValue==='number'&&Number.isFinite(value.dispatchCustomerValue)&&value.dispatchCustomerValue>=0))throw Error('invalid');
      shown.current={key,data:value};setData(value);
    }).catch(()=>{if(!controller.signal.aborted)setError('历史价值暂时无法读取，可单独重试。');}).finally(()=>{if(!controller.signal.aborted)setBusy(false);});
    return()=>controller.abort();
  },[key,active,visible]);
  const current=shown.current?.key===key?data:undefined,known=current?.dispatchCustomerValue!=null;
  const cutoff=current?.endDate??dayjs(`${month}-01`).subtract(1,'day').format('YYYY-MM-DD');
  const warning=error||current?.warning||(current?.syncStatus==='STALE'?'历史数据待确认':undefined);
  const hint=userId?'从该成员入职日至截止日，成交金额 ÷ 实际派单去重人数。':'沿用团队目标：先计算各成员从入职日起的历史派单客户价值，再取可计算成员的平均值。';
  return <div ref={root} className="weekly-metric weekly-history-value dispatch-emphasis" title={`${hint}${current?`统计起点 ${current.startDate}，截止 ${current.endDate}。`:''}${warning??''}`}>
    <span>历史派单客户价值</span><b className={known&&!warning?'dispatch-value':known?'weekly-history-partial':undefined} aria-live="polite">{known?current!.dispatchCustomerValue!.toLocaleString('zh-CN',{maximumFractionDigits:2}):error||current?'—':'读取中'}<small>{known?'元/人':''}</small></b>
    <small className="weekly-history-caption"><span>{warning?(known?'部分数据待确认':current?.syncStatus==='SUCCESS'?'暂无历史价值':'待确认'):`截至 ${dayjs(cutoff).format('YYYY/MM/DD')}`}</span><RefreshDataButton size="small" loading={busy} disabled={!active} aria-label="刷新历史派单客户价值" onClick={()=>{setError('');setRevision(value=>value+1);}}>刷新</RefreshDataButton></small>
  </div>;
}
