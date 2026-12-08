import {RefreshDataButton} from '../../shared/components/RefreshDataButton';
import {useEffect,useMemo,useRef,useState} from 'react';
import {Alert,Button,DatePicker,Drawer,Empty,Input,Segmented,Space,Tag} from 'antd';
import type {ColumnsType} from 'antd/es/table';
import dayjs from 'dayjs';
import {api} from '../../api';
import {BoundedTable} from '../../shared/components/BoundedTable';
import {comparison,ratio} from '../../sales-metrics';
import './sales-board.css';
import {FeedbackState} from '../../shared/components/FeedbackState';
import {CrmDataStatus} from '../../shared/components/CrmDataStatus';
import {injectionProjectRows,isRegenerativeProject} from './project-display';

type Project={id:string;name:string;gmv:number;deal_orders:number;deal_customers:number;dispatch_customers?:number;share?:number;cycle_days?:number|null;cycle_samples?:number;focus?:'MAJOR'|'REGENERATIVE';children?:Project[]};
type Overview={gmv:number;deal_orders:number;deal_customers:number;average_order_value:number;cycle_days?:number|null;cycle_samples?:number;cycle_buckets?:number[];project_cycle_warning?:string;dispatch_projects:Project[];deal_projects:Project[]};
type Member={id:string;name:string;role:string;status:string;previousStatus?:string;current:Record<string,number>|null;previous:Record<string,number>|null};
type QuickSales={startDate:string;endDate:string;summary:{gmv:number;deal_orders:number;deal_customers:number;average_order_value:number|null};syncStatus:'SUCCESS'|'STALE'|'MOCK';syncedAt:string;updatedAt:string;dataAsOf?:string;currentSnapshot?:boolean};
type SalesData={startDate:string;endDate:string;previousStart:string;previousEnd:string;current:Overview;previous?:Overview;members?:Member[];syncStatus:'SUCCESS'|'STALE'|'MOCK';syncedAt:string;cacheValidUntil?:string;cacheTtlSeconds?:number;updatedAt:string};
const number=(n:number)=>n.toLocaleString('zh-CN',{maximumFractionDigits:2});
const errors:Record<string,string>={CRM_QUERY_FAILED:'CRM 查询暂时失败，请重试。',CRM_NOT_CONFIGURED:'尚未配置真实 CRM 数据源。',CRM_BINDING_REQUIRED:'本组尚未绑定 CRM 员工，请先完成成员绑定。',INVALID_DATE_RANGE:'请选择有效日期，不能超过今天，范围最多一年。',INVALID_TEAM:'请先选择团队。',FORBIDDEN:'当前账号无权查看团队成交数据。'};
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const filterProjects=(projects:Project[],search:string):Project[]=>{if(!search)return projects;return projects.flatMap(project=>{const children=filterProjects(project.children??[],search);return project.name.includes(search)||children.length?[{...project,children:children.length?children:project.children}]:[];});};
const findProject=(projects:Project[],name:string):Project|undefined=>projects.find(project=>project.name===name)??projects.flatMap(project=>project.children??[]).map(project=>findProject([project],name)).find(Boolean);
export function SalesBoard({teamId,month,personal=false,scopeUserId,scopeDepartmentId,scopeBrand='ALL',scopeRange,sharedFilters=false,active=true,refreshKey=0,sharedSummary,sharedSummaryPending=false}:{teamId:string;month:string;personal?:boolean;scopeUserId?:string;scopeDepartmentId?:string;scopeBrand?:string;scopeRange?:[string,string];sharedFilters?:boolean;active?:boolean;refreshKey?:number;sharedSummary?:QuickSales;sharedSummaryPending?:boolean}){
  const [range,setRange]=useState(()=>scopeRange??[`${month}-01`,[dayjs(month).endOf('month').format('YYYY-MM-DD'),today()].sort()[0]]);
  const brand=scopeBrand;const [tab,setTab]=useState('DISPATCH');const [search,setSearch]=useState('');const [filtersOpen,setFiltersOpen]=useState(false);
  const query=(section:string)=>new URLSearchParams({teamId,startDate:range[0],endDate:range[1],brand,section,...(scopeDepartmentId?{departmentId:scopeDepartmentId}:{}),...(scopeUserId?{userId:scopeUserId}:{})});
  const [data,setData]=useState<SalesData>();const [error,setError]=useState('');const [loading,setLoading]=useState(false);const [reload,setReload]=useState(0);
  const [members,setMembers]=useState<Member[]>();const [memberLoading,setMemberLoading]=useState(false);const [memberError,setMemberError]=useState('');const [memberReload,setMemberReload]=useState(0);
  const [showPrior,setShowPrior]=useState(false);const projectActive=tab!=='MEMBER';
  const [priorData,setPriorData]=useState<Overview>();const [priorLoading,setPriorLoading]=useState(false);const [priorError,setPriorError]=useState('');const [priorReload,setPriorReload]=useState(0);
  const [quickResult,setQuickResult]=useState<{key:string;value:QuickSales}>();
  const [quickError,setQuickError]=useState('');const [summaryReload,setSummaryReload]=useState(0);
  const readKey=JSON.stringify([teamId,range,brand,reload,refreshKey,personal,scopeDepartmentId,scopeUserId]);
  const quickKey=JSON.stringify([readKey,summaryReload]);
  const projectRead=useRef<{key:string;value:SalesData}|undefined>(undefined);const memberRead=useRef<{key:string;value:Member[]}|undefined>(undefined);
  const previousRead=useRef<{key:string;value:Overview}|undefined>(undefined);
  const current=projectRead.current?.key===readKey?projectRead.current.value:undefined;
  const matchedShared=reload===0&&summaryReload===0&&sharedSummary?.startDate===range[0]&&sharedSummary.endDate===range[1]
    ?sharedSummary:undefined;
  const reconciled=current?.syncStatus==='SUCCESS'&&[current.current.gmv,current.current.deal_orders,current.current.deal_customers]
    .every(value=>typeof value==='number'&&Number.isFinite(value)&&value>=0);
  const quick=matchedShared??(reconciled&&current?{...current,summary:current.current}:undefined)
    ??(quickResult?.key===quickKey?quickResult.value:undefined);
  const hasQuick=!!quick;
  useEffect(()=>setShowPrior(false),[teamId,range,brand,scopeUserId]);
  useEffect(()=>{
    if(!active||hasQuick)return;
    const controller=new AbortController();setQuickError('');
    const load=()=>void api<QuickSales>(`/metrics/sales-board?${query('summary')}`,{signal:controller.signal})
      .then(value=>{if(!controller.signal.aborted&&value.summary)setQuickResult({key:quickKey,value});})
      .catch(()=>{if(!controller.signal.aborted)setQuickError('成交汇总暂时无法读取，贡献占比待确认。');});
    const defer=sharedSummaryPending&&reload===0&&summaryReload===0;
    const timer=defer?window.setTimeout(load,450):undefined;
    if(!defer)load();
    return()=>{if(timer!==undefined)window.clearTimeout(timer);controller.abort();};
  },[active,hasQuick,quickKey,sharedSummaryPending]);
  useEffect(()=>{if(!active)return;setError('');if(projectRead.current?.key!==readKey){projectRead.current=undefined;setData(undefined);}if(!projectActive){setLoading(false);return;}if(projectRead.current){setData(projectRead.current.value);setLoading(false);return;}const controller=new AbortController();setLoading(true);
    api<SalesData>(`/metrics/sales-board?${query('current')}`,{signal:controller.signal})
      .then(value=>{if(!controller.signal.aborted){projectRead.current={key:readKey,value};setData(value);}}).catch(e=>{if(!controller.signal.aborted)setError(personal&&e.message==='CRM_BINDING_REQUIRED'?'本人尚未绑定 CRM 员工，请联系组长完成绑定。':errors[e.message]??'成交数据加载失败，请稍后重试。');}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return()=>controller.abort();
  },[active,teamId,range,brand,reload,refreshKey,personal,scopeDepartmentId,scopeUserId,projectActive]);
  useEffect(()=>{
    setPriorError('');
    if(!active||!showPrior||!projectActive){setPriorLoading(false);return;}
    const key=JSON.stringify([readKey,priorReload]);
    if(previousRead.current?.key===key){setPriorData(previousRead.current.value);setPriorLoading(false);return;}
    setPriorData(undefined);
    const controller=new AbortController();setPriorLoading(true);
    api<{previous:Overview}>(`/metrics/sales-board?${query('previous')}`,{signal:controller.signal})
      .then(value=>{if(!controller.signal.aborted){previousRead.current={key,value:value.previous};setPriorData(value.previous);}})
      .catch(()=>{if(!controller.signal.aborted)setPriorError('上期对比暂时无法读取，本期数据不受影响。');})
      .finally(()=>{if(!controller.signal.aborted)setPriorLoading(false);});
    return()=>controller.abort();
  },[active,readKey,priorReload,showPrior,projectActive]);
  useEffect(()=>{const key=`${readKey}:${memberReload}`;setMemberError('');if(memberRead.current?.key!==key){memberRead.current=undefined;setMembers(undefined);}if(!active||personal||tab!=='MEMBER'){setMemberLoading(false);return;}if(memberRead.current){setMembers(memberRead.current.value);setMemberLoading(false);return;}const controller=new AbortController();setMemberLoading(true);
    api<{members:Member[]}>(`/metrics/sales-board?${query('members')}`,{signal:controller.signal})
      .then(result=>{if(!Array.isArray(result.members))throw new Error('INVALID_MEMBERS');if(!controller.signal.aborted){memberRead.current={key,value:result.members};setMembers(result.members);}})
      .catch(()=>{if(!controller.signal.aborted)setMemberError('成员贡献暂时无法读取，可单独重试；项目分析和成交汇总不受影响。');})
      .finally(()=>{if(!controller.signal.aborted)setMemberLoading(false);});
    return()=>controller.abort();
  },[active,tab,teamId,range,brand,personal,scopeUserId,reload,refreshKey,memberReload]);
  const projects=useMemo(()=>data?(tab==='DISPATCH'?injectionProjectRows(data.current.dispatch_projects):data.current.deal_projects):[],[data,tab]);
  const previousProjects=useMemo(()=>priorData?(tab==='DISPATCH'?injectionProjectRows(priorData.dispatch_projects):priorData.deal_projects):[],[priorData,tab]);
  const previous=(row:Project)=>findProject(previousProjects,row.name);
  const priorPrompt=priorLoading?'上期读取中':showPrior?'上期待确认':
    <button type="button" className="sales-previous-link" onClick={()=>setShowPrior(true)}>点击查看上期对比</button>;
  const delta=(now:number,before:number,ready=!!priorData)=> <small>{ready?`较上期 ${comparison(now,before)}`:priorPrompt}</small>;
  const cycle=(row:Project)=><span>{row.cycle_days==null?'暂无':`${number(row.cycle_days)} 天`}<small>{row.cycle_samples==null?'样本待确认':`${row.cycle_samples} 笔有效样本`}{previous(row)?.cycle_days!=null&&row.cycle_days!=null?` · 较上期 ${(row.cycle_days-previous(row)!.cycle_days!).toFixed(1)} 天`:''}</small></span>;
  const columns:ColumnsType<Project>=[{title:'项目',dataIndex:'name',width:205,fixed:'left',render:(name:string,row)=><span className="sales-project-name"><b>{name}</b>{tab==='DISPATCH'&&name==='微整注射'&&row.children?.length?<small>{row.children.length} 个子项目</small>:null}{row.focus==='MAJOR'&&<Tag color="purple">重点 · 三大项</Tag>}{isRegenerativeProject(name)&&<Tag color="magenta">重点 · 再生</Tag>}{!row.children?.length&&(tab==='DISPATCH'?(row.dispatch_customers??0):row.deal_orders)<5&&<small><Tag>样本少于 5</Tag></small>}</span>}];
  if(tab==='DISPATCH')columns.push(
    {title:'派单人数 / 占比',className:'dispatch-column',width:175,sorter:(a,b)=>(a.dispatch_customers??0)-(b.dispatch_customers??0),render:(_,r)=><span><b className="dispatch-value">{number(r.dispatch_customers??0)} 人</b> · {number(r.share??0)}%{delta(r.dispatch_customers??0,previous(r)?.dispatch_customers??0)}</span>},
    {title:'成交人数 / 成交率',width:185,sorter:(a,b)=>ratio(a.deal_customers,a.dispatch_customers??0)-ratio(b.deal_customers,b.dispatch_customers??0),render:(_,r)=><span>{r.deal_customers} 人 · {ratio(r.deal_customers,r.dispatch_customers??0).toFixed(1)}%<small>{previous(r)?`较上期 ${(ratio(r.deal_customers,r.dispatch_customers??0)-ratio(previous(r)!.deal_customers,previous(r)!.dispatch_customers??0)).toFixed(1)} 个百分点`:priorData?'上期无派单样本':priorPrompt}</small></span>});
  else columns.push({title:'成交订单 / 人数',width:175,sorter:(a,b)=>a.deal_orders-b.deal_orders,render:(_,r)=><span>{r.deal_orders} 单 / {r.deal_customers} 人{delta(r.deal_orders,previous(r)?.deal_orders??0)}</span>});
  columns.push({title:'成交金额',width:180,defaultSortOrder:'descend',sorter:(a,b)=>a.gmv-b.gmv,render:(_,r)=><span className="sales-money">¥ {number(r.gmv)}{delta(r.gmv,previous(r)?.gmv??0)}</span>});
  if(tab==='DEAL')columns.push({title:'金额占比 / 项目单均金额',width:200,sorter:(a,b)=>a.gmv-b.gmv,render:(_,r)=><span>{ratio(r.gmv,projects.reduce((s,p)=>s+p.gmv,0)).toFixed(1)}%<small>¥ {number(r.deal_orders?r.gmv/r.deal_orders:0)} / 单</small></span>});
  columns.push({title:'平均成交周期',width:200,sorter:(a,b)=>(a.cycle_days??-1)-(b.cycle_days??-1),render:(_,r)=>cycle(r)});
  const memberColumns:ColumnsType<Member>=[
    {title:'成员',dataIndex:'name',width:180,render:(name,r)=><span>{name} {r.role==='MANAGER'&&<Tag color="purple">组长</Tag>}{r.status!=='SUCCESS'&&<small>{r.status==='UNBOUND'?'未绑定 CRM':'CRM 数据不可用'}</small>}</span>},
    ...(['gmv','deal_orders'] as const).map(key=>({title:key==='gmv'?'成交金额':'成交订单数',width:180,sorter:(a:Member,b:Member)=>(a.current?.[key]??-1)-(b.current?.[key]??-1),render:(_:unknown,r:Member)=>r.status==='SUCCESS'?<span>{key==='gmv'?'¥ ':''}{number(r.current?.[key]??0)}{r.previousStatus==='SUCCESS'?delta(r.current?.[key]??0,r.previous?.[key]??0,true):<small>上期数据不可用</small>}</span>:'—'})),
    {title:'客单价',width:170,render:(_,r)=>r.status==='SUCCESS'?`¥ ${number(r.current?.deal_orders?(r.current.gmv/r.current.deal_orders):0)}`:'—'},
    {title:'团队贡献占比',width:200,render:(_,r)=>r.status==='SUCCESS'&&!quick?.currentSnapshot&&quick?.summary.gmv!=null?`${ratio(r.current?.gmv??0,quick.summary.gmv).toFixed(1)}%`:'—'}];
  const salesFilters=<><DatePicker picker="month" placeholder="按月选择" format="YYYY年M月" onChange={v=>v&&setRange([v.startOf('month').format('YYYY-MM-DD'),[v.endOf('month').format('YYYY-MM-DD'),today()].sort()[0]])} disabledDate={v=>v.startOf('month').format('YYYY-MM-DD')>today()}/><DatePicker.RangePicker allowClear={false} value={[dayjs(range[0]),dayjs(range[1])]} format="YYYY-MM-DD" onChange={v=>v?.[0]&&v[1]&&setRange([v[0].format('YYYY-MM-DD'),v[1].format('YYYY-MM-DD')])} disabledDate={v=>v.format('YYYY-MM-DD')>today()}/><RefreshDataButton loading={loading} onClick={()=>setReload(v=>v+1)}>刷新</RefreshDataButton></>;
  const quickView=quick&&<><div className="sales-period">统计 {quick.startDate} 至 {quick.endDate} <Tag color="green">CRM 汇总</Tag></div><CrmDataStatus data={{...quick,source:'CRM_GATEWAY'}}/>{priorError&&<Alert type="warning" message={priorError} action={<Button size="small" onClick={()=>setPriorReload(value=>value+1)}>重试上期</Button>}/>}<div className="sales-overview">{[{label:'成交金额',key:'gmv',value:quick.summary.gmv,unit:'元'},{label:'成交订单数',key:'deal_orders',value:quick.summary.deal_orders,unit:'单'},{label:'客单价',key:'average_order_value',value:quick.summary.average_order_value,unit:'元'},{label:'平均成交周期',key:'cycle_days',value:null,unit:'天'}].map(item=>{const before=(quick.currentSnapshot?undefined:priorData?.[item.key as keyof Overview]) as number|null|undefined;return <div className="sales-kpi" key={item.label}><label>{item.label}</label><strong>{item.value==null?(item.key==='cycle_days'?(tab==='MEMBER'?'—':error?'待确认':'读取中'):'—'):number(item.value)} <em>{item.value==null?'':item.unit}</em></strong><p>{quick.currentSnapshot?'本期数据仍在更新':tab==='MEMBER'?(item.key==='cycle_days'?'周期见项目分析':'上期比较见成员表'):!priorData?priorPrompt:before==null?'上期暂无有效样本':`上期 ${number(before)} ${item.unit}`}</p><small>{item.value==null||before==null?'—':`较上期 ${comparison(item.value,before)}`}</small></div>;})}</div></>;
  const sectionTabs=<div className="sales-detail-heading sales-section-tabs"><Segmented className="sales-project-tabs" aria-label="成交分析模块" value={tab} onChange={value=>{setTab(String(value));setSearch('');}} options={[{label:'派单项目',value:'DISPATCH'},{label:'成交项目',value:'DEAL'},...(!personal?[{label:'成员贡献',value:'MEMBER'}]:[])]}/><Space wrap><Input allowClear placeholder={tab==='MEMBER'?'搜索成员':'搜索项目'} value={search} onChange={event=>setSearch(event.target.value)} style={{width:220}}/>{projectActive&&!showPrior&&<Button onClick={()=>setShowPrior(true)}>查看上期对比</Button>}</Space></div>;
  const memberView=<>{quickView}<div className="sales-detail"><p className="sales-definition">包含当前在职、启用的组长和组员，按 CRM 绑定渠道统计。团队数据按渠道去重，贡献占比以团队成交金额为分母。</p>{memberError&&<Alert type="warning" showIcon message={memberError} action={<Button onClick={()=>setMemberReload(value=>value+1)}>重试成员贡献</Button>}/>}<BoundedTable loading={memberLoading} rowKey="id" pagination={false} columns={memberColumns} dataSource={(members??[]).filter(member=>member.name.includes(search))} scroll={{x:950}} locale={{emptyText:memberError?'成员数据待确认':<Empty description="所选周期暂无成员贡献数据"/>}}/>{members&&quick&&!quick.currentSnapshot&&Math.abs(members.filter(member=>member.status==='SUCCESS').reduce((sum,member)=>sum+(member.current?.gmv??0),0)-quick.summary.gmv)>.01&&<Alert type="info" message="成员金额合计与团队去重金额不一致，可能存在重复绑定、渠道归属重叠或成员数据缺失；贡献占比不强行归一。"/>}</div></>;
  return <section className="sales-board">
    <div className="sales-toolbar"><div><h3>{personal?'个人成交看板':'成交看板'}</h3><p>{sharedFilters?'使用数据中心上方的范围和日期筛选。':'看清项目表现，把精力放在有依据的方向上。'}</p></div>{sharedFilters?<RefreshDataButton loading={loading} onClick={()=>setReload(v=>v+1)}>刷新成交看板</RefreshDataButton>:<><Space className="sales-filter-controls" wrap>{salesFilters}</Space><Button className="mobile-filter-trigger" onClick={()=>setFiltersOpen(true)}>筛选与时间</Button></>}</div>
    {!sharedFilters&&<Drawer className="mobile-filter-drawer" title="成交看板筛选" placement="bottom" height="auto" open={filtersOpen} onClose={()=>setFiltersOpen(false)}><Space direction="vertical" style={{width:'100%'}}>{salesFilters}</Space></Drawer>}
    {sectionTabs}
    {quickError&&!quick&&<Alert type="warning" showIcon message={quickError} action={<Button onClick={()=>setSummaryReload(value=>value+1)}>重试成交汇总</Button>}/>}
    {tab==='MEMBER'?memberView:loading?(quick?<>{quickView}<FeedbackState kind="loading" title="成交汇总已加载" detail={priorError?'项目与成交周期正在读取；上期对比可重试':'项目与成交周期正在读取，可先切换查看成员贡献'}/></>:<FeedbackState kind="loading" title="正在查询 CRM 成交数据" detail="成交金额、项目和周期会按所选时间范围读取"/>):error?<>{quickView}<FeedbackState kind="error" title="成交明细暂时无法读取" detail={error} onRetry={()=>setReload(value=>value+1)}/></>:data?<><div className="sales-period">统计 {data.startDate} 至 {data.endDate} {showPrior&&<span>对比 {data.previousStart} 至 {data.previousEnd}</span>}<Tag color="green">CRM 数据</Tag></div><CrmDataStatus data={{...data,source:'CRM_GATEWAY'}}/>{priorError&&<Alert type="warning" message={priorError} action={<Button size="small" onClick={()=>setPriorReload(value=>value+1)}>重试上期</Button>}/>}
      <div className="sales-overview">{[{label:'成交金额',key:'gmv',unit:'元'},{label:'成交订单数',key:'deal_orders',unit:'单'},{label:'客单价',key:'average_order_value',unit:'元'},{label:'平均成交周期',key:'cycle_days',unit:'天'}].map(({label,key,unit})=>{const now=data.current[key as keyof Overview] as number|null|undefined;const before=priorData?.[key as keyof Overview] as number|null|undefined;return <div className="sales-kpi" key={key}><label>{label}</label><strong>{now==null?'暂无':number(now)} <em>{now==null?'':unit}</em></strong><p>{!priorData?priorPrompt:before==null?'上期暂无有效样本':`上期 ${number(before)} ${unit}`}</p><small>{now==null||before==null?'—':key==='cycle_days'?`较上期${now<before?'缩短':'增加'} ${number(Math.abs(now-before))} 天`:`较上期 ${comparison(now,before)}`}</small></div>})}</div>
      {data.current.project_cycle_warning&&<p className="sales-definition">{data.current.project_cycle_warning}</p>}<div className="sales-cycle-note">周期：订单关联派单日期 → 该笔成交日期 · 有效样本 {data.current.cycle_samples??0}/{data.current.deal_orders} 单{data.current.cycle_buckets?.length===3?` · 7 天内 ${data.current.cycle_buckets[0]} 单 / 8–30 天 ${data.current.cycle_buckets[1]} 单 / 30 天以上 ${data.current.cycle_buckets[2]} 单。`:` · 当前为本期派单客群的周期；周期分段暂未提供。`}缺失日期或日期异常不计入周期。</div>
      <div className="sales-detail">
      <p className="sales-definition">{tab==='DISPATCH'?'按本期实际派单时间统计，客户去重并归入本期最早派单项目（含以前录入客户），关联本期有效成交。仅统计这批派单客户的成交，金额不一定等于成交概览。':'DEAL'===tab?'按本期成交记录及项目明细金额统计；金额占比以项目明细合计为分母。同一订单含多个项目时，订单数和人数不可相加。':'包含当前在职、启用的组长和组员，按 CRM 绑定渠道统计。团队数据按渠道去重，贡献占比以团队成交金额为分母。'}</p>
      {<BoundedTable key={tab} rowKey="id" columns={columns} pagination={false} dataSource={filterProjects(projects,search)} scroll={{x:1050}} locale={{emptyText:<Empty description="所选周期暂无该类项目数据"/>}} expandable={tab==='DISPATCH'?{defaultExpandAllRows:false,rowExpandable:row=>Boolean(row.children?.length)}:undefined}/>}
      </div><div className="sales-footnote">仅列出当前周期有记录的项目；上期无数据标记“新增”。小样本排名不代表稳定效果，建议结合成交率、金额和周期判断。<br/>查询完成：{dayjs(data.updatedAt).format('YYYY-MM-DD HH:mm:ss')} · 使用现有 CRM 接入口径，不额外推算退款或净收入。</div>
    </>:<FeedbackState kind="empty" title="所选周期暂无成交记录" detail="可切换时间范围或渠道后重新查看"/>}
  </section>;
}
