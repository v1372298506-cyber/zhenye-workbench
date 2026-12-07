import {useEffect,useRef,useState} from 'react';
import {api} from '../../api';
import {RefreshDataButton} from '../../shared/components/RefreshDataButton';

export const weeklyFiledDealLabel='当月建档成交金额';
const hint='所选日期内，建档与成交发生在同一自然月的有效成交金额。';
type FiledDealAmount={syncStatus:'SUCCESS'|'UNBOUND'|'UNAVAILABLE';sameMonthFiledGmv:number|null};

export function WeeklyFiledDealAmount({query,active,refreshKey}:{query:string;active:boolean;refreshKey?:string}){
  const root=useRef<HTMLDivElement>(null);
  const [visible,setVisible]=useState(false);
  const [revision,setRevision]=useState(0);
  const [settled,setSettled]=useState<{key:string;result?:FiledDealAmount}>();
  const key=JSON.stringify([query,refreshKey,revision]);
  const current=settled?.key===key?settled:undefined;
  const busy=active&&visible&&!current;

  useEffect(()=>{
    if(!active||visible)return;
    if(typeof IntersectionObserver==='undefined'){setVisible(true);return;}
    const observer=new IntersectionObserver(entries=>{
      if(entries.some(entry=>entry.isIntersecting)){setVisible(true);observer.disconnect();}
    },{rootMargin:'160px'});
    if(root.current)observer.observe(root.current);
    return ()=>observer.disconnect();
  },[active,visible]);

  useEffect(()=>{
    if(!busy)return;
    const request=new AbortController();
    void api<FiledDealAmount>(`/metrics/weekly-report/deal-breakdown?${query}`,{signal:request.signal})
      .then(result=>{if(!request.signal.aborted)setSettled({key,result});})
      .catch(()=>{if(!request.signal.aborted)setSettled({key});});
    return ()=>request.abort();
  },[query,key,busy]);

  const result=current?.result;
  const amount=result?.syncStatus==='SUCCESS'&&typeof result.sameMonthFiledGmv==='number'&&Number.isFinite(result.sameMonthFiledGmv)&&result.sameMonthFiledGmv>=0?result.sameMonthFiledGmv:null;
  const status=amount!==null||!current?'按所选日期':result?.syncStatus==='UNBOUND'?'待绑定 CRM 员工 ID':'数据待确认';
  return <div ref={root} className="weekly-metric weekly-history-value" title={hint}>
    <span>{weeklyFiledDealLabel}</span>
    <b aria-live="polite">{amount!==null?amount.toLocaleString('zh-CN',{maximumFractionDigits:2}):busy?'读取中':'—'}
      <small>{amount!==null?'元':''}</small>
    </b>
    <small className="weekly-history-caption">
      <span>{status}</span>
      <RefreshDataButton size="small" loading={busy} disabled={!active} aria-label={`刷新${weeklyFiledDealLabel}`}
        onClick={()=>{setVisible(true);setRevision(value=>value+1);}}>刷新</RefreshDataButton>
    </small>
  </div>;
}
