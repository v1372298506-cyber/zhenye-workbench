import {RefreshDataButton} from '../../shared/components/RefreshDataButton';
import {useEffect,useRef,useState} from 'react';
import {Alert,Button,Card,DatePicker,Progress,Segmented,Space,Statistic,Tag,Typography} from 'antd';
import dayjs from 'dayjs';
import {useNavigate} from 'react-router-dom';
import {api} from '../../api';
import {readHomeMetric} from '../home/read-home-metric';
import {MemberProgressPanel} from '../goals/MemberProgressPanel';
import {CrmDataStatus} from '../../shared/components/CrmDataStatus';
import {NewcomerTag} from '../../shared/components/NewcomerTag';
import {newcomerInfo} from '../../newcomer';
import type {Goal,ManagementFollowUp,User} from '../../types';
type Benchmark={memberCount:number;accountAverage:number;privateMessageAverage:number;customerAverage:number|null;conversionRate:number|null};
type BenchmarkResult={benchmark?:Benchmark;syncStatus:'SUCCESS'|'STALE';warning:string|null};
type PersonalData={date:string;accountCount:number;privateMessages:number|null;totalCustomers:number|null;conversionRate:number|null;reportUpdatedAt:string|null;reportStatus:string|null;syncStatus:'SUCCESS'|'STALE'|'MOCK';syncedAt?:string;cacheValidUntil?:string;cacheTtlSeconds?:number;dataAsOf?:string;currentSnapshot?:boolean;warning:string|null};
type DailyGuidance={date:string;month:string;todayActual:number;suggestedToday:number;remainingToday:number|null;dataAsOf?:string;currentSnapshot?:boolean;requiredToday:number;manualDailyTarget:number;onboarding:{dayNumber:number;target:number;stage:'FIRST_WEEK'|'SECOND_WEEK'|'STEADY';label:string};basis:'MANAGER_SET_TARGET';syncStatus:'SUCCESS'|'UNAVAILABLE'};
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
export function PersonalBoards({user,month,setMonth,goals,followUps,updatedAt,todayValid,todayTarget,onReload,homeModules,initialView='DIMENSIONS'}:{user:User;month:string;setMonth:(v:string)=>void;goals:Goal[];followUps:ManagementFollowUp[];updatedAt:string|null|undefined;todayValid:number;todayTarget:number;onReload:()=>Promise<unknown>;homeModules?:string[];initialView?:'DIMENSIONS'|'GOALS'}){
  const nav=useNavigate();const availableViews=[{label:'我的三维看板',value:'DIMENSIONS',module:'HOME_PERSONAL_DIMENSIONS'},{label:'我的目标与进度',value:'GOALS',module:'HOME_PERSONAL_GOALS'},{label:'学习地图',value:'LEARNING',module:'HOME_LEARNING'}].filter(item=>!homeModules||homeModules.includes(item.module));const [view,setView]=useState<string>(()=>availableViews.find(item=>item.value===initialView)?.value??availableViews[0]?.value??'');const [date,setDate]=useState(()=>dayjs(today()).subtract(1,'day').format('YYYY-MM-DD'));
  const [result,setResult]=useState<PersonalData>();const [loading,setLoading]=useState(false);const [error,setError]=useState('');const [reload,setReload]=useState(0);
  const [guidance,setGuidance]=useState<DailyGuidance>();
  const [guidanceError,setGuidanceError]=useState(false);
  const [benchmarks,setBenchmarks]=useState<Partial<Record<'TEAM'|'BRAND',BenchmarkResult>>>({});
  const [benchmarkLoading,setBenchmarkLoading]=useState<Partial<Record<'TEAM'|'BRAND',boolean>>>({});
  const benchmarkEpoch=useRef(0);
  useEffect(()=>{benchmarkEpoch.current++;setBenchmarks({});setBenchmarkLoading({});return()=>{benchmarkEpoch.current++;};},[user.id,date,updatedAt,reload,view]);
  const loadBenchmark=async(scope:'TEAM'|'BRAND')=>{
    const epoch=benchmarkEpoch.current;
    setBenchmarkLoading(previous=>({...previous,[scope]:true}));
    try{const value=await api<BenchmarkResult>(`/metrics/personal-benchmarks?date=${date}&scope=${scope}`);if(epoch===benchmarkEpoch.current)setBenchmarks(previous=>({...previous,[scope]:value}));}
    catch{if(epoch===benchmarkEpoch.current)setBenchmarks(previous=>({...previous,[scope]:{syncStatus:'STALE',warning:'该参考暂时无法读取，请点击重试；本人数据不受影响。'}}));}
    finally{if(epoch===benchmarkEpoch.current)setBenchmarkLoading(previous=>({...previous,[scope]:false}));}
  };
  const benchmarkCell=(scope:'TEAM'|'BRAND',field:keyof Benchmark,unit:string)=>{const value=benchmarks[scope]?.benchmark?.[field];return <span>{benchmarkLoading[scope]?'读取中':typeof value==='number'&&Number.isFinite(value)?`${value} ${unit}`:'—'}</span>;};
  useEffect(()=>{if(!availableViews.some(item=>item.value===view))setView(availableViews[0]?.value??'');},[view,availableViews.map(item=>item.value).join('|')]);
  useEffect(()=>{
    if(view!=='DIMENSIONS')return;
    const controller=new AbortController();
    setResult(undefined);setError('');setLoading(true);
    void readHomeMetric<PersonalData>(`/metrics/personal-dashboard?date=${date}`,controller.signal)
      .then(value=>{if(!controller.signal.aborted)setResult(value);})
      .catch(()=>{if(!controller.signal.aborted)setError('个人数据暂时无法读取，请重试。');})
      .finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return()=>controller.abort();
  },[user.id,date,updatedAt,reload,view]);
  useEffect(()=>{
    if(view!=='DIMENSIONS')return;
    const controller=new AbortController();
    setGuidanceError(false);
    void readHomeMetric<DailyGuidance>('/metrics/daily-guidance',controller.signal)
      .then(value=>{if(!controller.signal.aborted)setGuidance(value);})
      .catch(()=>{if(!controller.signal.aborted){setGuidance(undefined);setGuidanceError(true);}});
    return()=>controller.abort();
  },[user.id,updatedAt,reload,view]);
  const own=followUps.filter(f=>f.memberId===user.id);
  const dailyTargetCard=<Card className="personal-next-action-card" title="今天最重要的事" extra={<Tag color="purple">组长设置 · {guidance?.onboarding?.label??(guidanceError?'派单数据待确认':'正在读取要求')}</Tag>}>
    {guidance?.onboarding?.stage==='FIRST_WEEK'&&guidance.requiredToday===0?<><Alert type="info" showIcon message={`入职第 ${guidance.onboarding.dayNumber} 天：前两周不设派单要求`} description="这周先熟悉工具、话术与日报流程；从第三周起，最低要求会自动切换为每天 2 个首次派单客户。"/><Typography.Text type="secondary" style={{display:'block',marginTop:12}}>手动派单目标可提高系统最低要求。</Typography.Text></>:guidance?<><div className="daily-guidance-grid"><div><Typography.Text type="secondary">今日派单目标</Typography.Text><Statistic value={guidance.suggestedToday} suffix="人"/></div><div><Typography.Text type="secondary">{guidance.currentSnapshot?'截至已派单':'今天已经完成'}</Typography.Text><Statistic value={guidance.todayActual} suffix="人"/></div><div><Typography.Text type="secondary">今天还差</Typography.Text><Statistic value={guidance.remainingToday??'—'} suffix={guidance.remainingToday==null?'':'人'} valueStyle={{color:guidance.remainingToday?'#ef7c45':'#2f9e6f'}}/></div></div>{guidance.currentSnapshot?<CrmDataStatus compact data={{source:'CRM_GATEWAY',syncStatus:'SUCCESS',dataAsOf:guidance.dataAsOf,currentSnapshot:true}}/>:<Progress percent={guidance.suggestedToday?Math.min(100,Math.round(guidance.todayActual/guidance.suggestedToday*100)):100}/>}<Typography.Text type="secondary">入职第 {guidance.onboarding.dayNumber} 天 · 新人最低要求 {guidance.onboarding.target} 人。今日目标由组长在“目标管理”中设置；第22天起最低为4人。</Typography.Text></>:<Typography.Text type="secondary">暂时无法读取今日派单要求，请稍后刷新。</Typography.Text>}
  </Card>;
  return <section>
    <div className="section-title compact-section-title"><Space wrap><Segmented value={view} onChange={v=>setView(String(v))} options={availableViews}/><NewcomerTag value={newcomerInfo(user.joinedAt)}/></Space><Space><Button onClick={()=>nav('/daily-reports')}>填写每日数据</Button><Button onClick={()=>nav('/tasks')}>我的任务</Button></Space></div>
    {view==='DIMENSIONS'&&<><Space wrap style={{marginBottom:18}}><DatePicker allowClear={false} value={dayjs(date)} format="YYYY年MM月DD日" disabledDate={d=>d.format('YYYY-MM-DD')>today()} onChange={d=>d&&setDate(d.format('YYYY-MM-DD'))}/><RefreshDataButton loading={loading} onClick={()=>setReload(v=>v+1)}>刷新</RefreshDataButton><Typography.Text type="secondary">账号为当前档案；私信与获客按所选日期统计</Typography.Text></Space>
      {error&&<Alert type="error" message={error}/>}<CrmDataStatus data={result ? {...result,source:'CRM_GATEWAY'} : undefined}/>{dailyTargetCard}
      <div className="sales-overview personal-metric-grid">{[['我的运营账号',result?.accountCount,'个'],['所选日私信',result?.privateMessages,'次'],['所选日获客',result?.totalCustomers,'人'],['私信转化率',result?.conversionRate,'%']].map(([label,value,unit])=><Card loading={loading} key={String(label)}><Statistic title={label} value={value==null?'—':value} suffix={unit}/><Typography.Text type="secondary">{label==='我的运营账号'?'正常状态的抖音、小红书账号':label==='私信转化率'?'获客人数 ÷ 私信次数':label==='所选日获客'?'CRM 本人绑定数据':result?.reportUpdatedAt?`提交于 ${dayjs(result.reportUpdatedAt).format('M月D日 HH:mm')}`:'该日未填报'}</Typography.Text></Card>)}</div>
      <Card className="benchmark-comparison" title="我的双基准对标" extra={<Space wrap><Button loading={benchmarkLoading.TEAM} onClick={()=>void loadBenchmark('TEAM')}>查看本组对标</Button><Button loading={benchmarkLoading.BRAND} onClick={()=>void loadBenchmark('BRAND')}>查看整体参考</Button></Space>}><div className="benchmark-comparison-grid"><div><b>指标</b><span>团队平均</span><span>整体参考平均</span></div>{([['运营账号','accountAverage','个'],['所选日私信','privateMessageAverage','次'],['所选日获客','customerAverage','人'],['私信转化率','conversionRate','%']] as const).map(([label,field,unit])=><div key={field}><b>{label}</b>{benchmarkCell('TEAM',field,unit)}{benchmarkCell('BRAND',field,unit)}</div>)}</div>{Object.entries(benchmarks).map(([scope,value])=>value?.warning?<Alert key={scope} type="warning" message={value.warning}/>:null)}<Typography.Text type="secondary">点击后按所选日期读取参考，不影响本人数据展示。团队平均用于判断本组节奏；整体参考不透露其他范围名称。</Typography.Text></Card>
      <Card title="我的跟进目标" style={{marginTop:18}} extra={<Button onClick={()=>nav('/tasks')}>执行 / 提交验收</Button>}><div className="desktop-scroll-list">{own.length?own.map(f=><div key={f.id} style={{padding:'14px 0',borderBottom:'1px solid #f0edf6'}}><Tag color={f.status==='GREEN'?'green':f.status==='RED'?'red':'gold'}>{f.status==='GREEN'?'已完成':f.status==='RED'?'已逾期':'跟进中'}</Tag><b>{{ACCOUNT_COUNT:'账号数量',PRIVATE_MESSAGES:'私信数量',SPEECH_QUALITY:'话术效果'}[f.dimension]} → {f.targetValue}</b><p>{f.note}</p><Typography.Text type="secondary">截止 {dayjs(f.dueAt).format('M月D日 HH:mm')} · 当前跟进状态，不随上方历史日期改变</Typography.Text></div>):<Typography.Text type="secondary">暂无跟进目标</Typography.Text>}</div></Card>
    </>}
    {view==='GOALS'&&<><Space style={{marginBottom:18}}><DatePicker picker="month" allowClear={false} value={dayjs(month)} format="YYYY年M月" onChange={v=>v&&setMonth(v.format('YYYY-MM'))}/><Tag>只读目标</Tag></Space><MemberProgressPanel personal key={user.id} month={month} teamId={user.teamId??''} members={[user]} goals={goals.filter(g=>g.scope==='USER'&&g.userId===user.id)} onSaved={onReload}/></>}
    {view==='LEARNING'&&<Card className="personal-learning-home" title="我的学习地图" extra={<Button type="primary" onClick={()=>nav('/learning')}>进入学习地图</Button>}><Typography.Paragraph type="secondary">按学习路径完成实操并提交验收。学习内容由超管统一配置，组长通过后才会计入学习完成率。</Typography.Paragraph><Space wrap><Tag color="purple">学习 → 实操 → 验收</Tag><Button onClick={()=>nav('/learning')}>查看课程与进度</Button></Space></Card>}
  </section>;
}
