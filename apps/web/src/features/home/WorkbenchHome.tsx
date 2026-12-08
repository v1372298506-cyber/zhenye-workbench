import { readHomeMetric } from "./read-home-metric";
import { WorkspaceHomeLinks, type WorkspaceDirection } from "../workspace/WorkspaceDirections";
import { RefreshDataButton } from "../../shared/components/RefreshDataButton";
import { monthlyGoalMetrics, isMonthlyGoalMetric } from "../../monthly-goals";
import { BulkSelect } from "../../shared/components/BulkSelect";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import dayjs from "dayjs";
import { ManagerTodayChecklist, type ManagerChecklistItem } from "../manager/ManagerTodayChecklist";
import { ManagerBoardTabs } from "../manager/ManagerBoardTabs";
import { loadManagerView } from "../manager/load-manager-view";
import type { ManagerDashboardRecords } from "../../types";
import { HomeYesterdayLeadCompletion } from "../manager/ManagerYesterdayLeadCompletion";
import { DispatchWarningsEntry } from "../manager/DispatchWarnings";
import { FeedbackState } from "../../shared/components/FeedbackState";
import { scheduleBrandSummary } from "./load-brand-summary";
import { CrmDataStatus } from "../../shared/components/CrmDataStatus";
import { NewcomerTag } from "../../shared/components/NewcomerTag";
import { newcomerInfo } from "../../newcomer";
import { BoundedTable as Table } from "../../shared/components/BoundedTable";
import { monthPace } from "../../goal-progress";
import { AppstoreOutlined, CheckCircleOutlined, ClockCircleOutlined, MessageOutlined, WarningOutlined, GiftOutlined, ReadOutlined } from "@ant-design/icons";
import { Alert, Button, Card, Col, DatePicker, Empty, Flex, Form, Input, InputNumber, Modal, Progress, Row, Segmented, Select, Space, Spin, Skeleton, Statistic, Tag, Typography, message } from "antd";
import { useLocation, useNavigate } from "react-router-dom";
import { api, downloadEvidence, uploadEvidence } from "../../api";
import { canViewFeature, canViewHomeModule, isAdminRole, operatorHomeModuleOptions, roleBrand } from "../../app/access";
import type { TeamRanking, TeamPerformance, RecentDeal, BrandKey, BrandSummary, TeamOverviewRow, ManagementReview, ManagerDashboard, ManagementFollowUp } from "../../types";
import type { WorkspaceData } from "../../app/useWorkspace";
import { isBrandAdminRole, roleLabel } from "../organization/member-role-options";
import { iconMap } from "../apps-admin/AppCatalog";

const { RangePicker } = DatePicker;
const TeamGoalsBoard=lazy(()=>import("../goals/TeamGoalsBoard").then(({TeamGoalsBoard})=>({default:TeamGoalsBoard})));
const PersonalBoards=lazy(()=>import("../personal/PersonalBoards").then(({PersonalBoards})=>({default:PersonalBoards})));
const ManagerCoreWorkspace=lazy(()=>import("../manager/ManagerCoreWorkspace").then(({ManagerCoreWorkspace})=>({default:ManagerCoreWorkspace})));
const structuredFollowUpNote=(problem:string,action:string,commitment:string)=>`【发现的问题】${problem.trim()}\n【约定动作】${action.trim()}\n【组员承诺】${commitment.trim()}`;
const parseFollowUpNote=(note='')=>{const match=note.match(/^【发现的问题】([\s\S]*?)\n【约定动作】([\s\S]*?)\n【组员承诺】([\s\S]*)$/);return match?{problemSummary:match[1],agreedAction:match[2],memberCommitment:match[3]}:{problemSummary:note,agreedAction:'',memberCommitment:''};};


function TrendChart({data}:{data:TeamPerformance['trend']}) {
  const max=Math.max(1,...data.map((item)=>item.validLeads));
  const points=data.map((item,index)=>`${index*(100/Math.max(1,data.length-1))},${92-item.validLeads/max*76}`).join(' ');
  return <div className="trend-chart"><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-label="近六个月有效客资趋势"><defs><linearGradient id="trendFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#6d5dfc" stopOpacity=".26"/><stop offset="1" stopColor="#6d5dfc" stopOpacity="0"/></linearGradient></defs><polygon points={`0,96 ${points} 100,96`} fill="url(#trendFill)"/><polyline points={points} fill="none" stroke="#6d5dfc" strokeWidth="2.3" vectorEffect="non-scaling-stroke"/></svg><div className="trend-labels">{data.map((item)=><div key={item.month}><b>{item.validLeads}</b><span>{dayjs(item.month).format('M月')}</span></div>)}</div></div>;
}

export function MiniTrend({values,color='#6d5dfc'}:{values:number[];color?:string}) {const safe=values.length?values:[0];const max=Math.max(100,...safe),min=Math.min(0,...safe);const points=safe.map((value,index)=>`${index*(100/Math.max(1,safe.length-1))},${90-(value-min)/Math.max(1,max-min)*76}`).join(' ');return <div className="mini-trend"><svg viewBox="0 0 100 100" preserveAspectRatio="none"><polyline points={points} fill="none" stroke={color} strokeWidth="2.5" vectorEffect="non-scaling-stroke"/></svg><span>{safe.length}天记录</span></div>;}

function ScratchAmount({amount,onComplete}:{amount:number;onComplete:()=>void}) {
  const canvasRef=useRef<HTMLCanvasElement>(null);const drawing=useRef(false);const strokes=useRef(0);const [done,setDone]=useState(false);
  useEffect(()=>{const canvas=canvasRef.current;if(!canvas)return;const draw=()=>{const width=canvas.clientWidth,height=canvas.clientHeight,dpr=window.devicePixelRatio||1;canvas.width=width*dpr;canvas.height=height*dpr;const ctx=canvas.getContext('2d');if(!ctx)return;ctx.scale(dpr,dpr);const gradient=ctx.createLinearGradient(0,0,width,height);gradient.addColorStop(0,'#d7b86a');gradient.addColorStop(.5,'#f4dc9c');gradient.addColorStop(1,'#b78d35');ctx.fillStyle=gradient;ctx.fillRect(0,0,width,height);ctx.fillStyle='rgba(55,39,16,.78)';ctx.font='600 15px PingFang SC';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText('刮开涂层 · 揭晓成交金额',width/2,height/2);};requestAnimationFrame(draw);},[]);
  const scratch=(event:React.PointerEvent<HTMLCanvasElement>)=>{if(!drawing.current||done)return;const canvas=canvasRef.current;if(!canvas)return;const rect=canvas.getBoundingClientRect(),dpr=window.devicePixelRatio||1,ctx=canvas.getContext('2d');if(!ctx)return;ctx.save();ctx.setTransform(1,0,0,1,0,0);ctx.globalCompositeOperation='destination-out';ctx.beginPath();ctx.arc((event.clientX-rect.left)*dpr,(event.clientY-rect.top)*dpr,25*dpr,0,Math.PI*2);ctx.fill();ctx.restore();strokes.current++;if(strokes.current>26){setDone(true);onComplete();}};
  return <div className={`scratch-amount ${done?'done':''}`}><div className="scratch-prize"><small>本笔成交</small><b><span>¥</span>{amount.toLocaleString()}</b><em>恭喜成交，继续创造好结果</em></div><canvas ref={canvasRef} onPointerDown={(event)=>{drawing.current=true;event.currentTarget.setPointerCapture(event.pointerId);scratch(event);}} onPointerMove={scratch} onPointerUp={()=>drawing.current=false} onPointerCancel={()=>drawing.current=false}/>{!done&&<button onClick={()=>{setDone(true);onComplete();}}>无法刮动？点击揭晓</button>}</div>;
}

