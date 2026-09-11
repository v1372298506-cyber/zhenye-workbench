import {useEffect,useState} from 'react';
import {Alert,Button,Card,DatePicker,Progress,Segmented,Space,Statistic,Tag,Typography} from 'antd';
import dayjs from 'dayjs';
import {useNavigate} from 'react-router-dom';
import {api} from './api';
import {SalesBoard} from './SalesBoard';
import {MemberProgressPanel} from './MemberProgressPanel';
import {CrmDataStatus} from './CrmDataStatus';
import type {Goal,ManagementFollowUp,User} from './types';
type Benchmark={memberCount:number;accountAverage:number;privateMessageAverage:number;customerAverage:number;conversionRate:number};
type PersonalData={date:string;accountCount:number;privateMessages:number|null;totalCustomers:number|null;conversionRate:number|null;reportUpdatedAt:string|null;reportStatus:string|null;syncStatus:'SUCCESS'|'STALE'|'MOCK';syncedAt?:string;cacheValidUntil?:string;cacheTtlSeconds?:number;warning:string|null;teamBenchmark:Benchmark;brandBenchmark:Benchmark&{brand:'ZHENYAN'|'YEMEI'}};
type DailyGuidance={date:string;month:string;target:number;monthActual:number;todayActual:number;suggestedToday:number;remainingToday:number;remainingOperatingDays:number;basis:'CALENDAR_DAYS';syncStatus:'SUCCESS'|'UNAVAILABLE'};
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
export function PersonalBoards({user,month,setMonth,goals,followUps,updatedAt,todayValid,todayTarget,onReload,homeModules}:{user:User;month:string;setMonth:(v:string)=>void;goals:Goal[];followUps:ManagementFollowUp[];updatedAt:string|null|undefined;todayValid:number;todayTarget:number;onReload:()=>Promise<unknown>;homeModules?:string[]}){
  const nav=useNavigate();const availableViews=[{label:'我的三维看板',value:'DIMENSIONS',module:'HOME_PERSONAL_DIMENSIONS'},{label:'我的目标与进度',value:'GOALS',module:'HOME_PERSONAL_GOALS'},{label:'我的成交看板',value:'SALES',module:'HOME_PERSONAL_SALES'}].filter(item=>!homeModules||homeModules.includes(item.module));const [view,setView]=useState('DIMENSIONS');const [date,setDate]=useState(()=>dayjs(today()).subtract(1,'day').format('YYYY-MM-DD'));
  const [result,setResult]=useState<PersonalData>();const [loading,setLoading]=useState(false);const [error,setError]=useState('');const [reload,setReload]=useState(0);
  const [guidance,setGuidance]=useState<DailyGuidance>();
  useEffect(()=>{if(!availableViews.some(item=>item.value===view))setView(availableViews[0]?.value??'DIMENSIONS');},[view,availableViews.map(item=>item.value).join('|')]);
  useEffect(()=>{if(view!=='DIMENSIONS')return;let live=true;setResult(undefined);setError('');setLoading(true);
    api<PersonalData>(`/metrics/personal-dashboard?date=${date}`).then(r=>{if(live)setResult(r);}).catch(()=>{if(live)setError('个人数据加载失败，请重试');}).finally(()=>{if(live)setLoading(false);});
    return()=>{live=false;};
  },[user.id,date,updatedAt,reload,view]);
  useEffect(()=>{let live=true;api<DailyGuidance>('/metrics/daily-guidance').then(value=>{if(live)setGuidance(value);}).catch(()=>{if(live)setGuidance(undefined);});return()=>{live=false;};},[user.id,updatedAt,reload]);
  const own=followUps.filter(f=>f.memberId===user.id);
  return <section>
    <div className="section-title compact-section-title"><Segmented value={view} onChange={v=>setView(String(v))} options={availableViews}/><Space><Button onClick={()=>nav('/daily-reports')}>填写每日数据</Button><Button onClick={()=>nav('/tasks')}>我的任务</Button></Space></div>
    {view==='DIMENSIONS'&&<><Space wrap style={{marginBottom:18}}><DatePicker allowClear={false} value={dayjs(date)} format="YYYY年MM月DD日" disabledDate={d=>d.format('YYYY-MM-DD')>today()} onChange={d=>d&&setDate(d.format('YYYY-MM-DD'))}/><Button loading={loading} onClick={()=>setReload(v=>v+1)}>刷新</Button><Typography.Text type="secondary">账号为当前档案；私信与获客按所选日期统计</Typography.Text></Space>
      {error&&<Alert type="error" message={error}/>}<CrmDataStatus data={result ? {...result,source:'CRM_GATEWAY'} : undefined}/>
      <div className="sales-overview" style={{marginBottom:18}}>{[['我的运营账号',result?.accountCount,'个'],['所选日私信',result?.privateMessages,'次'],['所选日获客',result?.totalCustomers,'人'],['私信转化率',result?.conversionRate,'%']].map(([label,value,unit])=><Card loading={loading} key={String(label)}><Statistic title={label} value={value==null?'—':value} suffix={unit}/><Typography.Text type="secondary">{label==='我的运营账号'?'正常状态的抖音、小红书账号':label==='私信转化率'?'获客人数 ÷ 私信次数':label==='所选日获客'?'CRM 本人绑定数据':result?.reportUpdatedAt?`提交于 ${dayjs(result.reportUpdatedAt).format('M月D日 HH:mm')}`:'该日未填报'}</Typography.Text></Card>)}</div>
      {result&&<Card className="benchmark-comparison" title="我的双基准对标"><div className="benchmark-comparison-grid"><div><b>指标</b><span>团队平均</span><span>{result.brandBenchmark.brand==='YEMEI'?'野美':'帧颜'}大盘平均</span></div><div><b>运营账号</b><span>{result.teamBenchmark.accountAverage} 个</span><span>{result.brandBenchmark.accountAverage} 个</span></div><div><b>所选日私信</b><span>{result.teamBenchmark.privateMessageAverage} 次</span><span>{result.brandBenchmark.privateMessageAverage} 次</span></div><div><b>所选日获客</b><span>{result.teamBenchmark.customerAverage} 人</span><span>{result.brandBenchmark.customerAverage} 人</span></div><div><b>私信转化率</b><span>{result.teamBenchmark.conversionRate}%</span><span>{result.brandBenchmark.conversionRate}%</span></div></div><Typography.Text type="secondary">团队平均用于判断本组节奏；品牌大盘平均用于判断在帧颜或野美整体中的水平。</Typography.Text></Card>}
      <Card title="今日建议目标" extra={<Tag color="purple">根据本月目标自动换算</Tag>}>
        {guidance?.target?<><div className="daily-guidance-grid"><div><Typography.Text type="secondary">今日建议有效客资</Typography.Text><Statistic value={guidance.suggestedToday} suffix="人"/></div><div><Typography.Text type="secondary">今天已经完成</Typography.Text><Statistic value={guidance.todayActual} suffix="人"/></div><div><Typography.Text type="secondary">今天还差</Typography.Text><Statistic value={guidance.remainingToday} suffix="人" valueStyle={{color:guidance.remainingToday?'#ef7c45':'#2f9e6f'}}/></div></div><Progress percent={guidance.suggestedToday?Math.min(100,Math.round(guidance.todayActual/guidance.suggestedToday*100)):100}/><Typography.Text type="secondary">本月 {guidance.monthActual}/{guidance.target} 人 · 当前按剩余 {guidance.remainingOperatingDays} 个自然日（含今天）均摊；后续接入排班后可改为真实工作日。</Typography.Text></>:<Typography.Text type="secondary">本月尚未设置有效客资目标，请联系组长或超管设置。</Typography.Text>}
      </Card>
      <Card title="我的跟进目标" style={{marginTop:18}} extra={<Button onClick={()=>nav('/tasks')}>执行 / 提交验收</Button>}><div className="desktop-scroll-list">{own.length?own.map(f=><div key={f.id} style={{padding:'14px 0',borderBottom:'1px solid #f0edf6'}}><Tag color={f.status==='GREEN'?'green':f.status==='RED'?'red':'gold'}>{f.status==='GREEN'?'已完成':f.status==='RED'?'已逾期':'跟进中'}</Tag><b>{{ACCOUNT_COUNT:'账号数量',PRIVATE_MESSAGES:'私信数量',SPEECH_QUALITY:'话术效果'}[f.dimension]} → {f.targetValue}</b><p>{f.note}</p><Typography.Text type="secondary">截止 {dayjs(f.dueAt).format('M月D日 HH:mm')} · 当前跟进状态，不随上方历史日期改变</Typography.Text></div>):<Typography.Text type="secondary">暂无跟进目标</Typography.Text>}</div></Card>
    </>}
    {view==='GOALS'&&<><Space style={{marginBottom:18}}><DatePicker picker="month" allowClear={false} value={dayjs(month)} format="YYYY年M月" onChange={v=>v&&setMonth(v.format('YYYY-MM'))}/><Tag>只读目标</Tag></Space><MemberProgressPanel personal key={user.id} month={month} teamId={user.teamId??''} members={[user]} goals={goals.filter(g=>g.scope==='USER'&&g.userId===user.id)} onSaved={onReload}/></>}
    {view==='SALES'&&<SalesBoard personal key={user.id} teamId={user.teamId??''} month={month}/>}
  </section>;
}
