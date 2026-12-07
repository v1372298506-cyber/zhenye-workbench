import {useEffect,useRef,useState} from 'react';
import {api} from '../../api';
import {RefreshDataButton} from '../../shared/components/RefreshDataButton';
import {dealCycleHint,dealCycleStatus,validDealCycle,type DealCycle} from './deal-cycle';

export function WeeklyAverageDealCycle({query,active,refreshKey}: {query:string;active:boolean;refreshKey?:string}) {
  const root=useRef<HTMLDivElement>(null);
  const [visible,setVisible]=useState(false);
  const [revision,setRevision]=useState(0);
  const [settled,setSettled]=useState<{key:string;cycle?:DealCycle}>();
  const key=JSON.stringify([query,refreshKey,revision]);
  const current=settled?.key===key?settled:undefined;
  const busy=active&&visible&&!current;

  useEffect(()=>{
    if(visible||!active)return;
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
    void api<DealCycle>(`/metrics/weekly-report/cycle?${query}`,{signal:request.signal})
      .then(cycle=>{
        if(!validDealCycle(cycle))throw Error('invalid cycle');
        if(!request.signal.aborted)setSettled({key,cycle});
      })
      .catch(()=>{if(!request.signal.aborted)setSettled({key});});
    return ()=>request.abort();
  },[query,key,busy]);

  const cycle=current?.cycle;
  const days=cycle?.days;
  return <div ref={root} className="weekly-metric weekly-history-value" title={dealCycleHint}>
    <span>平均成交周期</span>
    <b aria-live="polite">{days!=null?days.toLocaleString('zh-CN',{maximumFractionDigits:2}):busy?'读取中':'—'}
      <small>{days!=null?'天':''}</small>
    </b>
    <small className="weekly-history-caption">
      <span>{current?dealCycleStatus(cycle):'按所选日期'}</span>
      <RefreshDataButton size="small" loading={busy} disabled={!active} aria-label="刷新平均成交周期"
        onClick={()=>{setVisible(true);setRevision(value=>value+1);}}>刷新</RefreshDataButton>
    </small>
  </div>;
}