export function Home({data,directions,onOpenDirection}:{data:WorkspaceData;directions:WorkspaceDirection[];onOpenDirection:(key:string)=>void}) {
  const nav = useNavigate();
  const {hash, key:locationKey, state:homeState} = useLocation();
  const [dealSurprise,setDealSurprise]=useState<{delta:number;snapshot:number;deals:RecentDeal[];kind:'CURRENT'|'NEW'}|null>(null);
  const [dealRevealed,setDealRevealed]=useState(false);
  const [dealOpen,setDealOpen]=useState(false);
  const [scratchComplete,setScratchComplete]=useState(false);
  const [adminTeams,setAdminTeams]=useState<TeamOverviewRow[]>([]);
  const [adminTeamId,setAdminTeamId]=useState<string>();
  const [adminRanking,setAdminRanking]=useState<TeamRanking>();
  const [adminPerformance,setAdminPerformance]=useState<TeamPerformance>();
  const [managerDashboard,setManagerDashboard]=useState<ManagerDashboard>();
  const [managerRecords,setManagerRecords]=useState<ManagerDashboardRecords>();
  const [managerChecklistRecords,setManagerChecklistRecords]=useState<ManagerDashboardRecords>();
  const [managerDashboardError,setManagerDashboardError]=useState('');
  const [managerChecklistDashboard,setManagerChecklistDashboard]=useState<ManagerDashboard>();
  const [dashboardDate,setDashboardDate]=useState(()=>localStorage.getItem('zhenye:manager-dashboard-date')??new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(Date.now()-86400000)));
  const [managerBoardView,setManagerBoardView]=useState<'MEMBERS'|'TEAM'>(()=>hash==='#team-goals'||(hash!=='#member-operations'&&localStorage.getItem('zhenye:manager-board')==='TEAM')?'TEAM':'MEMBERS');
  const [myFollowUps,setMyFollowUps]=useState<ManagementFollowUp[]>([]);
  const [followUpOpen,setFollowUpOpen]=useState<{row:ManagerDashboard['rows'][number];alert?:ManagerDashboard['rows'][number]['alerts'][number];followUp?:ManagementFollowUp}>();
  const [followUpSaving,setFollowUpSaving]=useState(false);
  const [evidenceUploading,setEvidenceUploading]=useState(false);
  const [followUpForm]=Form.useForm();
  const [alertAction,setAlertAction]=useState<{row:ManagerDashboard['rows'][number];alert:ManagerDashboard['rows'][number]['alerts'][number]}>();
  const [alertActionForm]=Form.useForm();
  const [brand,setBrand]=useState<BrandKey>('ALL');
  const [brandRange,setBrandRange]=useState<[dayjs.Dayjs,dayjs.Dayjs]>(()=>{const month=dayjs().startOf('month');return [month,dayjs().subtract(1,'day')];});
  const [brandSummary,setBrandSummary]=useState<BrandSummary>();
  const [brandLoading,setBrandLoading]=useState(false);
  const [brandError,setBrandError]=useState(false);
  const [brandGoalOpen,setBrandGoalOpen]=useState(false);
  const [brandGoalForm]=Form.useForm();
  const [effectDays,setEffectDays]=useState<7|30>(7);
  const [reviewOpen,setReviewOpen]=useState(false);
  const [reviewSaving,setReviewSaving]=useState(false);
  const [reviewDetail,setReviewDetail]=useState<ManagementReview>();
  const [reviewForm]=Form.useForm();
  const surpriseInitialized=useRef('');
  const metricMap = Object.fromEntries(data.metrics.map((m) => [m.code, m]));
  const visibleGoals =
    isAdminRole(data.user?.role)
      ? data.goals.filter((g) => g.scope === "TEAM" && g.month===data.selectedMonth)
      : data.goals.filter((g)=>g.month===data.selectedMonth);
  const relevant = visibleGoals
    .map((g) => ({
      ...g,
      current: data.summary?.values[g.metricCode] ?? 0,
      metric: metricMap[g.metricCode],
    }))
    .filter((g) => g.metric);
  const dailyGoal=data.dailyGoals.find((goal)=>goal.userId===data.user?.id);
  const todayValid=data.today?.personal.values.valid_leads??0;
  const todayDispatch=data.today?.personal.currentSnapshot?undefined:data.today?.personal.values.first_dispatch_customers;
  const todayTarget=dailyGoal?.target??0;
  const todayPercent=todayTarget?Math.min(100,Math.round((todayDispatch??0)/todayTarget*100)):0;
  const onboardingAdapting=dailyGoal?.source==='ONBOARDING'&&dailyGoal.onboardingStage==='FIRST_WEEK';
  const todayValues=data.today?.personal.values??{};
  const openAssignedTasks=data.tasks.filter((task)=>task.assigneeId===data.user?.id&&task.status!=='DONE').length;
  const battleSteps=data.battleSteps.map((step)=>({
    ...step,key:step.id,
    description:step.completionType==='DAILY_GOAL'?(onboardingAdapting?'入职前两周适应期，今天不设派单要求':todayTarget?`今日需要完成 ${todayTarget} 个首次派单客户`:'等待组长设置今日目标'):step.completionType==='TASKS_CLOSED'?(openAssignedTasks?`还有 ${openAssignedTasks} 项任务需要处理`:'今日待办已经闭环'):step.description,
    done:step.completionType==='DAILY_GOAL'?onboardingAdapting||todayTarget>0:step.completionType==='TASKS_CLOSED'?openAssignedTasks===0:Number(todayValues[step.metricCode??'']??0)>=step.threshold,
    action:step.actionType==='TASKS'?'查看任务':step.actionType==='APP'?step.appId:null,
  }));
  const battleCompleted=battleSteps.filter((step)=>step.done).length;
  const battlePercent=Math.round(battleCompleted/Math.max(1,battleSteps.length)*100);
  const nextBattleStep=battleSteps.find((step)=>!step.done);
  const runBattleAction=(action:string|null)=>{if(action==='查看任务')return nav('/tasks');const app=data.apps.find((item)=>item.id===action);if(!app)return;app.openMode==='NEW_TAB'?window.open(app.url,'_blank'):nav(`/apps/${app.id}`);};
  const teamAverage=data.today?.benchmark?.values??{};
  const rate=(to:number,from:number)=>from?to/from:0;
  const personalDiagnosis=(()=>{const total=Number(todayValues.total_customers??0),valid=Number(todayValues.valid_leads??0),dispatch=Number(todayValues.first_dispatch_customers??0);const avgTotal=Number(teamAverage.total_customers??0),avgValid=Number(teamAverage.valid_leads??0),avgDispatch=Number(teamAverage.first_dispatch_customers??0);if(avgTotal>0&&total<avgTotal*.8)return {level:'重点提升',title:'今日获客量低于团队平均',detail:`当前 ${total} 条，团队人均 ${avgTotal} 条。先完成获客动作，补足客资入口。`,course:'获客上手'};if(rate(valid,total)+.05<rate(avgValid,avgTotal))return {level:'需要练习',title:'有效客资识别能力需要提升',detail:`当前有效率 ${Math.round(rate(valid,total)*100)}%，建议复习需求判断并使用聊天辅助。`,course:'沟通进阶'};if(todayValues.first_dispatch_customers!==undefined&&teamAverage.first_dispatch_customers!==undefined&&rate(dispatch,total)+.05<rate(avgDispatch,avgTotal))return {level:'需要推进',title:'录入客资到派单转化偏低',detail:`当前派单率 ${Math.round(rate(dispatch,total)*100)}%，重点练习项目判断和推进话术。`,course:'沟通进阶'};if(todayValues.first_dispatch_customers===undefined||teamAverage.first_dispatch_customers===undefined)return {level:'待确认',title:'派单率数据待确认',detail:'首次派单数据暂不可用，已确认的获客、有效客资和派单人数仍可查看。',course:'沟通进阶'};return {level:'状态良好',title:'核心动作达到当前团队节奏',detail:'继续按今日作战流程执行，保持客资、有效和派单的连续性。',course:'入职必修'};})();
  const teamRows=data.teamRanking?.rows??[];const teamRowAvg={total:teamRows.reduce((sum,row)=>sum+row.totalCustomers,0)/Math.max(1,teamRows.length),validRate:teamRows.reduce((sum,row)=>sum+rate(row.validLeads,row.totalCustomers),0)/Math.max(1,teamRows.length),dispatchRate:teamRows.filter(row=>row.firstDispatchCustomers!==undefined).reduce((sum,row)=>sum+rate(row.firstDispatchCustomers!,row.totalCustomers),0)/Math.max(1,teamRows.filter(row=>row.firstDispatchCustomers!==undefined).length)};
  const diagnoseRow=(row:TeamRanking['rows'][number])=>row.totalCustomers<teamRowAvg.total*.8?{label:'获客量不足',color:'red'}:rate(row.validLeads,row.totalCustomers)+.05<teamRowAvg.validRate?{label:'有效率偏低',color:'orange'}:row.firstDispatchCustomers!==undefined&&rate(row.firstDispatchCustomers,row.totalCustomers)+.05<teamRowAvg.dispatchRate?{label:'派单率偏低',color:'gold'}:row.firstDispatchCustomers===undefined?{label:'派单率待确认',color:'default'}:{label:'节奏正常',color:'green'};
  const recommendedAction=(issue:string)=>issue==='获客量不足'?'完成一轮获客工具实操，并提交新增客资截图与过程复盘':issue==='有效率偏低'?'复盘10条客资判断，标记无效原因并提交3条有效沟通案例':issue==='派单率偏低'?'完成项目判断与推进话术练习，并提交3个未派单客户的下一步方案':'保持今日节奏并复盘一个成功案例';
  const managementIssues=teamRows.map((row)=>({row,issue:diagnoseRow(row)})).filter((item)=>item.issue.label!=='节奏正常');
  const goalGaps=teamRows.filter((row)=>{if(row.role!=='OPERATOR')return false;const monthly=data.goals.filter(goal=>goal.scope==='USER'&&goal.userId===row.memberId&&goal.month===data.selectedMonth&&goal.target>0);const monthlyComplete=monthly.some(goal=>isMonthlyGoalMetric(goal.metricCode));return !row.target&&!monthlyComplete;});
  const pendingApprovals=data.tasks.filter((task)=>task.status==='SUBMITTED'&&(task.teamId===data.user?.teamId||task.creatorId===data.user?.id));
  const todayTasks=data.tasks.filter((task)=>task.creatorId===data.user?.id&&dayjs(task.dueAt).isSame(dayjs(),'day'));
  const coveredIssues=managementIssues.filter((item)=>todayTasks.some((task)=>task.assigneeId===item.row.memberId)).length;
  const todayReview=data.managementReviews.find((review)=>review.managerId===data.user?.id);
  const managementSteps=[
    {key:'goals',title:'确认全员今日目标',detail:goalGaps.length?`${goalGaps.length} 人尚未设置目标`:'团队成员今日目标已完整',done:goalGaps.length===0,path:'/metrics'},
    {key:'diagnosis',title:'查看成员能力诊断',detail:!data.teamRanking?'CRM 数据待确认，暂不判断成员能力':managementIssues.length?`发现 ${managementIssues.length} 人需要重点干预`:'团队成员当前节奏正常',done:!!data.teamRanking,path:'#ranking'},
    {key:'intervention',title:'对异常成员安排动作',detail:!data.teamRanking?'CRM 数据待确认，暂不生成干预建议':managementIssues.length?`已覆盖 ${coveredIssues}/${managementIssues.length} 人`:'当前无需额外干预',done:!!data.teamRanking&&(managementIssues.length===0||coveredIssues>=managementIssues.length),path:managementIssues[0]?`/tasks?assigneeId=${managementIssues[0].row.memberId}&issue=${encodeURIComponent(managementIssues[0].issue.label)}`:'/tasks'},
    {key:'approval',title:'完成任务验收',detail:pendingApprovals.length?`${pendingApprovals.length} 项结果等待验收`:'待验收任务已经清零',done:pendingApprovals.length===0,path:'/tasks'},
    {key:'review',title:'提交今日管理复盘',detail:todayReview?`已于 ${dayjs(todayReview.submittedAt).format('HH:mm')} 留痕`:'填写问题、动作、跟进成员和明日计划',done:!!todayReview,path:'#review'},
  ];
  const managementDone=managementSteps.filter((step)=>step.done).length;const managementPercent=Math.round(managementDone/managementSteps.length*100);const nextManagement=managementSteps.find((step)=>!step.done);
  const runManagement=(path:string)=>{if(path==='#review'){openReview();return;}if(path==='#ranking'||path==='#performance'){const section=document.querySelector(path);if(section)section.scrollIntoView({behavior:'smooth',block:'start'});else nav('/data-center');return;}nav(path);};
  const openReview=()=>{reviewForm.setFieldsValue(todayReview??{issueSummary:'',actions:'',followUpMemberIds:[],tomorrowPlan:''});setReviewOpen(true);};
  useEffect(()=>{
    if(data.user?.role!=='MANAGER')return;
    if(hash==='#team-goals')setManagerBoardView('TEAM');
    if(hash==='#member-operations')setManagerBoardView('MEMBERS');
  },[data.user?.role,hash,locationKey]);
  useEffect(()=>{
    if(data.user?.role!=='MANAGER')return;
    if(hash==='#management-review'||(!hash&&data.managementReviewsLoaded&&!todayReview&&!homeState?.dismissReview)){
      reviewForm.setFieldsValue(todayReview??{issueSummary:'',actions:'',followUpMemberIds:[],tomorrowPlan:''});
      setReviewOpen(true);
    }
  },[data.user?.id,data.user?.role,hash,locationKey,homeState?.dismissReview,data.managementReviewsLoaded,todayReview?.id,reviewForm]);
  useEffect(()=>{
    if(!hash||hash==='#management-review')return;
    const frame=requestAnimationFrame(()=>document.getElementById(hash.slice(1))?.scrollIntoView({block:'start'}));
    return ()=>cancelAnimationFrame(frame);
  },[hash,locationKey,managerBoardView]);
  const closeReview=()=>{
    setReviewOpen(false);
    if(hash==='#management-review')nav('/',{replace:true,state:{dismissReview:true}});
  };
  const saveReview=async()=>{const values=await reviewForm.validateFields();setReviewSaving(true);try{await api('/management-reviews',{method:'POST',body:JSON.stringify({date:dayjs().format('YYYY-MM-DD'),...values})});message.success('今日管理复盘已提交并留痕');closeReview();await data.refreshLive();}catch{message.error('复盘保存失败，内容已保留，可稍后重试');}finally{setReviewSaving(false);}};
  useEffect(()=>{if(!isAdminRole(data.user?.role)||!data.referencesLoaded)return;setAdminTeams([]);let active=true;const controller=new AbortController();void api<{rows:TeamOverviewRow[]}>(`/metrics/team-overview?month=${data.selectedMonth}&date=${dayjs().format('YYYY-MM-DD')}`,{signal:controller.signal}).then((result)=>{if(active){setAdminTeams(result.rows);setAdminTeamId((current)=>current&&result.rows.some((row)=>row.teamId===current)?current:result.rows[0]?.teamId);}}).catch(()=>{if(active)message.warning('团队对比暂时无法读取，品牌主看板不受影响。');});return()=>{active=false;controller.abort();};},[data.user?.role,data.user?.id,data.selectedMonth,data.lastUpdated,data.referencesLoaded]);
  useEffect(()=>{if(!isAdminRole(data.user?.role)||!adminTeamId||!data.referencesLoaded)return;setAdminRanking(undefined);setAdminPerformance(undefined);let active=true;const controller=new AbortController();void api<TeamRanking>(`/metrics/team-ranking?teamId=${adminTeamId}&date=${dayjs().format('YYYY-MM-DD')}`,{signal:controller.signal}).then(value=>{if(active)setAdminRanking(value);}).catch(()=>{});void api<TeamPerformance>(`/metrics/team-performance?teamId=${adminTeamId}&month=${data.selectedMonth}`,{signal:controller.signal}).then(value=>{if(active)setAdminPerformance(value);}).catch(()=>{});return()=>{active=false;controller.abort();};},[data.user?.role,data.user?.id,adminTeamId,data.selectedMonth,data.lastUpdated,data.referencesLoaded]);
  useEffect(()=>{if(!isAdminRole(data.user?.role))return;const start=dayjs(data.selectedMonth).startOf('month');const monthEnd=start.endOf('month');const yesterday=dayjs().subtract(1,'day').endOf('day');setBrandRange([start,monthEnd.isAfter(yesterday)&&start.isSame(yesterday,'month')?yesterday:monthEnd]);setBrand(roleBrand(data.user?.role)??'ALL');},[data.user?.role,data.selectedMonth]);
  useEffect(()=>{if(!isAdminRole(data.user?.role))return;const [start,end]=brandRange;setBrandLoading(true);setBrandError(false);setBrandSummary(undefined);return scheduleBrandSummary(signal=>readHomeMetric<BrandSummary>(`/metrics/brand-summary?brand=${roleBrand(data.user?.role)??brand}&startDate=${start.format('YYYY-MM-DD')}&endDate=${end.format('YYYY-MM-DD')}`,signal),setBrandSummary,()=>setBrandError(true),()=>setBrandLoading(false));},[data.user?.role,data.user?.id,brand,brandRange[0].valueOf(),brandRange[1].valueOf(),data.lastUpdated]);
  useEffect(()=>{
    if(data.user?.role!=='MANAGER'||!data.user.teamId)return;
    const controller=new AbortController();
    const checklistDate=dayjs(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())).subtract(1,'day').format('YYYY-MM-DD');
    setManagerDashboard(undefined);setManagerChecklistDashboard(undefined);
    setManagerRecords(undefined);setManagerChecklistRecords(undefined);setManagerDashboardError('');
    void loadManagerView([dashboardDate,checklistDate],()=>!controller.signal.aborted,{
      records:(date,value)=>{if(date===dashboardDate)setManagerRecords(value);if(date===checklistDate)setManagerChecklistRecords(value);},
      dashboard:(date,value)=>{if(date===dashboardDate)setManagerDashboard(value);if(date===checklistDate)setManagerChecklistDashboard(value);},
      failed:date=>{
        if(date===dashboardDate)setManagerDashboardError('当前日期的 CRM 与预警暂时无法读取，请重试。已加载的日报仍可使用。');
      },
    },controller.signal);
    return()=>controller.abort();
  },[data.user?.role,data.user?.id,data.user?.teamId,data.lastUpdated,dashboardDate]);
  useEffect(()=>{if(data.user?.role==='MANAGER'){localStorage.setItem('zhenye:manager-board',managerBoardView);localStorage.setItem('zhenye:manager-dashboard-date',dashboardDate);}},[data.user?.role,managerBoardView,dashboardDate]);
  useEffect(()=>{
    if(data.user?.role!=='OPERATOR')return;
    const controller=new AbortController();
    void api<ManagementFollowUp[]>('/management-follow-ups',{signal:controller.signal})
      .then(items=>{if(!controller.signal.aborted)setMyFollowUps(items);}).catch(()=>{});
    return()=>controller.abort();
  },[data.user?.role,data.user?.id,data.lastUpdated]);
  const dimensionLabel=(dimension:string)=>dimension==='ACCOUNT_COUNT'?'账号数量':dimension==='PRIVATE_MESSAGES'?'私信数量':'话术效果';
  const activeFollowUpDimension=followUpOpen?.followUp?.dimension??followUpOpen?.alert?.dimension;
  const activeFollowUpBaseline=followUpOpen?.followUp?.baselineValue??followUpOpen?.alert?.currentValue??0;
  const activeFollowUpMinimum=activeFollowUpDimension==='SPEECH_QUALITY'?Math.round((activeFollowUpBaseline+.01)*100)/100:Math.floor(activeFollowUpBaseline)+1;
  const activeFollowUpUnit=activeFollowUpDimension==='SPEECH_QUALITY'?'%':activeFollowUpDimension==='ACCOUNT_COUNT'?'个':'次';
  const openFollowUp=(row:ManagerDashboard['rows'][number])=>{const existing=row.followUps.find((item)=>item.status!=='GREEN');const alert=existing?row.alerts.find((item)=>item.dimension===existing.dimension):row.alerts[0];if(!existing&&!alert)return;const dimension=existing?.dimension??alert?.dimension,baseline=existing?.baselineValue??alert?.currentValue??0,minimum=dimension==='SPEECH_QUALITY'?Math.round((baseline+.01)*100)/100:Math.floor(baseline)+1;setFollowUpOpen({row,alert,followUp:existing});followUpForm.setFieldsValue({dimension,targetValue:Math.max(existing?.targetValue??0,alert?.suggestedTarget??0,minimum),dueAt:existing?dayjs(existing.dueAt):dayjs().add(1,'day').hour(18).minute(0).second(0),...parseFollowUpNote(existing?.note??alert?.reason??''),evidenceUrl:existing?.evidenceUrl??''});};
  const saveFollowUp=async()=>{if(!followUpOpen)return;const values=await followUpForm.validateFields();if(Number(values.targetValue)<activeFollowUpMinimum){const text=`目标需高于当前${activeFollowUpBaseline}${activeFollowUpUnit}，最低为 ${activeFollowUpMinimum}${activeFollowUpUnit}`;followUpForm.setFields([{name:'targetValue',errors:[text]}]);message.error(text);return;}setFollowUpSaving(true);try{const path=followUpOpen.followUp?`/management-follow-ups/${followUpOpen.followUp.id}`:'/management-follow-ups';await api(path,{method:followUpOpen.followUp?'PATCH':'POST',body:JSON.stringify({...values,note:structuredFollowUpNote(values.problemSummary,values.agreedAction,values.memberCommitment),memberId:followUpOpen.row.memberId,alertStateId:followUpOpen.alert?.alertStateId,dueAt:values.dueAt.toISOString()})});message.success(followUpOpen.followUp?'跟进目标已更新':'管理跟进已建立，组员已在通知中心收到提醒');setFollowUpOpen(undefined);const result=await api<ManagerDashboard>(`/metrics/manager-dashboard?date=${dashboardDate}`);setManagerDashboard(result);await data.refreshLive();}catch(error){const code=error instanceof Error?error.message:'';message.error(code==='NO_ACTIVE_ALERT'?'当前异常已变化，请刷新看板后重新建立跟进':code==='ACTIVE_FOLLOW_UP_EXISTS'?'该成员此维度已有未完成的跟进，请先更新原工单':code==='INVALID_FOLLOW_UP'?`目标需高于当前${activeFollowUpBaseline}${activeFollowUpUnit}`:'保存失败，请稍后重试');}finally{setFollowUpSaving(false);}};
  const uploadFollowUpEvidence=async(file:File)=>{setEvidenceUploading(true);try{const result=await uploadEvidence(file);followUpForm.setFieldValue('evidenceUrl',result.url);message.success('证据已安全上传');}finally{setEvidenceUploading(false);}};
  const saveAlertAction=async()=>{if(!alertAction)return;try{const values=await alertActionForm.validateFields();await api(`/management-alert-states/${alertAction.alert.alertStateId}/action`,{method:'PATCH',body:JSON.stringify({...values,snoozedUntil:values.snoozedUntil?.format('YYYY-MM-DD')})});message.success(values.disposition==='IGNORED'?'已忽略本次异常':'已暂缓跟进');setAlertAction(undefined);setManagerDashboard(await api<ManagerDashboard>(`/metrics/manager-dashboard?date=${dashboardDate}`));}catch{message.error('处理失败，请稍后重试');}};
  const saveBrandGoals=async()=>{try{const values=await brandGoalForm.validateFields();await api('/admin/brand-goals/batch',{method:'POST',body:JSON.stringify({month:brandRange[0].format('YYYY-MM'),brand,goals:[{metricCode:'first_dispatch_customers',target:values.first_dispatch_customers},{metricCode:'gmv',target:values.gmv}]})});setBrandGoalOpen(false);message.success('渠道目标已保存');const result=await api<BrandSummary>(`/metrics/brand-summary?brand=${brand}&startDate=${brandRange[0].format('YYYY-MM-DD')}&endDate=${brandRange[1].format('YYYY-MM-DD')}`);setBrandSummary(result);}catch{message.error('目标保存失败，请稍后重试');}};
  const openBrandGoals=()=>{const goals=Object.fromEntries((brandSummary?.goals??[]).map((goal)=>[goal.metricCode,goal.target]));brandGoalForm.setFieldsValue(goals);setBrandGoalOpen(true);};
  useEffect(()=>{
    const gmv=data.summary?.values.gmv;if(data.summary?.currentSnapshot||gmv===undefined||data.selectedMonth!==dayjs().format('YYYY-MM')||!data.user)return;
    const key=`zhenye:last-gmv:${data.user.id}:${data.selectedMonth}`;const revealKey=`zhenye:revealed-gmv:${data.user.id}:${data.selectedMonth}`;const current=Number(gmv);const acknowledged=Number(localStorage.getItem(revealKey)??0);
    if(surpriseInitialized.current!==`${key}:${current}`){surpriseInitialized.current=`${key}:${current}`;if(current>acknowledged){const delta=acknowledged?current-acknowledged:current;let covered=0;const deals:RecentDeal[]=[];for(const deal of data.recentDeals){deals.push(deal);covered+=deal.amount;if(covered>=delta)break;}setDealSurprise({delta,snapshot:current,deals,kind:acknowledged?'NEW':'CURRENT'});setDealRevealed(false);setScratchComplete(false);}else{setDealSurprise(null);setDealRevealed(true);}}
    localStorage.setItem(key,String(current));
  },[data.summary?.currentSnapshot,data.summary?.values.gmv,data.selectedMonth,data.user?.id,data.recentDeals]);
  const scratchDeal=dealSurprise?.deals.find((deal)=>deal.amount>=50_000);
  const overviewSummary=isAdminRole(data.user?.role)&&brandSummary?brandSummary.month:data.summary;
  const overviewReliable=overviewSummary?.syncStatus==='SUCCESS'&&!overviewSummary.warning;
  const effectivenessTeam=data.effectiveness?.teams.find((team)=>team.teamId===data.user?.teamId)??data.effectiveness?.teams[0];
  const selfEffectiveness=effectivenessTeam?.members.find((member)=>member.memberId===data.user?.id);
  const effectivenessStatus=(status:string)=>status==='AVERAGE_REACHED'?{label:'已达团队平均',color:'green'}:status==='NEAR_AVERAGE'?{label:'接近团队平均',color:'gold'}:{label:'需要重点提升',color:'red'};
  const recentTrend=<T extends {date:string}>(items:T[])=>(items??[]).slice(-effectDays);
  const acknowledgeDeal=()=>{if(!dealSurprise||!data.user)return;localStorage.setItem(`zhenye:revealed-gmv:${data.user.id}:${data.selectedMonth}`,String(dealSurprise.snapshot));setDealRevealed(true);};
  const revealDeal=()=>{if(!scratchDeal)acknowledgeDeal();setDealOpen(true);};
  const compactRole=String(data.user?.role??'');
  const loadingNotice=<>{Object.keys(data.liveErrors).length>0&&<Alert type="warning" showIcon message="部分模块暂时无法读取" description={Object.values(data.liveErrors).join(' ')} action={<Button onClick={()=>{void data.refreshLive();if(data.referencesLoaded)void data.loadReferences();}}>重试</Button>}/>}<Space wrap style={{marginBottom:12}}><Button loading={data.referenceLoading} onClick={()=>void data.loadReferences()}>{data.referencesLoaded?'刷新经营分析 / 成交提醒':'按需查看经营分析 / 成交提醒'}</Button><Typography.Text type="secondary">参考分析独立加载，不阻塞核心数据。</Typography.Text></Space></>;
  const beijingHour=Number(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Shanghai',hour:'2-digit',hourCycle:'h23'}).format(new Date()));
  const greeting=beijingHour<6?'凌晨好':beijingHour<12?'早上好':beijingHour<18?'下午好':'晚上好';
  const compactWelcome=<section className="welcome compact-welcome"><div><Typography.Text className="eyebrow">{roleLabel[data.user!.role]}</Typography.Text><Typography.Title level={1}>{greeting}，{data.user!.name}</Typography.Title><Typography.Paragraph>{data.user?.role==='MANAGER'?'先处理异常，再盯进度，最后完成复盘。':'只看今天最重要的目标和下一步行动。'}</Typography.Paragraph></div><div className="hero-actions"><div className="date-card"><ClockCircleOutlined/> {dayjs().format('M月D日 · dddd')}</div><RefreshDataButton className="hero-refresh" loading={data.refreshing} onClick={()=>void data.refreshLive()}>刷新数据</RefreshDataButton></div></section>;
  if(compactRole==='OPERATOR')return <div className="page home-page compact-home">
    {compactWelcome}
    <WorkspaceHomeLinks directions={directions} onOpen={onOpenDirection}/>
    {data.user?.departmentAdmin?<HomeYesterdayLeadCompletion user={data.user} updatedAt={data.lastUpdated}/>:data.user?.teamId&&<DispatchWarningsEntry
      scopeKey={`${data.user.id}:${data.user.role}`} personal/>}
    {Object.keys(data.liveErrors).length>0&&<Alert type="warning" message="部分模块暂时无法读取" description={Object.values(data.liveErrors).join(' ')} action={<Button onClick={()=>void data.refreshLive()}>重试</Button>}/>}
    <div className="workspace-home-anchor" id={hash==='#personal-goals'?'personal-goals':'personal-operations'}><Suspense fallback={<FeedbackState kind="loading" title="正在打开个人工作台" detail="首次打开会加载个人看板"/>}><PersonalBoards key={hash} initialView={hash==='#personal-goals'?'GOALS':'DIMENSIONS'} user={data.user!} month={data.selectedMonth} setMonth={data.setSelectedMonth} goals={data.goals} followUps={myFollowUps} updatedAt={data.lastUpdated} todayValid={todayValid} todayTarget={todayTarget} onReload={data.reload} homeModules={operatorHomeModuleOptions.filter(item=>canViewHomeModule(data.user,item.value)&&(item.value!=='HOME_LEARNING'||canViewFeature(data.user,'LEARNING'))).map(item=>item.value)}/></Suspense></div>
  </div>;
  if(compactRole==='MANAGER'){
    const teamOperators=data.members.filter((member)=>member.active&&member.teamId===data.user?.teamId&&member.role==='OPERATOR');
    const dashboardRows=managerDashboard?.rows??[];
    const dashboardTotals={accounts:dashboardRows.reduce((sum,row)=>sum+row.accountCount,0),messages:dashboardRows.reduce((sum,row)=>sum+row.privateMessages,0),customers:dashboardRows.reduce((sum,row)=>sum+row.totalCustomers,0)};
    const monthStart=dayjs(data.selectedMonth).startOf('month');
    const timeProgress=Math.round(monthPace(data.selectedMonth).percent);
    const checklistRows=managerChecklistDashboard?.rows??managerChecklistRecords?.rows??[];
    const reportsReady=!!(managerChecklistDashboard||managerChecklistRecords);
    const assessmentReady=!!managerChecklistDashboard&&managerChecklistDashboard.rows.every(row=>row.onLeave||row.crmReadable&&row.dataStatus==='COMPLETE'&&row.light!=='GRAY');
    const missingYesterday=checklistRows.filter(row=>!row.onLeave&&!row.reportUpdatedAt);
    const reviewYesterday=checklistRows.filter(row=>!row.onLeave&&row.reportStatus&&row.reportStatus!=='APPROVED');
    const attentionRows=[...(managerChecklistDashboard?.rows??[])].filter(row=>row.light==='RED'||row.light==='YELLOW').sort((a,b)=>(a.light==='RED'?0:1)-(b.light==='RED'?0:1));
    const names=(rows:Array<{name:string}>)=>rows.slice(0,3).map(row=>row.name).join('、')+(rows.length>3?`等${rows.length}人`:'');
    const checklistItems:ManagerChecklistItem[]=[
      {key:'reports',title:'核对昨日经营填报',detail:!reportsReady?'正在读取昨日填报':missingYesterday.length?`${names(missingYesterday)}尚未提交`:reviewYesterday.length?`${names(reviewYesterday)}等待核验`:'昨日填报已提交并完成核验',done:reportsReady&&missingYesterday.length===0&&reviewYesterday.length===0,priority:missingYesterday.length?'URGENT':'NORMAL',actionLabel:'进入核验',onAction:()=>nav('/daily-reports')},
      {key:'goals',title:'补齐今日有效客资目标',detail:goalGaps.length?`${names(goalGaps)}尚未设置今日目标`:'本组成员今日目标已完整',done:goalGaps.length===0,priority:'NORMAL',actionLabel:'设置目标',onAction:()=>nav('/metrics')},
      {key:'followups',title:'处理异常成员',detail:attentionRows.length?`${names(attentionRows)}需要建立或更新跟进`:!assessmentReady?'CRM 与预警待确认，暂不能判断是否闭环':'昨日经营异常已全部闭环',done:assessmentReady&&attentionRows.length===0,priority:attentionRows.some(row=>row.light==='RED')?'URGENT':'NORMAL',actionLabel:attentionRows.length?'开始跟进':'重新核对',onAction:()=>attentionRows[0]?openFollowUp(attentionRows[0]):void data.refreshLive()},
      {key:'approvals',title:'验收成员任务',detail:pendingApprovals.length?`${pendingApprovals.length}项执行结果等待确认`:'待验收任务已清零',done:pendingApprovals.length===0,priority:pendingApprovals.length?'URGENT':'ROUTINE',actionLabel:'去验收',onAction:()=>nav('/tasks')},
      {key:'review',title:'完成今日管理复盘',detail:todayReview?`已于${dayjs(todayReview.submittedAt).format('HH:mm')}提交，可继续修改`:'记录问题、采取的动作和明日计划',done:!!todayReview,priority:'ROUTINE',actionLabel:todayReview?'查看复盘':'提交复盘',onAction:openReview},
    ];
    return <div className={`page home-page compact-home manager-focus-home board-${managerBoardView.toLowerCase()}`}>
      {compactWelcome}
      <WorkspaceHomeLinks directions={directions} onOpen={onOpenDirection}/>
      {loadingNotice}
      <div className="manager-priority-panels">
      <ManagerTodayChecklist anchorId="manager-checklist" date={managerChecklistDashboard||managerChecklistRecords?dayjs((managerChecklistDashboard??managerChecklistRecords)!.date).format('M月D日'):'昨日'} items={checklistItems.filter(item=>(item.key!=='goals'||canViewFeature(data.user,'METRICS'))&&(item.key!=='followups'||canViewFeature(data.user,'FOLLOW_UPS'))&&(item.key!=='approvals'||canViewFeature(data.user,'TASKS')))} loading={!reportsReady}/>
      <HomeYesterdayLeadCompletion user={data.user!} updatedAt={data.lastUpdated}/>
      </div>
      <div id="member-operations" className="workspace-home-anchor"><Suspense fallback={<Skeleton active paragraph={{rows:4}}/>}><ManagerCoreWorkspace view={managerBoardView} onView={setManagerBoardView} date={dashboardDate} onDateChange={setDashboardDate} dashboard={managerDashboard} records={managerRecords} error={managerDashboardError} onRetry={()=>void data.refreshLive()} allowFollowUps={canViewFeature(data.user,'FOLLOW_UPS')} onFollowUp={openFollowUp} onAlert={(row,alert)=>{setAlertAction({row,alert});alertActionForm.setFieldsValue({disposition:'SNOOZED',reason:'',snoozedUntil:dayjs().add(1,'day')});}} onOpenReports={(row)=>nav(row?`/daily-reports?date=${dashboardDate}&memberId=${row.memberId}`:'/daily-reports')} crmSummary={data.summary} monthlyByMember={data.monthlyMembers??Object.fromEntries((effectivenessTeam?.members??[]).map(member=>[member.memberId,member.values]))} monthlyMonth={data.selectedMonth}/></Suspense></div>
      {managerBoardView!=='MEMBERS'&&<div className="section-title compact-section-title"><div><ManagerBoardTabs labels="full" value={managerBoardView} onChange={setManagerBoardView}/><Typography.Text type="secondary">{`${monthStart.format('YYYY年M月')} · 时间进度 ${timeProgress}%`}</Typography.Text></div>{managerBoardView==='TEAM'?<DatePicker picker="month" allowClear={false} value={monthStart} format="YYYY年M月" onChange={(value)=>value&&data.setSelectedMonth(value.format('YYYY-MM'))}/>:null}</div>}
      {managerBoardView==='MEMBERS'?null:<div id="team-goals" className="workspace-home-anchor"><TeamGoalsBoard month={data.selectedMonth} teamId={data.user?.teamId??''} teamName={data.teams.find((team)=>team.id===data.user?.teamId)?.name??'本组'} summary={data.summary} goals={data.goals} members={data.members} effectiveness={data.effectiveness} loading={data.refreshing} editable={canViewFeature(data.user,'METRICS')} onSaved={data.reload}/></div>}
      <Modal title={`${followUpOpen?.followUp?'更新':'建立'}管理工单 · ${followUpOpen?.row.name??''}`} open={!!followUpOpen} onCancel={()=>setFollowUpOpen(undefined)} onOk={()=>void saveFollowUp()} okText={followUpOpen?.followUp?'保存更新':'确认并开始跟进'} confirmLoading={followUpSaving||evidenceUploading} width={680}><Typography.Paragraph type="secondary">系统持续核验对应数据：目标达成自动变绿，超过预计完成时间仍未达成自动变红。</Typography.Paragraph><Form form={followUpForm} layout="vertical"><Row gutter={14}><Col xs={24} sm={12}><Form.Item label="跟进维度" name="dimension" rules={[{required:true}]}><Select disabled options={[{value:'ACCOUNT_COUNT',label:'账号数量'},{value:'PRIVATE_MESSAGES',label:'私信数量'},{value:'SPEECH_QUALITY',label:'话术效果'}]}/></Form.Item></Col><Col xs={24} sm={12}><Form.Item label="约定提升目标" name="targetValue" rules={[{required:true,message:'请填写高于当前值的目标'}]}><InputNumber min={0} precision={activeFollowUpDimension==='SPEECH_QUALITY'?2:0} style={{width:'100%'}} addonAfter={activeFollowUpDimension==='SPEECH_QUALITY'?'%':activeFollowUpDimension==='ACCOUNT_COUNT'?'个':'次'}/></Form.Item></Col></Row><Form.Item label="发现的问题" name="problemSummary" rules={[{required:true,message:'请确认本次异常问题'}]}><Input.TextArea rows={2} maxLength={200} showCount/></Form.Item><Form.Item label="约定动作" name="agreedAction" rules={[{required:true,message:'请写明组员接下来要做什么'}]}><Input.TextArea rows={2} maxLength={300} showCount placeholder="例如：今天新增1个抖音账号并完成主页资料"/></Form.Item><Form.Item label="组员承诺" name="memberCommitment" rules={[{required:true,message:'请记录双方确认的完成承诺'}]}><Input.TextArea rows={2} maxLength={200} showCount placeholder="例如：组员已确认明日18点前完成"/></Form.Item><Form.Item label="预计完成时间" name="dueAt" rules={[{required:true,message:'请选择完成时间'}]}><DatePicker showTime format="YYYY年M月D日 HH:mm" style={{width:'100%'}} disabledDate={(value)=>value.isBefore(dayjs(),'day')}/></Form.Item><Form.Item label="录音或截图证据（可选）" extra="支持图片、录音和 PDF，单个文件不超过12MB；仅本人、本组组长和超管可读取"><Space direction="vertical" style={{width:'100%'}}><input type="file" accept="image/png,image/jpeg,image/webp,audio/mpeg,audio/mp4,audio/wav,application/pdf" disabled={evidenceUploading} onChange={event=>{const file=event.target.files?.[0];if(file)void uploadFollowUpEvidence(file);event.currentTarget.value='';}}/><Form.Item noStyle shouldUpdate={(previous,current)=>previous.evidenceUrl!==current.evidenceUrl}>{({getFieldValue})=><Space.Compact style={{width:'100%'}}><Form.Item name="evidenceUrl" noStyle><Input readOnly placeholder={evidenceUploading?'正在上传…':'尚未上传证明'}/></Form.Item>{getFieldValue('evidenceUrl')&&<Button onClick={()=>void downloadEvidence(getFieldValue('evidenceUrl'),'管理跟进证明')}>查看</Button>}</Space.Compact>}</Form.Item></Space></Form.Item></Form></Modal>
      <Modal title="提交今日管理复盘" open={reviewOpen} onCancel={closeReview} onOk={()=>void saveReview()} okText="提交并留痕" confirmLoading={reviewSaving} width={620}><Form form={reviewForm} layout="vertical"><Form.Item label="今日发现的问题" name="issueSummary" rules={[{required:true,message:'请填写今日问题'}]}><Input.TextArea rows={2}/></Form.Item><Form.Item label="已采取的管理动作" name="actions" rules={[{required:true,message:'请填写管理动作'}]}><Input.TextArea rows={2}/></Form.Item><Form.Item label="重点跟进成员" name="followUpMemberIds"><BulkSelect allowClear options={teamOperators.map((member)=>({value:member.id,label:member.name}))}/></Form.Item><Form.Item label="明日计划" name="tomorrowPlan" rules={[{required:true,message:'请填写明日计划'}]}><Input.TextArea rows={2}/></Form.Item></Form></Modal>
      <Modal title={`处理异常 · ${alertAction?.row.name??''}`} open={!!alertAction} onCancel={()=>setAlertAction(undefined)} onOk={()=>void saveAlertAction()} okText="确认处理"><Typography.Paragraph><b>{alertAction?.alert.reason}</b></Typography.Paragraph><Typography.Paragraph type="secondary">暂缓适用于请假、账号限流等需稍后恢复的情况；忽略只对本次数据生效。</Typography.Paragraph><Form form={alertActionForm} layout="vertical"><Form.Item label="处理方式" name="disposition" rules={[{required:true}]}><Select options={[{value:'SNOOZED',label:'暂缓至指定日期'},{value:'IGNORED',label:'忽略本次异常'}]}/></Form.Item><Form.Item noStyle shouldUpdate>{({getFieldValue})=>getFieldValue('disposition')==='SNOOZED'?<Form.Item label="暂缓至" name="snoozedUntil" rules={[{required:true}]}><DatePicker disabledDate={value=>value.isBefore(dayjs(),'day')} style={{width:'100%'}}/></Form.Item>:null}</Form.Item><Form.Item label="原因" name="reason" rules={[{required:true,message:'请留下处理原因'}]}><Input.TextArea rows={3} maxLength={200} showCount/></Form.Item></Form></Modal>
    </div>;
  }
  return (
    <div className="page home-page">
      {loadingNotice}
      <section className="welcome">
        <div>
          <Typography.Text className="eyebrow">
            {roleLabel[data.user!.role]}
          </Typography.Text>
          <Typography.Title level={1}>
            {greeting}，{data.user!.name} <NewcomerTag value={newcomerInfo(data.user!.joinedAt)} />
          </Typography.Title>
          <Typography.Paragraph>
            今天也从清晰的目标开始，把好工具变成好结果。
          </Typography.Paragraph>
        </div>
        <div className="hero-actions"><div className="date-card"><ClockCircleOutlined /> {dayjs().format("M月D日 · dddd")}</div><DatePicker className="hero-month" picker="month" allowClear={false} value={dayjs(data.selectedMonth)} format="YYYY年M月" onChange={(value)=>value&&data.setSelectedMonth(value.format('YYYY-MM'))}/>{isAdminRole(data.user?.role)&&<Button icon={<MessageOutlined/>} onClick={()=>nav('/daily-reports')}>数据核验</Button>}<RefreshDataButton className="hero-refresh" loading={data.refreshing} onClick={()=>void data.refreshLive()}>刷新数据</RefreshDataButton><Typography.Text>CRM更新于 {data.summary?.syncedAt?dayjs(data.summary.syncedAt).format('HH:mm:ss'):'--'}</Typography.Text></div>
      </section>
      <WorkspaceHomeLinks directions={directions} onOpen={onOpenDirection}/>
      {isAdminRole(data.user?.role)&&<DispatchWarningsEntry scopeKey={`${data.user!.id}:${data.user!.role}`}/>}
      <Row gutter={[18, 18]}>
        {data.user!.role !== "OPERATOR" && (
          <Col xs={24} lg={16}>
            <Card
              className="panel overview-card"
              title="团队经营概览"
              extra={
                <Tag color={data.summary?.syncStatus === "SUCCESS" ? "green" : "gold"}>
                  {data.summary?.source === "CRM_GATEWAY" ? "CRM 数据网关" : "CRM 模拟数据"}
                </Tag>
              }
            >
              {isAdminRole(data.user?.role)&&<div className="brand-toolbar"><Segmented value={brand} disabled={isBrandAdminRole(data.user?.role)} onChange={(value)=>setBrand(value as BrandKey)} options={isBrandAdminRole(data.user?.role)?[{label:'当前范围',value:roleBrand(data.user?.role)!}]:[{label:'全部',value:'ALL'},{label:'帧颜',value:'ZHENYAN'},{label:'野美',value:'YEMEI'}]}/><RangePicker allowClear={false} value={brandRange} format="YYYY年M月D日" onChange={(values)=>values?.[0]&&values[1]&&setBrandRange([values[0],values[1]])}/></div>}
              <CrmDataStatus data={overviewSummary}/>
              {brandError&&<Alert showIcon type="warning" message="当前范围经营数据暂时无法读取" action={<Button size="small" onClick={()=>void data.refreshLive()}>重试</Button>}/>}
              <Spin spinning={isAdminRole(data.user?.role)&&brandLoading}>
              <Row gutter={16}>
                {[
                  ["总客户", overviewSummary?.values.total_customers, "人"],
                  ["有效客户", overviewSummary?.values.valid_leads, "人"],
                  ["派单客户", overviewSummary?.values.dispatch_customers, "人"],
                  ["有效率", overviewSummary?.values.valid_rate, "%"],
                  ["派单率", overviewSummary?.values.dispatch_rate, "%"],
                  ["成交金额", overviewSummary?.values.gmv, "元"],
                ].map(([n, v, u]) => (
                  <Col xs={12} md={8} key={String(n)} className={`overview-stat ${n==='派单客户'||n==='派单率'?'dispatch-emphasis':''} ${n==='成交金额'&&dealSurprise&&!dealRevealed?'new-deal-active':''}`}>
                    {n==='成交金额'&&dealSurprise&&!dealRevealed&&overviewReliable?<div className="deal-locked"><Typography.Text>成交金额</Typography.Text><div className="masked-amount"><span>¥</span><b>••••••</b></div><button className={`deal-surprise-button ${scratchDeal?'big-deal':''}`} onClick={revealDeal}><span className="deal-live-dot"/><span>{scratchDeal?'大额成交待刮开':dealSurprise.kind==='NEW'?'有一笔新成交':'首次喜报待揭晓'}</span><b>{scratchDeal?'去刮奖':'点击查看'} →</b></button></div>:<Statistic title={n} valueStyle={overviewReliable&&(n==='派单客户'||n==='派单率')?{color:'var(--wb-dispatch)',fontWeight:750}:undefined} value={overviewReliable?Number(v ?? 0):'—'} suffix={overviewReliable?u:''} />}
                  </Col>
                ))}
              </Row>
              </Spin>
            </Card>
          </Col>
        )}
        <Col xs={24} lg={data.user!.role === "OPERATOR" ? 24 : 8}>
          <Card className="panel soft-purple reminder-card" title="今日提醒">
            <Typography.Title level={2}>
              {data.tasks.filter((t) => t.status !== "DONE").length}
            </Typography.Title>
            <Typography.Text>项任务等待处理</Typography.Text>
            <Button type="link" onClick={() => nav("/tasks")}>
              查看任务 →
            </Button>
          </Card>
        </Col>
      </Row>
      {isAdminRole(data.user?.role)&&brandSummary&&<>
        <div className="section-title"><div><Typography.Title level={3}>渠道目标与今日数据</Typography.Title><Typography.Text type="secondary">{isBrandAdminRole(data.user?.role)?'当前范围':brand==='ALL'?'全部（帧颜 + 野美）':brand==='ZHENYAN'?'帧颜渠道':'野美渠道'} · {brandRange[0].format('M月D日')}—{brandRange[1].format('M月D日')}</Typography.Text></div><Button type="primary" onClick={openBrandGoals}>设置目标</Button></div>
        <Row gutter={[18,18]}><Col xs={24} xl={15}><Card className="panel brand-goals-card" title="目标完成率"><Row gutter={[14,14]}>{monthlyGoalMetrics.map((metric)=>{const goal=brandSummary.goals.find((item)=>item.metricCode===metric.code);const actual=overviewReliable?brandSummary.month.values[metric.code]:undefined;const percent=actual==null?undefined:brandSummary.completion[metric.code];return <Col xs={24} md={8} key={metric.code}><div className="brand-goal-item"><Flex justify="space-between"><Typography.Text>{metric.name}</Typography.Text><b>{goal?(percent==null?'待确认':`${percent}%`):'未设置'}</b></Flex><Typography.Title level={4}>{actual?.toLocaleString()??'—'} <small>/ {goal?goal.target.toLocaleString():'--'} {metric.unit}</small></Typography.Title>{percent!=null&&<Progress percent={Math.min(100,percent)} showInfo={false}/>}</div></Col>})}</Row></Card></Col><Col xs={24} xl={9}><Card className="panel brand-today-card" title={`今日数据 · ${dayjs(brandSummary.today.month).format('M月D日')}`}><CrmDataStatus compact data={brandSummary.today}/><Row gutter={[10,12]}>{[['总客户','total_customers'],['有效客户','valid_leads'],['派单客户','dispatch_customers'],['成交客户','deal_customers'],['成交金额','gmv']].map(([name,code])=><Col span={code==='gmv'?24:12} key={code}><Statistic title={name} value={brandSummary.today.syncStatus==='SUCCESS'&&!brandSummary.today.warning?brandSummary.today.values[code]??'—':'—'} suffix={code==='gmv'?'元':'人'}/></Col>)}</Row></Card></Col></Row>
      </>}
      {!isAdminRole(data.user?.role)&&<><div className="section-title"><div><Typography.Title level={3}>今日目标</Typography.Title><Typography.Text type="secondary">按 CRM 今日首次派单去重客户实时计算</Typography.Text></div><Tag color="purple">实时进度</Tag></div>
      <Row gutter={[18,18]}>
        <Col xs={24} lg={data.user?.role==='MANAGER'?12:24}><Card className="goal-card today-goal-card"><Flex justify="space-between" align="center"><div><Typography.Text>今日派单客资</Typography.Text><Typography.Title level={2}>{todayDispatch?.toLocaleString()??'—'} <small>{onboardingAdapting?'· 前两周适应期':`/ ${todayTarget.toLocaleString()} 人`}</small></Typography.Title><Typography.Text>{onboardingAdapting?'入职前两周不设派单要求':todayTarget&&todayDispatch==null?'CRM 数据待确认':todayTarget?`还差 ${Math.max(0,todayTarget-(todayDispatch??0))} 人完成目标`:'尚未设置今日目标'}</Typography.Text></div><Progress type="circle" percent={onboardingAdapting?100:todayPercent} size={92} strokeWidth={9} format={()=>onboardingAdapting?'适应期':todayTarget&&todayDispatch!=null?`${todayPercent}%`:'--'}/></Flex></Card></Col>
        {data.user?.role==='MANAGER'&&<Col xs={24} lg={12}><Card className="panel personal-today-card" title="个人今日数据"><CrmDataStatus compact data={data.today?.personal}/><Row gutter={[10,10]}>{[['总客资',data.today?.personal.values.total_customers],['有效客资',data.today?.personal.values.valid_leads],['派单客户',data.today?.personal.values.dispatch_customers],['成交金额',data.today?.personal.values.gmv]].map(([name,value])=><Col span={12} key={String(name)}><div className="personal-stat"><Statistic title={name} value={data.today?.personal.syncStatus==='SUCCESS'&&!data.today.personal.warning?value??'—':'—'} suffix={name==='成交金额'?'元':'人'}/></div></Col>)}</Row></Card></Col>}
      </Row></>}
      {data.user?.role==='OPERATOR'&&<>
        <div className="section-title"><div><Typography.Title level={3}>新人今日作战台</Typography.Title><Typography.Text type="secondary">跟着标准动作执行，逐步达到团队平均水平</Typography.Text></div><Tag color={battlePercent===100?'green':'purple'}>{battleCompleted}/{battleSteps.length} 已完成</Tag></div>
        <Row gutter={[18,18]}>
          <Col xs={24} lg={9}><Card className="battle-focus-card"><div className="battle-progress"><Progress type="circle" percent={battlePercent} size={108} strokeWidth={8}/><div><Typography.Text>当前重点</Typography.Text><Typography.Title level={3}>{nextBattleStep?.title??'今日动作已完成'}</Typography.Title><Typography.Paragraph>{nextBattleStep?.description??'保持节奏，等待新的客户和任务反馈。'}</Typography.Paragraph></div></div>{nextBattleStep?.action&&<Button type="primary" size="large" block onClick={()=>runBattleAction(nextBattleStep.action)}>立即执行</Button>}<div className="benchmark-line"><span>我的今日有效客资 <b>{Number(todayValues.valid_leads??0)}</b></span><span>团队人均 <b>{Number(data.today?.benchmark?.values.valid_leads??0)}</b></span></div></Card></Col>
          <Col xs={24} lg={15}><Card className="panel battle-list-card" title="今日标准动作"><div className="battle-list">{battleSteps.map((step,index)=><div className={`battle-step ${step.done?'done':nextBattleStep?.key===step.key?'current':''}`} key={step.key}><div className="battle-step-index">{step.done?<CheckCircleOutlined/>:index+1}</div><div className="battle-step-copy"><b>{step.title}</b><span>{step.description}</span></div>{step.done?<Tag color="green">已完成</Tag>:step.action?<Button size="small" onClick={()=>runBattleAction(step.action)}>立即执行</Button>:<Tag>待完成</Tag>}</div>)}</div></Card></Col>
        </Row>
        <Card className="panel ability-diagnosis-card"><Row gutter={[18,18]} align="middle"><Col xs={24} lg={17}><Space direction="vertical" size={8}><Tag color={personalDiagnosis.level==='状态良好'?'green':'orange'}>{personalDiagnosis.level}</Tag><Typography.Title level={3}>{personalDiagnosis.title}</Typography.Title><Typography.Paragraph>{personalDiagnosis.detail}</Typography.Paragraph><div className="diagnosis-metrics"><span>我的有效客资 <b>{Number(todayValues.valid_leads??0)}</b></span><span>团队人均 <b>{Number(teamAverage.valid_leads??0)}</b></span><span>我的派单 <b>{Number(todayValues.dispatch_customers??0)}</b></span><span>团队人均 <b>{Number(teamAverage.dispatch_customers??0)}</b></span></div></Space></Col><Col xs={24} lg={7}><Button type="primary" size="large" block icon={<ReadOutlined/>} onClick={()=>nav('/learning')}>开始针对性训练</Button><Typography.Paragraph type="secondary" style={{marginTop:10,textAlign:'center'}}>推荐阶段：{personalDiagnosis.course}</Typography.Paragraph></Col></Row></Card>
      </>}
      {data.user?.role==='MANAGER'&&<>
        <div className="section-title"><div><Typography.Title level={3}>组长每日管理驾驶舱</Typography.Title><Typography.Text type="secondary">按公司管理标准完成识别、干预、验收和复盘</Typography.Text></div><Tag color={managementPercent===100?'green':'purple'}>{managementDone}/{managementSteps.length} 已完成</Tag></div>
        <Row gutter={[18,18]}><Col xs={24} xl={9}><Card className="management-cockpit"><div className="cockpit-score"><Progress type="dashboard" percent={managementPercent} size={126} strokeColor={{'0%':'#8d7cff','100%':'#55d6a8'}}/><div><Typography.Text>下一项管理动作</Typography.Text><Typography.Title level={3}>{nextManagement?.title??'今日管理动作已闭环'}</Typography.Title><Typography.Paragraph>{nextManagement?.detail??'保持关注团队经营数据，及时处理新的异常。'}</Typography.Paragraph></div></div>{nextManagement&&<Button type="primary" size="large" block onClick={()=>runManagement(nextManagement.path)}>立即处理</Button>}<div className="cockpit-kpis"><span><b>{managementIssues.length}</b> 异常成员</span><span><b>{goalGaps.length}</b> 目标缺失</span><span><b>{pendingApprovals.length}</b> 待验收</span></div></Card></Col><Col xs={24} xl={15}><Card className="panel management-standard-card" title="今日管理标准"><div className="management-standard-list">{managementSteps.map((step,index)=><div className={`management-standard-step ${step.done?'done':'pending'}`} key={step.key}><div className="standard-check">{step.done?<CheckCircleOutlined/>:index+1}</div><div><b>{step.title}</b><Typography.Text type="secondary">{step.detail}</Typography.Text></div>{step.done?<Tag color="green">已完成</Tag>:<Button size="small" onClick={()=>runManagement(step.path)}>去处理</Button>}</div>)}</div></Card></Col></Row>
        <Card id="review" className={`panel management-review-card ${todayReview?'submitted':''}`}><div className="review-heading"><div><Space><Tag color={todayReview?'green':'orange'}>{todayReview?'今日已留痕':'今日待提交'}</Tag><Typography.Title level={4}>管理复盘</Typography.Title></Space><Typography.Paragraph type="secondary">复盘不是浏览数据，必须写下判断、动作和明日计划才算闭环。</Typography.Paragraph></div><Button type="primary" onClick={openReview}>{todayReview?'查看并修改':'提交今日复盘'}</Button></div>{todayReview&&<Row gutter={[16,16]}><Col xs={24} md={8}><div className="review-summary"><span>今日问题</span><b>{todayReview.issueSummary}</b></div></Col><Col xs={24} md={8}><div className="review-summary"><span>已采取动作</span><b>{todayReview.actions}</b></div></Col><Col xs={24} md={8}><div className="review-summary"><span>明日计划</span><b>{todayReview.tomorrowPlan}</b></div></Col></Row>}</Card>
        {data.interventionEffects.length>0&&<Card className="panel intervention-effect-card" title="最近管理干预效果"><div className="intervention-effect-list">{data.interventionEffects.slice(0,4).map((effect)=>{const status=effect.status==='IMPROVED'?{text:'已改善',color:'green'}:effect.status==='RETRY'?{text:'建议二次辅导',color:'red'}:{text:'观察中',color:'blue'};return <div className="intervention-effect" key={effect.taskId}><div><b>{effect.memberName}</b><Typography.Text type="secondary">{effect.diagnosisType}</Typography.Text></div><div className="effect-change"><span>派发前 {effect.baseline}</span><b>→</b><span>当前 {effect.current}</span></div><Tag color={status.color}>{status.text}{effect.change>0?` +${effect.change}`:''}</Tag>{effect.status==='RETRY'&&<Button size="small" onClick={()=>nav(`/tasks?assigneeId=${effect.memberId}&issue=${encodeURIComponent(effect.diagnosisType)}`)}>再次辅导</Button>}</div>})}</div></Card>}
        <div className="section-title" id="ranking"><div><Typography.Title level={3}>团队成员今日进度</Typography.Title><Typography.Text type="secondary">自动识别未达标成员，组长可直接安排跟进</Typography.Text></div><Tag color={(data.teamRanking?.rows.filter((row)=>row.target>0&&row.completionRate<100).length??0)>0?'orange':'green'}>{data.teamRanking?`${data.teamRanking.rows.filter((row)=>row.target>0&&row.completionRate<100).length} 人未达标`:'CRM 待确认'}</Tag></div>
        <Card className="panel ranking-card"><Table rowKey="memberId" pagination={false} dataSource={data.teamRanking?.rows??[]} scroll={{x:920}} columns={[
          {title:'排名',dataIndex:'rank',width:68,render:(value:number)=><span className={`rank-badge rank-${value}`}>{value}</span>},
          {title:'成员',dataIndex:'name',fixed:'left',width:170,render:(value:string,row)=><div><Button type="link" style={{padding:0,fontWeight:700}} onClick={()=>nav(`/members/${row.memberId}`)}>{value}</Button> <NewcomerTag value={row.newcomer}/><br/><Typography.Text type="secondary">{row.role==='MANAGER'?'组长':'业务专员'}</Typography.Text></div>},
          {title:'今日有效客资',dataIndex:'validLeads',width:190,sorter:(a,b)=>a.validLeads-b.validLeads,render:(value:number,row)=><div><b>{value} / {row.target||'--'} 人</b><Progress percent={row.target?Math.min(100,Math.round(row.completionRate)):0} size="small" status={row.target&&row.completionRate<100?'exception':'normal'} format={()=>row.target?`${Math.round(row.completionRate)}%`:'未设目标'}/></div>},
          {title:'总客资',dataIndex:'totalCustomers',sorter:(a,b)=>a.totalCustomers-b.totalCustomers},
          {title:'派单',dataIndex:'dispatchCustomers',sorter:(a,b)=>a.dispatchCustomers-b.dispatchCustomers},
          {title:'成交客户',dataIndex:'dealCustomers',sorter:(a,b)=>a.dealCustomers-b.dealCustomers},
          {title:'成交金额',dataIndex:'gmv',sorter:(a,b)=>a.gmv-b.gmv,render:(value:number)=>`¥${value.toLocaleString()}`},
          {title:'能力诊断',width:120,render:(_,row)=>{const issue=diagnoseRow(row);return <Tag color={issue.color}>{issue.label}</Tag>}},
          {title:'建议动作',width:240,render:(_,row)=>{const issue=diagnoseRow(row);return <Typography.Text type="secondary">{recommendedAction(issue.label)}</Typography.Text>}},
          {title:'管理动作',fixed:'right',width:130,render:(_,row)=>{const issue=diagnoseRow(row);return <Button size="small" type={issue.label!=='节奏正常'?'primary':'default'} onClick={()=>nav(`/tasks?assigneeId=${row.memberId}&issue=${encodeURIComponent(issue.label)}&action=${encodeURIComponent(recommendedAction(issue.label))}`)}>确认并派发</Button>}},
        ]}/></Card>
        <div className="section-title" id="performance"><div><Typography.Title level={3}>团队经营诊断</Typography.Title><Typography.Text type="secondary">从结果看差距，并给出组长当日管理动作</Typography.Text></div><Tag color="blue">{dayjs(data.selectedMonth).format('YYYY年M月')}</Tag></div>
        <Row gutter={[18,18]}>
          <Col xs={24} xl={14}><Card className="panel funnel-card" title="经营转化漏斗"><div className="funnel-list">{data.teamPerformance?.stages.map((stage,index)=><div className="funnel-row" key={stage.key}><div className="funnel-name"><span>{stage.name}</span><b>{stage.value.toLocaleString()} 人</b></div><div className="funnel-track"><div style={{width:`${Math.max(12,100-index*17)}%`}}><span>{index===0?'流入客资':stage.rate==null?'转化待确认':`上一步转化 ${stage.rate}%`}</span></div></div></div>)}</div></Card></Col>
          <Col xs={24} xl={10}><Card className="panel trend-card" title="近6个月有效客资趋势">{data.teamPerformance?.trend?.length?<TrendChart data={data.teamPerformance.trend}/>:<Empty image={Empty.PRESENTED_IMAGE_SIMPLE}/>}</Card></Col>
        </Row>
        <Row gutter={[18,18]} className="diagnosis-bottom">
          <Col xs={24} xl={14}><Card className="panel" title="较上月变化"><Row gutter={[12,12]}>{data.teamPerformance?.comparison.map((item)=>{const labels:Record<string,string>={valid_leads:'有效客资',dispatch_customers:'派单客户',deal_customers:'成交客户',gmv:'成交金额'};const up=item.changeRate>=0;return <Col xs={12} md={6} key={item.key}><div className="compare-item"><Typography.Text type="secondary">{labels[item.key]}</Typography.Text><b>{item.current.toLocaleString()}{item.key==='gmv'?'元':'人'}</b><Tag color={up?'green':'red'}>{up?'+':''}{item.changeRate}%</Tag></div></Col>})}</Row></Card></Col>
          <Col xs={24} xl={10}><Card className="panel alert-card" title={<Space><WarningOutlined/>管理提醒</Space>}>{data.teamPerformance?.alerts.length?data.teamPerformance.alerts.slice(0,3).map((item,index)=><div className="management-alert" key={`${item.title}-${index}`}><Tag color={item.level==='HIGH'?'red':'orange'}>{item.level==='HIGH'?'重点':'关注'}</Tag><div><b>{item.title}</b><Typography.Text type="secondary">{item.detail}</Typography.Text></div></div>):<div className="all-good"><CheckCircleOutlined/> 当前核心指标未发现明显异常</div>}</Card></Col>
        </Row>
      </>}
      {isAdminRole(data.user?.role)&&<>
        <div className="section-title"><div><Typography.Title level={3}>跨团队经营驾驶舱</Typography.Title><Typography.Text type="secondary">统一比较各小组经营结果，并下钻查看任意团队</Typography.Text></div><Space><Tag color="red">{adminTeams.filter((team)=>team.status==='RISK').length} 个风险团队</Tag><Tag color="orange">{adminTeams.filter((team)=>team.status==='ATTENTION').length} 个待关注</Tag></Space></div>
        <Row gutter={[14,14]} className="company-team-summary"><Col xs={12} lg={6}><Card><Statistic title="团队数量" value={adminTeams.length} suffix="组"/></Card></Col><Col xs={12} lg={6}><Card><Statistic title="在岗成员" value={adminTeams.reduce((sum,team)=>sum+team.memberCount,0)} suffix="人"/></Card></Col><Col xs={12} lg={6}><Card><Statistic title="本月成交" value={adminTeams.reduce((sum,team)=>sum+team.gmv,0)} prefix="¥"/></Card></Col><Col xs={12} lg={6}><Card><Statistic title="待处理任务" value={adminTeams.reduce((sum,team)=>sum+team.pendingTasks,0)} suffix="项"/></Card></Col></Row>
        <Card className="panel company-team-table" title="团队经营排名"><Table rowKey="teamId" pagination={false} dataSource={adminTeams} scroll={{x:1380}} rowClassName={(row)=>row.teamId===adminTeamId?'selected-team-row':''} onRow={(row)=>({onClick:()=>setAdminTeamId(row.teamId)})} columns={[
          {title:'排名',dataIndex:'rank',width:64,render:(value:number)=><span className={`rank-badge rank-${value}`}>{value}</span>},{title:'团队',fixed:'left',width:150,render:(_,row)=><div><b>{row.teamName}</b><br/><Typography.Text type="secondary">组长：{row.managerName}</Typography.Text></div>},{title:'状态',width:100,render:(_,row)=><Tag color={row.status==='RISK'?'red':row.status==='ATTENTION'?'orange':'green'}>{row.status==='RISK'?'风险':row.status==='ATTENTION'?'关注':'正常'}</Tag>},{title:'今日目标',width:180,render:(_,row)=><div><b>{row.goalCompletionRate}%</b><Progress percent={Math.min(100,Math.round(row.goalCompletionRate))} size="small" status={row.goalCompletionRate<80?'exception':'normal'}/></div>},{title:'成员',dataIndex:'memberCount',render:(value:number)=>`${value}人`},{title:'总客资',dataIndex:'totalCustomers',sorter:(a,b)=>a.totalCustomers-b.totalCustomers},{title:'有效客资',dataIndex:'validLeads',sorter:(a,b)=>a.validLeads-b.validLeads},{title:'有效率',dataIndex:'validRate',render:(value:number)=>`${value}%`,sorter:(a,b)=>a.validRate-b.validRate},{title:'派单客户',dataIndex:'dispatchCustomers',sorter:(a,b)=>a.dispatchCustomers-b.dispatchCustomers},{title:'派单率',dataIndex:'dispatchRate',render:(value:number|null)=>value==null?'—':`${value}%`,sorter:(a,b)=>(a.dispatchRate??-1)-(b.dispatchRate??-1)},{title:'成交客户',dataIndex:'dealCustomers',sorter:(a,b)=>a.dealCustomers-b.dealCustomers},{title:'GMV',dataIndex:'gmv',render:(value:number)=>`¥${value.toLocaleString()}`,sorter:(a,b)=>a.gmv-b.gmv},{title:'待处理',dataIndex:'pendingTasks',render:(value:number)=><Tag color={value?'orange':'green'}>{value}项</Tag>}
        ]}/></Card>
        <div className="section-title"><div><Typography.Title level={3}>小组经营下钻</Typography.Title><Typography.Text type="secondary">切换团队查看组员表现和经营趋势</Typography.Text></div><Select value={adminTeamId} style={{minWidth:180}} onChange={setAdminTeamId} options={adminTeams.map((team)=>({value:team.teamId,label:`${team.teamName} · ${team.managerName}`}))}/></div>
        <Row gutter={[18,18]}><Col xs={24} xl={14}><Card className="panel" title="成员表现"><Table rowKey="memberId" size="small" pagination={false} dataSource={adminRanking?.rows??[]} columns={[{title:'排名',dataIndex:'rank',width:60},{title:'成员',dataIndex:'name',className:'team-directory-member-column',render:(value,row)=><span>{value} <NewcomerTag value={row.newcomer}/></span>},{title:'有效客资',dataIndex:'validLeads',sorter:(a,b)=>a.validLeads-b.validLeads},{title:'派单',dataIndex:'dispatchCustomers',sorter:(a,b)=>a.dispatchCustomers-b.dispatchCustomers},{title:'成交',dataIndex:'dealCustomers',sorter:(a,b)=>a.dealCustomers-b.dealCustomers},{title:'GMV',dataIndex:'gmv',render:(value:number)=>`¥${value.toLocaleString()}`}]} /></Card></Col><Col xs={24} xl={10}><Card className="panel trend-card" title="近6个月有效客资趋势">{adminPerformance?.trend?.length?<TrendChart data={adminPerformance.trend}/>:<Empty image={Empty.PRESENTED_IMAGE_SIMPLE}/>}</Card></Col></Row>
      </>}
      {selfEffectiveness&&<>
        <div className="section-title"><div><Typography.Title level={3}>我的成长进度 <NewcomerTag value={selfEffectiveness.newcomer}/></Typography.Title><Typography.Text type="secondary">用本月有效客资、派单和成交对比团队人均水平</Typography.Text></div><Space><Segmented size="small" value={effectDays} onChange={(value)=>setEffectDays(value as 7|30)} options={[{label:'近7天',value:7},{label:'近30天',value:30}]}/><Tag color={effectivenessStatus(selfEffectiveness.status).color}>{effectivenessStatus(selfEffectiveness.status).label}</Tag></Space></div>
        <Card className="panel effectiveness-personal"><Row gutter={[18,18]} align="middle"><Col xs={24} lg={7}><div className="effectiveness-score"><Progress type="dashboard" percent={Math.min(100,selfEffectiveness.averageScore)} size={132}/><div><b>{selfEffectiveness.stage}</b><span>入职第 {selfEffectiveness.daysInRole} 天</span><small>{selfEffectiveness.daysToAverage?`第 ${selfEffectiveness.daysToAverage} 天首次达标`:selfEffectiveness.consecutiveBelowDays?`连续 ${selfEffectiveness.consecutiveBelowDays} 天需要提升`:'持续积累达标记录'}</small></div></div><MiniTrend values={recentTrend(selfEffectiveness.trend).map((item)=>item.averageScore)}/></Col><Col xs={24} lg={17}><Row gutter={[12,12]}>{[['有效客资',selfEffectiveness.values.validLeads,effectivenessTeam?.benchmarks.validLeads],['派单客户',selfEffectiveness.values.dispatchCustomers,effectivenessTeam?.benchmarks.dispatchCustomers],['成交金额',selfEffectiveness.values.gmv,effectivenessTeam?.benchmarks.gmv]].map(([name,value,average])=><Col xs={24} md={8} key={String(name)}><div className="growth-metric"><span>{name}</span><b>{Number(value).toLocaleString()}{name==='成交金额'?'元':'人'}</b><small>团队人均 {Math.round(Number(average??0)).toLocaleString()}{name==='成交金额'?'元':'人'}</small></div></Col>)}</Row><div className="growth-footer"><span>学习完成率 <b>{selfEffectiveness.learningRate}%</b></span><span>待完成任务 <b>{selfEffectiveness.openTasks} 项</b></span><Button type="primary" onClick={()=>nav('/learning')}>{selfEffectiveness.status==='AVERAGE_REACHED'?'继续巩固':'补齐能力差距'}</Button></div></Col></Row></Card>
      </>}
      {data.user?.role==='MANAGER'&&effectivenessTeam&&<>
        <div className="section-title"><div><Typography.Title level={3}>新人培养与管理执行</Typography.Title><Typography.Text type="secondary">用统一标准确认新人有没有进步、管理动作有没有闭环</Typography.Text></div><Space><Segmented size="small" value={effectDays} onChange={(value)=>setEffectDays(value as 7|30)} options={[{label:'近7天',value:7},{label:'近30天',value:30}]}/><Tag color={effectivenessTeam.management.score>=80?'green':'orange'}>管理执行率 {effectivenessTeam.management.score}%</Tag></Space></div>
        <Row gutter={[18,18]}><Col xs={24} xl={8}><Card className="panel management-effect-card"><div><Progress type="dashboard" percent={effectivenessTeam.management.score} size={144}/><MiniTrend values={recentTrend(effectivenessTeam.trend).map((item)=>item.managementScore)} color="#55b98b"/></div><div className="management-effect-grid"><span>目标覆盖<b>{effectivenessTeam.management.goalCoverage}%</b></span><span>异常干预<b>{effectivenessTeam.management.interventionCoverage}%</b></span><span>任务闭环<b>{effectivenessTeam.management.taskClosure}%</b></span></div></Card></Col><Col xs={24} xl={16}><Card className="panel" title="成员成长状态"><Table rowKey="memberId" size="small" pagination={false} dataSource={effectivenessTeam.members} columns={[{title:'成员',render:(_,row)=><div><Button type="link" style={{padding:0,fontWeight:700}} onClick={()=>nav(`/members/${row.memberId}`)}>{row.name}</Button> <NewcomerTag value={row.newcomer}/><br/><Typography.Text type="secondary">{row.stage} · 第{row.daysInRole}天</Typography.Text></div>},{title:'达到人均水平',dataIndex:'averageScore',render:(value,row)=><div><Tag color={effectivenessStatus(row.status).color}>{effectivenessStatus(row.status).label}</Tag><Progress percent={Math.min(100,value)} size="small"/></div>},{title:`近${effectDays}天`,render:(_,row)=><div><MiniTrend values={recentTrend(row.trend).map((item)=>item.averageScore)}/>{row.daysToAverage?<small>第{row.daysToAverage}天达标</small>:row.consecutiveBelowDays?<small className="risk-copy">连续{row.consecutiveBelowDays}天落后</small>:null}</div>},{title:'学习',dataIndex:'learningRate',render:(value)=>`${value}%`},{title:'动作',render:(_,row)=><Button size="small" type={row.status==='BELOW_AVERAGE'?'primary':'default'} onClick={()=>nav(`/tasks?assigneeId=${row.memberId}&issue=${encodeURIComponent('成长跟进')}`)}>安排跟进</Button>}]} /></Card></Col></Row>
      </>}
      {isAdminRole(data.user?.role)&&data.effectiveness&&<>
        <div className="section-title"><div><Typography.Title level={3}>人才培养与组长履职</Typography.Title><Typography.Text type="secondary">跨团队比较新人达标效果与管理标准执行质量</Typography.Text></div><Space><Segmented size="small" value={effectDays} onChange={(value)=>setEffectDays(value as 7|30)} options={[{label:'近7天',value:7},{label:'近30天',value:30}]}/><Tag color="purple">{dayjs(data.selectedMonth).format('YYYY年M月')}</Tag></Space></div>
        <Card className="panel effectiveness-company"><Table rowKey="teamId" pagination={false} dataSource={data.effectiveness.teams} scroll={{x:1280}} columns={[{title:'团队',fixed:'left',width:150,render:(_,row)=><div><b>{row.teamName}</b><br/><Typography.Text type="secondary">组长：{row.managerName}</Typography.Text></div>},{title:'组长履职',dataIndex:['management','score'],sorter:(a,b)=>a.management.score-b.management.score,render:(value:number,row)=><div><b>{value}%</b><Progress percent={value} size="small" status={value<70?'exception':'normal'}/><MiniTrend values={recentTrend(row.trend).map((item)=>item.managementScore)} color="#55b98b"/></div>},{title:'今日复盘',width:120,render:(_,row)=>{const review=data.managementReviews.find((item)=>item.managerId===row.managerId);return review?<Button type="link" onClick={()=>setReviewDetail(review)}>已提交 · 查看</Button>:<Tag color="orange">未提交</Tag>}},{title:'目标覆盖',dataIndex:['management','goalCoverage'],render:(value:number)=>`${value}%`},{title:'异常干预',dataIndex:['management','interventionCoverage'],render:(value:number)=>`${value}%`},{title:'任务闭环',dataIndex:['management','taskClosure'],render:(value:number)=>`${value}%`},{title:'新人',dataIndex:'newcomerCount',render:(value:number)=>`${value}人`},{title:'已达人均',dataIndex:'reachedCount',render:(value:number)=>`${value}人`},{title:'重点提升',dataIndex:'atRiskCount',render:(value:number)=><Tag color={value?'red':'green'}>{value}人</Tag>}]} /></Card>
      </>}
      {canViewFeature(data.user,'APPS')?<><div className="section-title">
        <div>
          <Typography.Title level={3}>常用工具</Typography.Title>
          <Typography.Text type="secondary">
            按你的身份和团队展示
          </Typography.Text>
        </div>
        <Button onClick={() => nav("/apps")}>全部应用</Button>
      </div>
      <Row gutter={[18,18]} className="desktop-scroll-list" tabIndex={0} aria-label="可滚动列表">
        {data.apps.map((app) => (
          <Col xs={24} sm={12} lg={8} key={app.id}>
            <Card
              hoverable
              className="app-card"
              onClick={() =>
                app.openMode === "NEW_TAB"
                  ? window.open(app.url, "_blank")
                  : nav(`/apps/${app.id}`)
              }
            >
              <div className="app-icon">
                {iconMap[app.icon] ?? <AppstoreOutlined />}
              </div>
              <Typography.Title level={4}>{app.name}</Typography.Title>
              <Typography.Paragraph type="secondary">
                {app.description}
              </Typography.Paragraph>
              <Tag>
                {app.openMode === "EMBED" ? "工作台内打开" : "新标签页"}
              </Tag>
            </Card>
          </Col>
        ))}
      </Row></>:null}
      <Modal title="提交今日管理复盘" open={reviewOpen} onCancel={()=>setReviewOpen(false)} onOk={()=>void saveReview()} okText="提交并留痕" confirmLoading={reviewSaving} width={620}><Typography.Paragraph type="secondary">提交后才计入今日管理闭环；当天可继续修改，系统保留最后提交时间。</Typography.Paragraph><Form form={reviewForm} layout="vertical"><Form.Item label="今日发现的问题" name="issueSummary" rules={[{required:true,message:'请填写问题；如无异常可填写“今日无异常”'}]}><Input.TextArea rows={2} placeholder="例如：2名成员派单率低于团队平均" maxLength={300} showCount/></Form.Item><Form.Item label="已采取的管理动作" name="actions" rules={[{required:true,message:'请填写今天采取的管理动作'}]}><Input.TextArea rows={2} placeholder="例如：完成一对一复盘并派发话术练习任务" maxLength={500} showCount/></Form.Item><Form.Item label="重点跟进成员（可多选）" name="followUpMemberIds"><BulkSelect allowClear placeholder="今日无重点成员可不选" options={data.members.filter((member)=>member.active&&member.teamId===data.user?.teamId&&member.role!=='SUPER_ADMIN').map((member)=>({value:member.id,label:member.name}))}/></Form.Item><Form.Item label="明日计划" name="tomorrowPlan" rules={[{required:true,message:'请填写明日管理计划'}]}><Input.TextArea rows={2} placeholder="例如：上午检查跟进结果，下午复核派单转化" maxLength={300} showCount/></Form.Item></Form></Modal>
      <Modal title="组长今日管理复盘" open={!!reviewDetail} onCancel={()=>setReviewDetail(undefined)} footer={<Button type="primary" onClick={()=>setReviewDetail(undefined)}>知道了</Button>}><div className="review-detail"><span>提交时间</span><b>{reviewDetail?dayjs(reviewDetail.submittedAt).format('YYYY年M月D日 HH:mm'):'--'}</b><span>今日问题</span><p>{reviewDetail?.issueSummary}</p><span>管理动作</span><p>{reviewDetail?.actions}</p><span>跟进成员</span><p>{reviewDetail?.followUpMemberIds.map((memberId)=>data.members.find((member)=>member.id===memberId)?.name??memberId).join('、')||'无重点跟进成员'}</p><span>明日计划</span><p>{reviewDetail?.tomorrowPlan}</p></div></Modal>
      <Modal title={`设置${isBrandAdminRole(data.user?.role)?'当前范围':brand==='ALL'?'全部渠道':brand==='ZHENYAN'?'帧颜':'野美'}目标`} open={brandGoalOpen} onCancel={()=>setBrandGoalOpen(false)} onOk={()=>void saveBrandGoals()} okText="保存目标"><Typography.Paragraph type="secondary">目标月份：{brandRange[0].format('YYYY年M月')}。完成率按当前所选日期范围的实际数据计算。</Typography.Paragraph><Form form={brandGoalForm} layout="vertical"><Form.Item label="派单客资目标" name="first_dispatch_customers" rules={[{required:true,message:'请输入派单客资目标'}]}><InputNumber min={0} precision={0} addonAfter="人" style={{width:'100%'}}/></Form.Item><Form.Item label="成交金额目标" name="gmv" rules={[{required:true,message:'请输入成交金额目标'}]}><InputNumber min={0} precision={2} addonAfter="元" style={{width:'100%'}}/></Form.Item></Form></Modal>
      <Modal className="deal-reveal-modal" width={640} title={null} open={dealOpen} footer={null} onCancel={()=>setDealOpen(false)}><div className={`deal-reveal-hero ${scratchDeal?'scratch-mode':''}`}><div className="deal-orbit orbit-one"/><div className="deal-orbit orbit-two"/><div className="deal-reveal-badge"><GiftOutlined/> ZHENYE · GOOD NEWS</div><Typography.Text>{scratchDeal?'恭喜获得一笔大额成交':dealSurprise?.kind==='NEW'?'新的成交已经发生':'首次成交喜报'}</Typography.Text>{scratchDeal?<ScratchAmount key={scratchDeal.id} amount={scratchDeal.amount} onComplete={()=>{setScratchComplete(true);acknowledgeDeal();}}/>:<Typography.Title>{dealSurprise?.kind==='NEW'?'+ ':''}<small>¥</small>{dealSurprise?.delta.toLocaleString()}</Typography.Title>}<Typography.Paragraph>{scratchDeal&&!scratchComplete?'亲手刮开奖励，揭晓这一笔好结果':'好结果，来自每一个标准动作的持续积累'}</Typography.Paragraph></div>{(!scratchDeal||scratchComplete)&&<div className="deal-reveal-body"><div className="deal-detail-heading"><div><b>成交明细</b><span>CRM 实时数据</span></div><Tag color="gold">{dealSurprise?.deals.length??0} 笔成交</Tag></div><div className="deal-detail-list">{dealSurprise?.deals.map((deal,index)=><div key={deal.id} className="deal-detail-card"><div className="deal-index">{String(index+1).padStart(2,'0')}</div><div className="deal-main"><b>{deal.projects}</b><small>{dayjs(deal.dealDate).format('YYYY年M月D日')} · 成交周期 {deal.cycleDays} 天</small></div><div className="deal-amount">¥{deal.amount.toLocaleString()}</div></div>)}</div><Button className="deal-accept-button" type="primary" size="large" block onClick={()=>setDealOpen(false)}>收下喜报，继续创造结果</Button></div>}</Modal>
      <div className="section-title">
        <Typography.Title level={3}>{dayjs(data.selectedMonth).format('YYYY年M月')}目标</Typography.Title>
        <Typography.Text type="secondary">
          目标按日跟踪，及时看见差距
        </Typography.Text>
      </div>
      <Row gutter={[18,18]} className="desktop-scroll-list" tabIndex={0} aria-label="可滚动列表">
        {relevant.map((g) => {
          const p = Math.min(100, Math.round((g.current / g.target) * 100));
          return (
            <Col xs={24} md={12} key={g.id}>
              <Card className="goal-card">
                <Flex justify="space-between">
                  <div>
                    <Typography.Text type="secondary">
                      {g.metric.name}
                    </Typography.Text>
                    <Typography.Title level={3}>
                      {g.current.toLocaleString()} / {g.target.toLocaleString()}{" "}
                      {g.metric.unit}
                    </Typography.Title>
                  </div>
                  <Typography.Title level={3}>{p}%</Typography.Title>
                </Flex>
                <Progress percent={p} showInfo={false} />
                <Typography.Text type="secondary">
                  距离目标还差{" "}
                  {Math.max(0, g.target - g.current).toLocaleString()}{" "}
                  {g.metric.unit}
                </Typography.Text>
              </Card>
            </Col>
          );
        })}
      </Row>
    </div>
  );
}
