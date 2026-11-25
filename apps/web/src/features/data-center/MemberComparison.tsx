import {useEffect,useMemo,useRef,useState} from 'react';
import {Alert,Button,Segmented} from 'antd';
import {api} from '../../api';
import dayjs from 'dayjs';
import {comparisonColumns,compareMemberRows,displayComparisonValue,type ComparisonData,type ComparisonGroup} from './member-comparison';
import './member-comparison.css';
type History={memberId:string;startDate:string;endDate:string;syncStatus:string;warning?:string|null;dispatchCustomerValue:number|null};
export function MemberComparison({brand,startDate,endDate,active}:{brand:string;startDate:string;endDate:string;active:boolean}){
 const scope=JSON.stringify([brand,startDate,endDate]);
 const [loaded,setLoaded]=useState<{scope:string;data:ComparisonData}>(),[error,setError]=useState(''),[busy,setBusy]=useState(false),[revision,setRevision]=useState(0);
 const [group,setGroup]=useState<ComparisonGroup>('FRONT'),[department,setDepartment]=useState(''),[team,setTeam]=useState(''),[search,setSearch]=useState(''),[page,setPage]=useState(1),[sort,setSort]=useState({key:'firstDispatchCustomers',descending:true});
 const [histories,setHistories]=useState<{scope:string;values:Record<string,History>}>(),[historyBusy,setHistoryBusy]=useState(false),[historyError,setHistoryError]=useState(''),[historyRevision,setHistoryRevision]=useState(0);
 const rows=loaded?.scope===scope?loaded.data.rows:[],teams=loaded?.scope===scope?loaded.data.teams:[];
 const historyRef=useRef(histories);historyRef.current=histories;
 useEffect(()=>{setDepartment('');setTeam('');setSearch('');setPage(1);setHistories(undefined);setHistoryError('');},[scope]);
 useEffect(()=>{
  if(!active)return;
  if(loaded?.scope===scope&&revision===0)return;
  const controller=new AbortController();setBusy(true);setError('');
  const timer=window.setTimeout(()=>{void api<ComparisonData>(`/metrics/member-comparison?${new URLSearchParams({brand,startDate,endDate})}`,{signal:controller.signal}).then(data=>{
   if(controller.signal.aborted)return;
   if(!Array.isArray(data.rows)||!Array.isArray(data.teams)||new Set(data.rows.map(row=>row.id)).size!==data.rows.length)throw Error('invalid');
   setBusy(false);setLoaded({scope,data});setRevision(0);
  }).catch(()=>{if(!controller.signal.aborted)setError('成员数据暂时无法读取，请重试。');}).finally(()=>{if(!controller.signal.aborted)setBusy(false);});},220);
  return()=>{window.clearTimeout(timer);controller.abort();};
 },[active,scope,revision]);
 const departments=[...new Map(teams.map(item=>[item.departmentId??'unassigned',item.departmentName])).entries()];
 const filtered=useMemo(()=>rows.filter(row=>{
  const item=teams.find(value=>value.id===row.teamId);
  return (!department||(item?.departmentId??'unassigned')===department)&&(!team||row.teamId===team)&&(!search||`${row.name} ${row.username}`.toLowerCase().includes(search.trim().toLowerCase()));
 }),[rows,teams,department,team,search]);
 const sorted=useMemo(()=>compareMemberRows(filtered,sort.key,sort.descending),[filtered,sort]);
 const pages=Math.max(1,Math.ceil(sorted.length/10)),currentPage=Math.min(page,pages),visible=sorted.slice((currentPage-1)*10,currentPage*10),ids=visible.map(row=>row.id).sort().join(',');
 useEffect(()=>{
  if(!active||group!=='VALUE'||!ids)return;
  const selected=ids.split(','),known=historyRef.current?.scope===scope?historyRef.current.values:{},missing=selected.filter(id=>!known[id]);
  if(!missing.length){setHistoryBusy(false);return;}
  const controller=new AbortController();setHistoryBusy(true);setHistoryError('');
  const query=new URLSearchParams({brand,startDate,endDate,section:'history',memberIds:missing.join(',')});
  void api<{values:History[]}>(`/metrics/member-comparison?${query}`,{signal:controller.signal}).then(data=>{
   if(controller.signal.aborted)return;
   if(!Array.isArray(data.values)||data.values.length!==missing.length||new Set(data.values.map(value=>value.memberId)).size!==missing.length||data.values.some(value=>!missing.includes(value.memberId)||!(value.dispatchCustomerValue===null||typeof value.dispatchCustomerValue==='number'&&Number.isFinite(value.dispatchCustomerValue)&&value.dispatchCustomerValue>=0)))throw Error('invalid');
   setHistories(previous=>({scope,values:{...(previous?.scope===scope?previous.values:{}),...Object.fromEntries(data.values.map(value=>[value.memberId,value]))}}));
  }).catch(()=>{if(!controller.signal.aborted)setHistoryError('本页历史价值暂时无法读取，可单独重试。');}).finally(()=>{if(!controller.signal.aborted)setHistoryBusy(false);});
  return()=>controller.abort();
 },[active,group,scope,ids,historyRevision]);
 if(!active)return null;
 const changeGroup=(value:string|number)=>{const next=value as ComparisonGroup;setGroup(next);setSort({key:next==='BACK'?'gmv':next==='VALUE'?'periodDispatchValue':'firstDispatchCustomers',descending:true});setPage(1);};
 const changeSort=(key:string)=>{setSort(previous=>({key,descending:previous.key===key?!previous.descending:true}));setPage(1);};
 const cutoff=dayjs(`${endDate.slice(0,7)}-01`).subtract(1,'day').format('YYYY/MM/DD');
 return <section className="panel member-comparison" aria-label="成员数据对比">
  <div className="comparison-heading"><div><span className="comparison-eyebrow">MEMBER COMPARISON</span><h3>成员对比 <small>{filtered.length} 人</small></h3><p>同一日期，一人一行。点击指标排序，缺失数据显示「—」。</p></div><Button loading={busy} onClick={()=>{setLoaded(undefined);setHistories(undefined);setRevision(value=>value+1);}}>刷新对比</Button></div>
  <div className="comparison-toolbar"><Segmented value={group} options={[{label:'前端数据',value:'FRONT'},{label:'后端数据',value:'BACK'},{label:'派单价值',value:'VALUE'}]} onChange={changeGroup}/><div className="comparison-filters">
   {departments.length>1&&<select aria-label="对比部门" value={department} onChange={event=>{setDepartment(event.target.value);setTeam('');setPage(1);}}><option value="">全部可见部门</option>{departments.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select>}
   {teams.length>1&&<select aria-label="对比小组" value={team} onChange={event=>{setTeam(event.target.value);setPage(1);}}><option value="">全部可见小组</option>{teams.filter(item=>!department||(item.departmentId??'unassigned')===department).map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select>}
   <input type="search" aria-label="搜索对比成员" placeholder="搜索姓名或账号" value={search} onChange={event=>{setSearch(event.target.value);setPage(1);}}/>
  </div></div>
  <div className="comparison-caption">{startDate} — {endDate} · 按账号实际授权范围展示{group==='VALUE'?` · 历史价值截至 ${cutoff}，按页独立读取`:group==='BACK'?' · 到院率与到院成交率的分子、分母可能来自不同客户，比例可超过100%':' · 首次派单包含老客；微信通过率使用当前状态'}</div>
  {error&&<Alert type="error" message={error} showIcon/>}{historyError&&group==='VALUE'&&<Alert type="warning" message={historyError} action={<Button size="small" onClick={()=>{setHistories(undefined);setHistoryRevision(value=>value+1);}}>重试历史价值</Button>}/>}
  {busy&&!rows.length?<div className="comparison-empty" role="status">正在读取成员数据…</div>:<table className={`comparison-table comparison-table-${group.toLowerCase()}`}><thead><tr><th scope="col" className="comparison-name">成员 / 小组</th>{comparisonColumns[group].map(column=><th key={column.key} scope="col" className={column.emphasis?'comparison-dispatch':''} aria-sort={sort.key===column.key?sort.descending?'descending':'ascending':'none'} title={column.hint}>{column.key==='historyValue'?<span>{column.label}<small>元/人 · 截至上月末</small></span>:<button onClick={()=>changeSort(column.key)}>{column.label}<span className={sort.key===column.key?'comparison-sort-active':'comparison-sort'}>{sort.key===column.key?sort.descending?' ↓':' ↑':' ↕'}</span><small>{column.unit}</small></button>}</th>)}</tr></thead><tbody>{visible.map(row=>{const item=teams.find(team=>team.id===row.teamId),history=histories?.scope===scope?histories.values[row.id]:undefined;return <tr key={row.id}><th scope="row" className="comparison-name"><b>{row.name}</b>{row.role==='MANAGER'&&<i>组长</i>}<small>{item?.name??'未分组'}</small>{row.warning&&<em title={row.warning}>待确认</em>}</th>{comparisonColumns[group].map(column=>{
    const value=column.key==='historyValue'?history?.dispatchCustomerValue:row[column.key],waiting=column.key==='historyValue'&&!history&&historyBusy;
    return <td key={column.key} className={column.emphasis?'comparison-dispatch':''} title={column.key==='historyValue'?history?.warning??(history?`${history.startDate} — ${history.endDate}`:'历史数据待确认'):value==null?row.warning??'该项数据待确认':column.hint}><strong>{waiting?'读取中':displayComparisonValue(value)}</strong>{column.key==='historyValue'&&history?.warning&&<small>待确认</small>}</td>;
   })}</tr>;})}</tbody></table>}
  {!busy&&!visible.length&&<div className="comparison-empty">{error?'暂时没有可展示的数据':'当前筛选下暂无成员'}</div>}
  <footer className="comparison-footer"><span>{loaded?.scope===scope?`更新于 ${dayjs(loaded.data.updatedAt).format('HH:mm:ss')}`:'尚未读取'} · 每页10人{group==='VALUE'?' · 历史值不参与全员排序':''}</span><div><Button size="small" disabled={currentPage<=1} onClick={()=>setPage(currentPage-1)}>上一页</Button><span>{currentPage} / {pages}</span><Button size="small" disabled={currentPage>=pages} onClick={()=>setPage(currentPage+1)}>下一页</Button></div></footer>
 </section>;
}
