import {RefreshDataButton} from '../../shared/components/RefreshDataButton';
import {useEffect,useRef,useState} from 'react';
import {api} from '../../api';
import type {DispatchProjectRank} from './member-comparison';
import './weekly-dispatch-top-five.css';

type Ranking={projects:DispatchProjectRank[];syncStatus:string;warning?:string};
export function WeeklyDispatchTopFive({query,active,refreshKey}:{query:string;active:boolean;refreshKey?:string}){
  const [data,setData]=useState<Ranking>();const [busy,setBusy]=useState(false);const [error,setError]=useState('');const [revision,setRevision]=useState(0);
  const shown=useRef<{key:string;data:Ranking}|undefined>(undefined);
  const key=JSON.stringify([query,refreshKey,revision]);
  useEffect(()=>{
    if(shown.current?.key!==key){shown.current=undefined;setData(undefined);setError('');}
    if(!active){setBusy(false);return;}
    if(shown.current){setData(shown.current.data);setBusy(false);return;}
    const controller=new AbortController();setBusy(true);
    api<Ranking>(`/metrics/sales-board?section=dispatch-top&${query}`,{signal:controller.signal})
      .then(result=>{if(controller.signal.aborted)return;if(result.syncStatus!=='SUCCESS'||!Array.isArray(result.projects))throw Error('unavailable');shown.current={key,data:result};setData(result);})
      .catch(cause=>{if(!controller.signal.aborted)setError(cause.message==='CRM_BINDING_REQUIRED'?'当前成员尚未绑定 CRM 员工 ID。':'派单项目暂时无法读取，其他周报数据不受影响。');})
      .finally(()=>{if(!controller.signal.aborted)setBusy(false);});
    return()=>controller.abort();
  },[key,active]);
  const current=shown.current?.key===key?data:undefined;
  return <section className="weekly-dispatch-top-five" aria-label="派单项目 TOP5">
    <div className="weekly-top-five-heading"><div><h4>派单项目 TOP5</h4><span>按本期实际派单客户数排序 · 占同期全部实际派单客户</span></div><RefreshDataButton size="small" loading={busy} disabled={!active} onClick={()=>{setError('');setRevision(value=>value+1);}}>刷新项目</RefreshDataButton></div>
    {current?.projects.length?<ol>{current.projects.map((project,index)=><li key={project.id}><span className="weekly-project-rank">{index+1}</span><div><strong title={project.name}>{project.name}</strong><span><b>{project.dispatchCustomers.toLocaleString('zh-CN')}</b> 人{Number.isFinite(project.share)&&<> · {project.share}%</>}</span></div></li>)}</ol>
      :<p className={error?'weekly-top-five-error':'weekly-top-five-empty'} role={error?'status':undefined}>{error||(!active||busy?'派单项目单独加载中…':'所选期间暂无派单项目')}</p>}
    {current?.warning&&<p className="weekly-top-five-warning">{current.warning}</p>}
  </section>;
}
