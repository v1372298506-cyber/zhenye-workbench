import {readHomeMetric} from './features/home/read-home-metric';
import {dataLoadProblem} from './shared/data/data-load-feedback';
import {WorkspaceHomeLinks, activeWorkspaceEntry, workspaceDirections, type WorkspaceDirection} from './features/workspace/WorkspaceDirections';
import {AcquisitionDirectionPage} from './features/workspace/AcquisitionDirectionPage';
import {RefreshDataButton} from './shared/components/RefreshDataButton';
import {MemberComparison} from './features/data-center/MemberComparison';
import './features/data-center/data-center-navigation.css';
import {monthlyGoalMetrics,isMonthlyGoalMetric} from './monthly-goals';
import {PointsCenter} from './features/points/PointsCenter';
import {AppsAdminPage} from './features/apps-admin/AppsAdminPage';
import {OrganizationEditor,type OrganizationEdit} from './features/organization/OrganizationEditor';
import {DepartmentTeamSwitcher} from './features/organization/DepartmentTeamSwitcher';
import {MemberPermissionFields,memberPermissionValues} from './features/organization/MemberPermissionFields';
import {BulkSelect} from './shared/components/BulkSelect';
import {ALL_TEAMS,UNASSIGNED_TEAMS,TeamDirectory,departmentChoices,teamsInDepartment,type DirectoryTab} from './features/organization/TeamDirectory';
import './features/organization/organization.css';
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import dayjs from "dayjs";
import {startRefreshLoop} from './refresh-schedule';
import { ManagerTodayChecklist, type ManagerChecklistItem } from './features/manager/ManagerTodayChecklist';
import { ManagerBoardTabs } from './features/manager/ManagerBoardTabs';
import {loadManagerView} from './features/manager/load-manager-view';
import type {ManagerDashboardRecords} from './types';
import { normalizeAccountUsername } from './account-username';
import { HomeYesterdayLeadCompletion } from './features/manager/ManagerYesterdayLeadCompletion';
import { DispatchWarningsEntry, DispatchWarningsPage } from './features/manager/DispatchWarnings';
import './features/manager/manager-priority-panels.css';
import { FeedbackState } from './shared/components/FeedbackState';
import { loadIndependent, type IndependentRead } from './shared/data/loading';
import { SectionReads,type DataSection } from './features/data-center/section-reads';
import {WeeklyDispatchTopFive} from './features/data-center/WeeklyDispatchTopFive';
import {WeeklyAverageDealCycle} from './features/data-center/WeeklyAverageDealCycle';
import {WeeklyFiledDealAmount,weeklyFiledDealLabel} from './features/data-center/WeeklyFiledDealAmount';
import {CustomerQualityRatings,useCustomerQualitySummary} from './features/data-center/CustomerQualityRatings';
import {WeeklyDispatchCities} from './features/data-center/WeeklyDispatchCities';
import {periodDispatchCustomerValue} from './features/data-center/weekly-metrics';
import {WeeklyHistoricalDispatchValue} from './features/data-center/WeeklyHistoricalDispatchValue';
import './features/data-center/weekly-dispatch-value.css';
import {useFollowUpCenter} from './features/follow-ups/use-follow-up-center';
import { scheduleBrandSummary } from './features/home/load-brand-summary';
import { CrmDataStatus } from './shared/components/CrmDataStatus';
import { NewcomerTag } from './shared/components/NewcomerTag';
import { newcomerInfo } from './newcomer';
import { BoundedTable as Table } from './shared/components/BoundedTable';
import './shared/components/desktop-scroll.css';
import { monthPace } from './goal-progress';
import { submissionTiming } from './report-status';
import {
  AppstoreOutlined,
  BarChartOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  DashboardOutlined,
  LogoutOutlined,
  MessageOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  PictureOutlined,
  TeamOutlined,
  ThunderboltOutlined,
  UserOutlined,
  WarningOutlined,
  GiftOutlined,
  DeleteOutlined,
  ReadOutlined,
  MailOutlined,
  CalendarOutlined,
  StarOutlined,
  DownOutlined,
  EllipsisOutlined,
  PlusOutlined,
  SearchOutlined,
  SafetyCertificateOutlined,
  SettingOutlined,
} from "@ant-design/icons";
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  Col,
  DatePicker,
  Drawer,
  Dropdown,
  Empty,
  Flex,
  Form,
  Input,
  InputNumber,
  Layout,
  Menu,
  Modal,
  Progress,
  Row,
  Segmented,
  Select,
  Space,
  Spin,
  Skeleton,
  Statistic,
  Switch,
  Tabs,
  Tag,
  Timeline,
  Typography,
  message,
} from "antd";
import {
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { api, downloadEvidence, uploadEvidence } from "./api";
import { logout } from "./auth";
import {NotificationCenter} from './features/notifications/NotificationCenter';
import { PwaUpdatePrompt } from './app/PwaUpdatePrompt';
import { canViewFeature, canViewHomeModule, hasOnlyRetiredFeature, isRetiredFeature, managerFeatureOptions, managerHomeModuleOptions, operatorFeatureOptions, operatorHomeModuleOptions, roleBrand } from './app/access';
export { canViewFeature, canViewHomeModule, managerFeatureOptions, managerHomeModuleOptions, operatorFeatureOptions, operatorHomeModuleOptions } from './app/access';
import type {
  Goal,
  DailyGoal,
  Metric,
  Role,
  Summary,
  Task,
  TodayData,
  Team,
  Department,
  TeamRanking,
  TeamPerformance,
  User,
  WorkApp,
  OperationsStatus,
  RecentDeal,
  BattleStep,
  BrandKey,
  BrandSummary,
  LearningModule,
  LearningSubmission,
  InterventionEffect,
  TeamOverviewRow,
  Effectiveness,
  ManagementReview,
  DailyReport,
  DailyAccount,
  ManagerDashboard,
  ManagementFollowUp,
  ManagerManagementRanking,
  ManagerManagementRankingResult,
  ManagementAlertRule,
  FollowUpCenter,
  LeaveRequest,
  MemberVacation,
} from "./types";

const structuredFollowUpNote=(problem:string,action:string,commitment:string)=>`【发现的问题】${problem.trim()}\n【约定动作】${action.trim()}\n【组员承诺】${commitment.trim()}`;
const parseFollowUpNote=(note='')=>{const match=note.match(/^【发现的问题】([\s\S]*?)\n【约定动作】([\s\S]*?)\n【组员承诺】([\s\S]*)$/);return match?{problemSummary:match[1],agreedAction:match[2],memberCommitment:match[3]}:{problemSummary:note,agreedAction:'',memberCommitment:''};};
const usernameFromName=async(name:string)=>{const source=name.trim();if(!source)return '';const {pinyin}=await import('pinyin-pro');return pinyin(source,{toneType:'none',type:'array',nonZh:'consecutive'}).join('').toLowerCase().replace(/[^a-z0-9_-]/g,'').slice(0,32);};


const { Header, Sider, Content } = Layout;
const { RangePicker } = DatePicker;
const TasksPage=lazy(()=>import('./features/tasks/TasksPage').then(({TasksPage})=>({default:TasksPage})));
const FollowUpCenterPage=lazy(()=>import('./features/follow-ups/FollowUpCenterPage').then(({FollowUpCenterPage})=>({default:FollowUpCenterPage})));
const DailyReportsPageV2=lazy(()=>import('./features/daily-reports/DailyReportsPage').then(({DailyReportsPage})=>({default:DailyReportsPage})));
const TeamGoalsBoard=lazy(()=>import('./features/goals/TeamGoalsBoard').then(({TeamGoalsBoard})=>({default:TeamGoalsBoard})));
const SalesBoard=lazy(()=>import('./features/sales/SalesBoard').then(({SalesBoard})=>({default:SalesBoard})));
const PersonalBoards=lazy(()=>import('./features/personal/PersonalBoards').then(({PersonalBoards})=>({default:PersonalBoards})));
const ManagerCoreWorkspace=lazy(()=>import('./features/manager/ManagerCoreWorkspace').then(({ManagerCoreWorkspace})=>({default:ManagerCoreWorkspace})));
const MobileDailyBriefing=lazy(()=>import('./features/daily-briefing/MobileDailyBriefing').then(({MobileDailyBriefing})=>({default:MobileDailyBriefing})));
const LearningLibraryPage=lazy(()=>import('./features/learning-library/LearningLibraryPage'));
const roleLabel = {
  OPERATOR: "业务专员",
  MANAGER: "组长",
  SUPER_ADMIN: "超级管理员",
  ZHENYAN_ADMIN: "品牌超管",
  YEMEI_ADMIN: "品牌超管",
};
const globalMemberRoleLabel = {
  ...roleLabel,
  ZHENYAN_ADMIN: "帧颜超管",
  YEMEI_ADMIN: "野美超管",
};
export const newMemberRoleOptions=(actorRole?:Role,departmentAdmin=false)=>{
  if(actorRole==='SUPER_ADMIN')return Object.entries(globalMemberRoleLabel).map(([value,label])=>({value,label}));
  const roles:Role[]=actorRole==='MANAGER'&&!departmentAdmin?['OPERATOR']:['OPERATOR','MANAGER'];
  return roles.map(value=>({value,label:roleLabel[value]}));
};
const leaveRecordTime=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',
  year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const isAdminRole=(role:Role|undefined)=>role==='SUPER_ADMIN'||role==='ZHENYAN_ADMIN'||role==='YEMEI_ADMIN';
const isBrandAdminRole=(role:Role|undefined)=>role==='ZHENYAN_ADMIN'||role==='YEMEI_ADMIN';
const iconMap: Record<string, React.ReactNode> = {
  PictureOutlined: <PictureOutlined />,
  MessageOutlined: <MessageOutlined />,
  ThunderboltOutlined: <ThunderboltOutlined />,
};

export type WorkspaceData=ReturnType<typeof useWorkspace>;

export function useWorkspace() {
  const {pathname}=useLocation();
  const [selectedMonth,setSelectedMonth]=useState(dayjs().format('YYYY-MM'));
  const [loading, setLoading] = useState(true);
  const [configurationReady,setConfigurationReady]=useState(false);
  const [refreshing,setRefreshing]=useState(false);
  const [error, setError] = useState("");
  const [user, setUser] = useState<User>();
  const [apps, setApps] = useState<WorkApp[]>([]);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [metrics, setMetrics] = useState<Metric[]>([]);
  const [summary, setSummary] = useState<Summary>();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [members, setMembers] = useState<User[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [dailyGoals,setDailyGoals]=useState<DailyGoal[]>([]);
  const [today,setToday]=useState<TodayData>();
  const [teamRanking,setTeamRanking]=useState<TeamRanking>();
  const [teamPerformance,setTeamPerformance]=useState<TeamPerformance>();
  const [recentDeals,setRecentDeals]=useState<RecentDeal[]>([]);
  const [battleSteps,setBattleSteps]=useState<BattleStep[]>([]);
  const [interventionEffects,setInterventionEffects]=useState<InterventionEffect[]>([]);
  const [effectiveness,setEffectiveness]=useState<Effectiveness>();
  const [monthlyMembers,setMonthlyMembers]=useState<Record<string,{validLeads:number;dispatchCustomers:number;gmv:number}>>();
  const [managementReviews,setManagementReviews]=useState<ManagementReview[]>([]);
  const [managementReviewsLoaded,setManagementReviewsLoaded]=useState(false);
  const [dailyReports,setDailyReports]=useState<DailyReport[]>([]);
  const [operatingAccounts,setOperatingAccounts]=useState<DailyAccount[]>([]);
  const [lastUpdated,setLastUpdated]=useState<string>();
  const [liveErrors,setLiveErrors]=useState<Record<string,string>>({});
  const liveAbort=useRef<AbortController|undefined>(undefined);const referenceAbort=useRef<AbortController|undefined>(undefined);
  const [referenceLoading,setReferenceLoading]=useState(false);
  const [referencesLoaded,setReferencesLoaded]=useState(false);
  const currentScope=useRef('');
  currentScope.current=`${user?.id??''}:${user?.role??''}:${user?.teamId??''}:${selectedMonth}:${pathname}`;
  const referenceRun=useRef(0);
  useEffect(()=>()=>{currentScope.current='';referenceRun.current++;},[]);
  const liveRefreshRef=useRef<{key:string;at:number;requestId?:symbol;pending?:Promise<void>}>({key:'',at:0});
  const refreshLive=async(role=user?.role,force=true)=>{
    const key=currentScope.current,now=Date.now(),previous=liveRefreshRef.current;
    if(previous.key===key&&previous.pending)return previous.pending;
    if(!force&&previous.key===key&&now-previous.at<5*60_000)return;
    const requestId=Symbol('live-refresh');
    const active=()=>currentScope.current===key&&liveRefreshRef.current.requestId===requestId;
    liveAbort.current?.abort();const controller=new AbortController();liveAbort.current=controller;
    const request=(async()=>{
    await Promise.resolve();
    if(!active())return;
    setRefreshing(true);
    if(previous.key===key&&previous.at)setLastUpdated(new Date().toISOString());
    try {
      const item=(key:string,path:string,apply:(value:any)=>void):IndependentRead=>{
        const homeMetric=pathname==='/'&&path.startsWith('/metrics/');
        const failed=()=>setLiveErrors(previous=>({...previous,[key]:`${key}暂时无法读取，可重试；其他模块不受影响。`}));
        return {key,
          read:()=>homeMetric?readHomeMetric(path,controller.signal):api(path,{signal:controller.signal,dataLoadFeedback:pathname!=='/'}),
          apply:value=>{
            apply(value);
            if(homeMetric&&dataLoadProblem(value,path)==='failed'){
              setLiveErrors(previous=>({...previous,[key]:`${key}数据待确认，可稍后刷新。`}));
              return;
            }
            setLiveErrors(previous=>{const next={...previous};delete next[key];return next;});
          },
          failed,
        };
      };
      // Own workbench records are independent of the CRM request lane.
      const records=[item('今日目标',`/daily-goals?date=${dayjs().format('YYYY-MM-DD')}`,setDailyGoals),item('任务','/tasks',setTasks)];
      if(role!=='OPERATOR')records.push(item('管理复盘',`/management-reviews?date=${dayjs().format('YYYY-MM-DD')}`,value=>{setManagementReviews(value);setManagementReviewsLoaded(true);}));
      if(pathname==='/'&&role==='MANAGER')records.push(item('昨日填报',`/daily-reports?date=${dayjs().subtract(1,'day').format('YYYY-MM-DD')}`,setDailyReports));
      const metrics:IndependentRead[]=[];
      if(pathname==='/'){
        if(!isAdminRole(role))metrics.push(item('月度汇总',`/metrics/summary?month=${selectedMonth}${role==='MANAGER'?'&includeRate=false':''}`,setSummary));
        if(role==='MANAGER')metrics.push(item('今日团队',`/metrics/today?date=${dayjs().format('YYYY-MM-DD')}`,setToday));
        if(role==='MANAGER'&&user?.teamId){
          const end=[dayjs(`${selectedMonth}-01`).endOf('month').format('YYYY-MM-DD'),dayjs().subtract(1,'day').format('YYYY-MM-DD')].sort()[0];
          if(end>=`${selectedMonth}-01`)metrics.push(item('组员本月',`/metrics/member-progress?teamId=${encodeURIComponent(user.teamId)}&startDate=${selectedMonth}-01&endDate=${end}&includeRate=false`,result=>setMonthlyMembers(Object.fromEntries(result.rows.filter((row:any)=>row.syncStatus==='SUCCESS'&&!row.warning&&['valid_leads','dispatch_customers','gmv'].every(field=>Number.isFinite(row.values[field]))).map((row:any)=>[row.memberId,{validLeads:row.values.valid_leads,dispatchCustomers:row.values.dispatch_customers,gmv:row.values.gmv}])))));
        }
      }
      await Promise.all([loadIndependent(records,active,3),loadIndependent(metrics,active,2)]);
    } finally {if(active()){liveRefreshRef.current={key,at:Date.now()};setRefreshing(false);}}
    })();
    liveRefreshRef.current={key,at:now,requestId,pending:request};
    return request;
  };
  const loadReferences=async()=>{
    if(!user||referenceLoading)return;
    const scope=currentScope.current,run=++referenceRun.current;
    referenceAbort.current?.abort();const controller=new AbortController();referenceAbort.current=controller;
    const active=()=>currentScope.current===scope&&referenceRun.current===run;
    setReferenceLoading(true);
    const item=(key:string,path:string,apply:(value:any)=>void):IndependentRead=>({key,read:()=>api(path,{signal:controller.signal}),apply:value=>{apply(value);setLiveErrors(previous=>{const next={...previous};delete next[key];return next;});},failed:()=>{if(key==='团队排行')setTeamRanking(undefined);if(key==='团队趋势')setTeamPerformance(undefined);if(key==='经营分析')setEffectiveness(undefined);if(key==='成交提醒')setRecentDeals([]);if(key==='干预效果')setInterventionEffects([]);setLiveErrors(previous=>({...previous,[key]:`${key}暂时无法读取，请重试。`}));}});
    const reads=[item('经营分析',`/metrics/effectiveness?month=${selectedMonth}&date=${dayjs().format('YYYY-MM-DD')}`,setEffectiveness),item('成交提醒',`/metrics/recent-deals?month=${selectedMonth}`,value=>setRecentDeals(value.deals))];
    if(user.role==='MANAGER')reads.push(item('团队排行',`/metrics/team-ranking?date=${dayjs().format('YYYY-MM-DD')}`,setTeamRanking),item('团队趋势',`/metrics/team-performance?month=${selectedMonth}`,setTeamPerformance),item('干预效果','/metrics/intervention-effects',setInterventionEffects));
    try{await loadIndependent(reads,active,2);if(active())setReferencesLoaded(true);}finally{if(active())setReferenceLoading(false);}
  };
  useEffect(()=>{referenceRun.current++;setReferenceLoading(false);setReferencesLoaded(false);setEffectiveness(undefined);setMonthlyMembers(undefined);setManagementReviewsLoaded(false);setTeamRanking(undefined);setTeamPerformance(undefined);setRecentDeals([]);setInterventionEffects([]);setSummary(undefined);setToday(undefined);setLiveErrors({});return()=>{liveAbort.current?.abort();referenceAbort.current?.abort();};},[user?.id,user?.role,user?.teamId,selectedMonth,pathname]);
  useEffect(()=>{if(user&&pathname.startsWith('/members/')&&!referenceLoading&&!referencesLoaded)void loadReferences();},[user?.id,selectedMonth,pathname,referenceLoading,referencesLoaded]);
  const refreshDirectory=async()=>{
    const [nextMembers,nextTeams]=await Promise.all([api<User[]>('/members'),api<Team[]>('/teams')]);
    setMembers(nextMembers);setTeams(nextTeams);
  };
  const reloadRun=useRef(0);
  const reload = async () => {
    const run=++reloadRun.current, scope=currentScope.current;
    const active=()=>reloadRun.current===run;
    const isInitialLoad=!user;
    if(isInitialLoad)setLoading(true);
    setError("");
    try {
      const nextUser=await api<User>('/me');
      if(!active())return;
      setUser(nextUser);
      setLoading(false);

      const item=(path:string,apply:(value:any)=>void):IndependentRead=>({
        key:path,read:()=>api(path,{dataLoadFeedback:false}),apply,
      });
      await loadIndependent([
        item('/members',setMembers),item('/teams',setTeams),item('/goals?month=all',setGoals),
        item('/metric-definitions',setMetrics),item('/apps',setApps),
        item('/battle-steps',setBattleSteps),item('/operating-accounts',setOperatingAccounts),
      ],active,4);
      if(active())setConfigurationReady(true);
      if(active()&&!isInitialLoad&&currentScope.current===scope)void refreshLive(nextUser.role);
    } catch {
      if(active()&&isInitialLoad)setError('账号尚未加入工作台，或已被停用。请联系管理员检查成员账号。');
    } finally {
      if(active()&&isInitialLoad)setLoading(false);
    }
  };
  useEffect(()=>{
    void reload();
    return()=>{reloadRun.current++;};
  },[]);
  useEffect(()=>{
    if(!user)return;
    void refreshLive(user.role,false);
    const stop=startRefreshLoop({key:`${user.id}:${pathname}`,intervalMs:5*60_000,lastCompletedAt:()=>liveRefreshRef.current.at,refresh:()=>refreshLive(user.role,true),visible:()=>document.visibilityState==='visible'});
    const onVisibility=()=>{if(document.visibilityState==='visible')void refreshLive(user.role,false);};
    document.addEventListener('visibilitychange',onVisibility);
    return()=>{stop();document.removeEventListener('visibilitychange',onVisibility);};
  },[selectedMonth,user?.id,user?.role,user?.teamId,pathname]);
  return {
    loading,
    configurationReady,
    error,
    user,
    apps,
    goals,
    metrics,
    summary,
    tasks,
    members,
    teams,
    dailyGoals,
    today,
    teamRanking,
    teamPerformance,
    recentDeals,
    battleSteps,
    interventionEffects,
    effectiveness,
    monthlyMembers,
    managementReviews,
    managementReviewsLoaded,
    dailyReports,
    operatingAccounts,
    refreshing,
    lastUpdated,
    liveErrors,
    referenceLoading,
    referencesLoaded,
    loadReferences,
    selectedMonth,
    setSelectedMonth,
    refreshLive,
    refreshDirectory,
    reload,
  };
}

function TrendChart({data}:{data:TeamPerformance['trend']}) {
  const max=Math.max(1,...data.map((item)=>item.validLeads));
  const points=data.map((item,index)=>`${index*(100/Math.max(1,data.length-1))},${92-item.validLeads/max*76}`).join(' ');
  return <div className="trend-chart"><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-label="近六个月有效客资趋势"><defs><linearGradient id="trendFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#6d5dfc" stopOpacity=".26"/><stop offset="1" stopColor="#6d5dfc" stopOpacity="0"/></linearGradient></defs><polygon points={`0,96 ${points} 100,96`} fill="url(#trendFill)"/><polyline points={points} fill="none" stroke="#6d5dfc" strokeWidth="2.3" vectorEffect="non-scaling-stroke"/></svg><div className="trend-labels">{data.map((item)=><div key={item.month}><b>{item.validLeads}</b><span>{dayjs(item.month).format('M月')}</span></div>)}</div></div>;
}

function MiniTrend({values,color='#6d5dfc'}:{values:number[];color?:string}) {const safe=values.length?values:[0];const max=Math.max(100,...safe),min=Math.min(0,...safe);const points=safe.map((value,index)=>`${index*(100/Math.max(1,safe.length-1))},${90-(value-min)/Math.max(1,max-min)*76}`).join(' ');return <div className="mini-trend"><svg viewBox="0 0 100 100" preserveAspectRatio="none"><polyline points={points} fill="none" stroke={color} strokeWidth="2.5" vectorEffect="non-scaling-stroke"/></svg><span>{safe.length}天记录</span></div>;}

function ScratchAmount({amount,onComplete}:{amount:number;onComplete:()=>void}) {
  const canvasRef=useRef<HTMLCanvasElement>(null);const drawing=useRef(false);const strokes=useRef(0);const [done,setDone]=useState(false);
  useEffect(()=>{const canvas=canvasRef.current;if(!canvas)return;const draw=()=>{const width=canvas.clientWidth,height=canvas.clientHeight,dpr=window.devicePixelRatio||1;canvas.width=width*dpr;canvas.height=height*dpr;const ctx=canvas.getContext('2d');if(!ctx)return;ctx.scale(dpr,dpr);const gradient=ctx.createLinearGradient(0,0,width,height);gradient.addColorStop(0,'#d7b86a');gradient.addColorStop(.5,'#f4dc9c');gradient.addColorStop(1,'#b78d35');ctx.fillStyle=gradient;ctx.fillRect(0,0,width,height);ctx.fillStyle='rgba(55,39,16,.78)';ctx.font='600 15px PingFang SC';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText('刮开涂层 · 揭晓成交金额',width/2,height/2);};requestAnimationFrame(draw);},[]);
  const scratch=(event:React.PointerEvent<HTMLCanvasElement>)=>{if(!drawing.current||done)return;const canvas=canvasRef.current;if(!canvas)return;const rect=canvas.getBoundingClientRect(),dpr=window.devicePixelRatio||1,ctx=canvas.getContext('2d');if(!ctx)return;ctx.save();ctx.setTransform(1,0,0,1,0,0);ctx.globalCompositeOperation='destination-out';ctx.beginPath();ctx.arc((event.clientX-rect.left)*dpr,(event.clientY-rect.top)*dpr,25*dpr,0,Math.PI*2);ctx.fill();ctx.restore();strokes.current++;if(strokes.current>26){setDone(true);onComplete();}};
  return <div className={`scratch-amount ${done?'done':''}`}><div className="scratch-prize"><small>本笔成交</small><b><span>¥</span>{amount.toLocaleString()}</b><em>恭喜成交，继续创造好结果</em></div><canvas ref={canvasRef} onPointerDown={(event)=>{drawing.current=true;event.currentTarget.setPointerCapture(event.pointerId);scratch(event);}} onPointerMove={scratch} onPointerUp={()=>drawing.current=false} onPointerCancel={()=>drawing.current=false}/>{!done&&<button onClick={()=>{setDone(true);onComplete();}}>无法刮动？点击揭晓</button>}</div>;
}

function Home({data,directions,onOpenDirection}:{data:ReturnType<typeof useWorkspace>;directions:WorkspaceDirection[];onOpenDirection:(key:string)=>void}) {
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
  const todayDispatch=data.today?.personal.values.first_dispatch_customers;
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
    const gmv=data.summary?.values.gmv;if(gmv===undefined||data.selectedMonth!==dayjs().format('YYYY-MM')||!data.user)return;
    const key=`zhenye:last-gmv:${data.user.id}:${data.selectedMonth}`;const revealKey=`zhenye:revealed-gmv:${data.user.id}:${data.selectedMonth}`;const current=Number(gmv);const acknowledged=Number(localStorage.getItem(revealKey)??0);
    if(surpriseInitialized.current!==`${key}:${current}`){surpriseInitialized.current=`${key}:${current}`;if(current>acknowledged){const delta=acknowledged?current-acknowledged:current;let covered=0;const deals:RecentDeal[]=[];for(const deal of data.recentDeals){deals.push(deal);covered+=deal.amount;if(covered>=delta)break;}setDealSurprise({delta,snapshot:current,deals,kind:acknowledged?'NEW':'CURRENT'});setDealRevealed(false);setScratchComplete(false);}else{setDealSurprise(null);setDealRevealed(true);}}
    localStorage.setItem(key,String(current));
  },[data.summary?.values.gmv,data.selectedMonth,data.user?.id,data.recentDeals]);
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
        <Row gutter={[18,18]}><Col xs={24} xl={15}><Card className="panel brand-goals-card" title="目标完成率"><Row gutter={[14,14]}>{monthlyGoalMetrics.map((metric)=>{const goal=brandSummary.goals.find((item)=>item.metricCode===metric.code);const actual=Number(brandSummary.month.values[metric.code]??0);const percent=goal?.target?Math.round(actual/goal.target*100):0;return <Col xs={24} md={8} key={metric.code}><div className="brand-goal-item"><Flex justify="space-between"><Typography.Text>{metric.name}</Typography.Text><b>{goal?`${percent}%`:'未设置'}</b></Flex><Typography.Title level={4}>{actual.toLocaleString()} <small>/ {goal?goal.target.toLocaleString():'--'} {metric.unit}</small></Typography.Title><Progress percent={Math.min(100,percent)} showInfo={false}/></div></Col>})}</Row></Card></Col><Col xs={24} xl={9}><Card className="panel brand-today-card" title={`今日数据 · ${dayjs(brandSummary.today.month).format('M月D日')}`}><Row gutter={[10,12]}>{[['总客户','total_customers'],['有效客户','valid_leads'],['派单客户','dispatch_customers'],['成交客户','deal_customers'],['成交金额','gmv']].map(([name,code])=><Col span={code==='gmv'?24:12} key={code}><Statistic title={name} value={Number(brandSummary.today.values[code]??0)} suffix={code==='gmv'?'元':'人'}/></Col>)}</Row></Card></Col></Row>
      </>}
      {!isAdminRole(data.user?.role)&&<><div className="section-title"><div><Typography.Title level={3}>今日目标</Typography.Title><Typography.Text type="secondary">按 CRM 今日首次派单去重客户实时计算</Typography.Text></div><Tag color="purple">实时进度</Tag></div>
      <Row gutter={[18,18]}>
        <Col xs={24} lg={data.user?.role==='MANAGER'?12:24}><Card className="goal-card today-goal-card"><Flex justify="space-between" align="center"><div><Typography.Text>今日派单客资</Typography.Text><Typography.Title level={2}>{todayDispatch?.toLocaleString()??'—'} <small>{onboardingAdapting?'· 前两周适应期':`/ ${todayTarget.toLocaleString()} 人`}</small></Typography.Title><Typography.Text>{onboardingAdapting?'入职前两周不设派单要求':todayTarget?`还差 ${Math.max(0,todayTarget-(todayDispatch??0))} 人完成目标`:'尚未设置今日目标'}</Typography.Text></div><Progress type="circle" percent={onboardingAdapting?100:todayPercent} size={92} strokeWidth={9} format={()=>onboardingAdapting?'适应期':todayTarget?`${todayPercent}%`:'--'}/></Flex></Card></Col>
        {data.user?.role==='MANAGER'&&<Col xs={24} lg={12}><Card className="panel personal-today-card" title="个人今日数据"><Row gutter={[10,10]}>{[['总客资',data.today?.personal.values.total_customers],['有效客资',todayValid],['派单客户',data.today?.personal.values.dispatch_customers],['成交金额',data.today?.personal.values.gmv]].map(([name,value])=><Col span={12} key={String(name)}><div className="personal-stat"><Statistic title={name} value={Number(value??0)} suffix={name==='成交金额'?'元':'人'}/></div></Col>)}</Row></Card></Col>}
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

function AppsPage({ apps }: { apps: WorkApp[] }) {
  const nav = useNavigate();
  return (
    <div className="page">
      <Typography.Title level={2}>应用中心</Typography.Title>
      <Typography.Paragraph type="secondary">
        所有工具独立升级，工作台统一入口与权限。
      </Typography.Paragraph>
      <Row gutter={[18,18]} className="desktop-scroll-list" tabIndex={0} aria-label="可滚动列表">
        {apps.map((a) => (
          <Col xs={24} md={8} key={a.id}>
            <Card
              hoverable
              className="app-card"
              onClick={() =>
                a.openMode === "EMBED"
                  ? nav(`/apps/${a.id}`)
                  : window.open(a.url, "_blank")
              }
            >
              <div className="app-icon">{iconMap[a.icon]}</div>
              <Typography.Title level={4}>{a.name}</Typography.Title>
              <Typography.Paragraph>{a.description}</Typography.Paragraph>
              <Tag color={a.openMode === "EMBED" ? "purple" : "default"}>
                {a.openMode === "EMBED" ? "内嵌" : "新窗口"}
              </Tag>
            </Card>
          </Col>
        ))}
      </Row>
    </div>
  );
}
function EmbeddedApp({ apps }: { apps: WorkApp[] }) {
  const { id } = useParams();
  const app = apps.find((a) => a.id === id);
  const [warn, setWarn] = useState(false);
  if (!app) return <Empty />;
  return (
    <div className="embed-page">
      <div className="embed-bar">
        <div>
          <Typography.Title level={4}>{app.name}</Typography.Title>
          <Typography.Text type="secondary">
            独立应用 · 保持单独升级
          </Typography.Text>
        </div>
        <Space>
          <Button onClick={() => setWarn(true)}>无法显示？</Button>
          <Button type="primary" onClick={() => window.open(app.url, "_blank")}>
            新页面打开
          </Button>
        </Space>
      </div>
      <iframe title={app.name} src={app.url} />
      <Modal
        open={warn}
        onCancel={() => setWarn(false)}
        onOk={() => window.open(app.url, "_blank")}
        okText="新页面打开"
        cancelText="取消"
        title="应用无法内嵌？"
      >
        <p>
          部分旧系统会禁止被其他网页嵌入。这不影响工具本身，先使用新页面打开；后续升级模板时再接入统一外壳。
        </p>
      </Modal>
    </div>
  );
}
function TeamPage({ data }: { data: ReturnType<typeof useWorkspace> }) {
  const [open, setOpen] = useState(false);
  const [organizationEdit,setOrganizationEdit]=useState<OrganizationEdit>();
  const [departments,setDepartments]=useState<Department[]>();
  const [departmentError,setDepartmentError]=useState(false);
  const [resetting, setResetting] = useState<User>();
  const [editing, setEditing] = useState<User>();
  const [batchRole,setBatchRole]=useState<'MANAGER'|'OPERATOR'>();
  const [batchMemberIds,setBatchMemberIds]=useState<string[]>([]);
  const [batchSaving,setBatchSaving]=useState(false);
  const [deletingMember, setDeletingMember] = useState<User>();
  const [deletingTeam, setDeletingTeam] = useState<Team>();
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [usernameAutoFill,setUsernameAutoFill]=useState(true);
  const [memberQuery,setMemberQuery]=useState('');
  const [detailMemberId,setDetailMemberId]=useState<string>();
  const [memberRoleFilter,setMemberRoleFilter]=useState<'ALL'|'MANAGER'|'OPERATOR'>('ALL');
  const [memberEmploymentFilter,setMemberEmploymentFilter]=useState<'IN_SERVICE'|'LEFT'|'ALL'>('IN_SERVICE');
  const [memberBrandFilter,setMemberBrandFilter]=useState<BrandKey>('ALL');
  const [memberTeamFilter,setMemberTeamFilter]=useState('ALL');
  const [directoryTab,setDirectoryTab]=useState<DirectoryTab>('TEAMS');
  const [departmentFilter,setDepartmentFilter]=useState(ALL_TEAMS);
  const [leaveRequests,setLeaveRequests]=useState<LeaveRequest[]>([]);
  const [leaveRequesting,setLeaveRequesting]=useState<User>();
  const [directLeaveDate,setDirectLeaveDate]=useState<string>();
  const [leaveApprovalOpen,setLeaveApprovalOpen]=useState(false);
  const [leaveSaving,setLeaveSaving]=useState(false);
  const [vacationOpen,setVacationOpen]=useState(false);
  const [vacationLoading,setVacationLoading]=useState(false);
  const [vacationSaving,setVacationSaving]=useState(false);
  const [vacations,setVacations]=useState<MemberVacation[]>([]);
  const [vacationMemberId,setVacationMemberId]=useState<string>();
  const [vacationDays,setVacationDays]=useState<string[]>([]);
  const [vacationNote,setVacationNote]=useState('');
  const [vacationWeekOffset,setVacationWeekOffset]=useState(0);
  const [form] = Form.useForm();
  const [resetForm] = Form.useForm();
  const [editForm] = Form.useForm();
  const [batchForm] = Form.useForm();
  const [leaveForm] = Form.useForm();
  const [msg, ctx] = message.useMessage();
  const resetPermissions=(target:typeof form,role:Role)=>{
    target.setFieldsValue(memberPermissionValues(role));
  };
  const newMemberBrand=roleBrand(Form.useWatch('role',form));
  const isGlobalAdmin=data.user?.role==='SUPER_ADMIN';
  const memberRoleLabel=isGlobalAdmin?globalMemberRoleLabel:roleLabel;
  const canEditDepartments=isAdminRole(data.user?.role);
  const departmentAdmin=!!data.user?.departmentAdmin;
  const canEditOrganization=canEditDepartments||departmentAdmin;
  const groupManager=data.user?.role==='MANAGER'&&!departmentAdmin;
  const departmentHeads=new Set((departments??[]).map(department=>department.headMemberId));
  const loadDepartments=async(signal?:AbortSignal)=>{
    try{
      const result=await api<Department[]>('/departments',{signal});
      if(!signal?.aborted){setDepartments(result);setDepartmentError(false);}
    }catch{if(!signal?.aborted)setDepartmentError(true);}
  };
  useEffect(()=>{
    const controller=new AbortController();
    void loadDepartments(controller.signal);
    return()=>controller.abort();
  },[data.user?.id,data.user?.teamId,data.user?.role]);
  const beijingDay=(value?:string|null)=>dayjs(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(value?new Date(value):new Date()));
  const employmentDays=(member:User)=>Math.max(1,beijingDay(member.employmentStatus==='LEFT'&&member.leftAt?member.leftAt:null).diff(beijingDay(member.joinedAt),'day')+1);
  const loadLeaveRequests=async()=>{if(data.user?.role==='OPERATOR'&&!departmentAdmin)return;try{setLeaveRequests(await api<LeaveRequest[]>('/admin/leave-requests'));}catch{setLeaveRequests([]);}};
  const loadVacations=async()=>{if(data.user?.role==='OPERATOR'&&!departmentAdmin)return;setVacationLoading(true);try{setVacations(await api<MemberVacation[]>('/member-vacations?startDate='+beijingDay().subtract(7,'day').format('YYYY-MM-DD')+'&endDate='+beijingDay().add(30,'day').format('YYYY-MM-DD')));}catch{setVacations([]);}finally{setVacationLoading(false);}};
  useEffect(()=>{void loadLeaveRequests();},[data.user?.id,data.lastUpdated]);
  useEffect(()=>{void loadVacations();},[data.user?.id,data.lastUpdated]);
  const create = async () => {
    setSaving(true);
    try {
      const v = await form.validateFields();
      if(v.joinedAt?.format)v.joinedAt=v.joinedAt.format('YYYY-MM-DD');
      if(v.role==='MANAGER'||v.role==='OPERATOR')v.permissions=[...(v.pagePermissions??[]),...(v.homeModules??[])];
      if(roleBrand(v.role))v.teamId=null;
      delete v.pagePermissions;delete v.homeModules;
      await api("/admin/members", {
        method: "POST",
        body: JSON.stringify(v),
      });
      await data.refreshDirectory();
      msg.success("成员已创建");
      setOpen(false);
      setUsernameAutoFill(true);
      form.resetFields();
    } catch (error) {
      const code=error instanceof Error ? error.message : '';
      msg.error(code.includes('DUPLICATE_CRM_EMPLOYEE_ID') ? 'CRM员工ID已被其他正常账号绑定' : code.includes('INVALID_OR_DUPLICATE_USERNAME') ? '登录账号已存在' : '保存失败，请检查填写内容');
    } finally { setSaving(false); }
  };
  const toggle = async (m: User) => {
    await api(`/admin/members/${m.id}`, {
      method: "PATCH",
      body: JSON.stringify({ active: !m.active }),
    });
    msg.success(m.active ? "成员已停用" : "成员已启用");
    await data.refreshDirectory();
  };
  const resetPassword = async () => {
    try {
      const values = await resetForm.validateFields();
      await api(`/admin/members/${resetting!.id}/reset-password`, { method: "POST", body: JSON.stringify(values) });
      msg.success("密码已重置，成员可直接使用新密码登录");
      setResetting(undefined); resetForm.resetFields();
    } catch (error) {
      msg.error(error instanceof Error&&error.message.includes('FORBIDDEN')?'只能重置本组业务专员的密码':'密码重置失败，请检查密码后重试');
    }
  };
  const submitLeaveRequest=async()=>{
    if(!leaveRequesting)return;
    try{const values=await leaveForm.validateFields();setLeaveSaving(true);await api(`/admin/members/${leaveRequesting.id}/leave-requests`,{method:'POST',body:JSON.stringify({leaveDate:values.leaveDate.format('YYYY-MM-DD')})});await loadLeaveRequests();msg.success('离职申请已提交，待超管审批后才会正式离职');setLeaveRequesting(undefined);leaveForm.resetFields();}
    catch(error){const code=error instanceof Error?error.message:'';msg.error(code.includes('LEAVE_REQUEST_PENDING')?'该成员已有待审批离职申请':code.includes('INVALID_LEAVE_DATE')?'请填写有效的离职日期':'离职申请提交失败，请稍后重试');}
    finally{setLeaveSaving(false);}
  };
  const confirmDirectLeave=async()=>{
    if(!leaveRequesting||!directLeaveDate||!isGlobalAdmin||leaveSaving)return;
    const member=leaveRequesting;
    setLeaveSaving(true);
    try {
      await api(`/admin/members/${member.id}/confirm-leave`,{
        method:'POST',body:JSON.stringify({leaveDate:directLeaveDate,confirmed:true}),
      });
      setLeaveRequesting(undefined);
      setDirectLeaveDate(undefined);
      leaveForm.resetFields();
      const [directory]=await Promise.allSettled([data.refreshDirectory(),loadLeaveRequests()]);
      if(directory.status==='rejected')msg.warning('已确认离职，成员列表暂未更新，请刷新页面。');
      else msg.success(`${member.name} 已离职，账号已停用。`);
    } catch(error) {
      const code=error instanceof Error?error.message:'';
      msg.error(({
        MEMBER_ALREADY_LEFT:'该成员已经离职，请刷新成员列表。',
        LEAVE_REQUEST_TEAM_CHANGED:'成员已换组，请先驳回旧小组的离职申请。',
        LEAVE_BEFORE_JOINED:'离职日期不能早于入职日期。',
        LEAVE_DATE_IN_FUTURE:'立即离职的日期不能晚于今天。',
      } as Record<string,string>)[code]??'离职未确认，请核对成员状态后重试。');
    } finally {
      setLeaveSaving(false);
    }
  };
  const reviewLeaveRequest=async(request:LeaveRequest,decision:'APPROVE'|'REJECT')=>{
    try{setLeaveSaving(true);await api(`/admin/leave-requests/${request.id}`,{method:'PATCH',body:JSON.stringify({decision})});await Promise.all([data.refreshDirectory(),loadLeaveRequests()]);msg.success(decision==='APPROVE'?`${request.memberName} 已正式离职，账号已停用`:`已驳回 ${request.memberName} 的离职申请`);}
    catch{msg.error('审批处理失败，请稍后重试');}
    finally{setLeaveSaving(false);}
  };
  const saveVacation=async()=>{if(!vacationMemberId){msg.info('请先选择休假成员');return;}if(!vacationDays.length){msg.info('请选择本周休假日期');return;}try{setVacationSaving(true);const dates=[...vacationDays].sort();const ranges=dates.reduce<Array<[string,string]>>((result,date)=>{const previous=result.at(-1);if(previous&&dayjs(previous[1]).add(1,'day').format('YYYY-MM-DD')===date){previous[1]=date;}else result.push([date,date]);return result;},[]);await Promise.all(ranges.map(([startDate,endDate])=>api('/member-vacations',{method:'POST',body:JSON.stringify({memberId:vacationMemberId,startDate,endDate,note:vacationNote.trim()})})));msg.success(`已为该成员排班 ${dates.length} 天；休假日不会计入未完成与未提交`);setVacationDays([]);setVacationNote('');await loadVacations();}catch(error){msg.error(error instanceof Error&&error.message.includes('INVALID_VACATION')?'请检查成员和休假日期':'休假排班保存失败，请稍后重试');}finally{setVacationSaving(false);}};
  const removeVacation=async(item:MemberVacation)=>{try{setVacationSaving(true);await api(`/member-vacations/${item.id}`,{method:'DELETE'});msg.success('休假排班已删除');await loadVacations();}catch{msg.error('删除失败，请稍后重试');}finally{setVacationSaving(false);}};
  const openEdit = (member: User) => {
    setEditing(member);
    editForm.setFieldsValue({
      name:member.name,username:member.username,crmEmployeeId:member.crmEmployeeId??undefined,
      role:member.role,teamId:member.teamId??undefined,joinedAt:dayjs(member.joinedAt),
      employmentStatus:member.employmentStatus??(member.active?'IN_SERVICE':'LEFT'),
      ...memberPermissionValues(member.role,member.permissions),
    });
  };
  const saveEdit = async () => {
    if (!editing) return;
    try {
      const values = await editForm.validateFields();
      const isManager=groupManager;
      if(!isManager){
        if(values.joinedAt?.format)values.joinedAt=values.joinedAt.format('YYYY-MM-DD');
        if(values.role==='MANAGER'||values.role==='OPERATOR')values.permissions=[...(values.pagePermissions??[]),...(values.homeModules??[])];
        delete values.pagePermissions;delete values.homeModules;
      }
      const payload=isManager?{name:values.name,username:values.username,crmEmployeeId:values.crmEmployeeId||null}:values;
      await api(`/admin/members/${editing.id}`, { method: "PATCH", body: JSON.stringify(payload) });
      await data.refreshDirectory();
      msg.success("成员资料已更新");
      setEditing(undefined);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      msg.error(code.includes("TEAM_MANAGER_EXISTS") ? "该团队已经有组长，每个团队只能设置一名组长" : code.includes("MANAGER_TEAM_REQUIRED") ? "组长必须选择所属团队" : code.includes("DUPLICATE_CRM_EMPLOYEE_ID") ? "CRM员工ID已被其他正常账号绑定" : code.includes("DUPLICATE_USERNAME") ? "登录账号已存在" : code.includes('FORBIDDEN') ? '只能修改本组业务专员的资料' : "资料修改失败，请检查填写内容");
    }
  };
  const confirmDeleteMember = async () => {
    if (!deletingMember) return;
    setDeleteLoading(true);
    try {
      await api(`/admin/members/${deletingMember.id}`, { method: "DELETE" });
      await data.refreshDirectory();
      msg.success(`成员“${deletingMember.name}”已删除`);
      setDeletingMember(undefined);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      msg.error(code==='LEAVE_HISTORY_REQUIRED'?"离职人员和待审批申请需要保留记录。":code.includes("CANNOT_DELETE")?"超级管理员账号不能删除":"成员删除失败，请稍后重试");
    } finally { setDeleteLoading(false); }
  };
  const confirmDeleteTeam = async () => {
    if (!deletingTeam) return;
    setDeleteLoading(true);
    try {
      await api(`/admin/teams/${deletingTeam.id}`, { method: "DELETE" });
      await data.refreshDirectory();
      msg.success(`团队“${deletingTeam.name}”已删除`);
      setDeletingTeam(undefined);
    } catch (error) {
      msg.error(error instanceof Error && error.message.includes("TEAM_NOT_EMPTY") ? "团队内还有成员，请先转移或删除成员" : "团队删除失败，请稍后重试");
    } finally { setDeleteLoading(false); }
  };
  const teamName = (id: string | null) =>
    data.teams.find((t) => t.id === id)?.name ?? "全公司";
  const memberTeamName=(member:User)=>!member.teamId&&roleBrand(member.role)?'品牌范围':teamName(member.teamId);
  const scopedTeams=groupManager?data.teams.filter((team)=>team.id===data.user?.teamId):data.teams;
  const scopedMembers=groupManager?data.members.filter((member)=>member.teamId===data.user?.teamId):data.members;
  const vacationMembers=scopedMembers.filter(member=>member.active&&member.employmentStatus==='IN_SERVICE'&&member.role==='OPERATOR');
  const vacationWeekStart=useMemo(()=>{const today=beijingDay();const fromMonday=today.day()===0?6:today.day()-1;return today.subtract(fromMonday,'day').add(vacationWeekOffset*7,'day');},[vacationWeekOffset]);
  const vacationWeekDays=useMemo(()=>Array.from({length:7},(_,index)=>vacationWeekStart.add(index,'day')), [vacationWeekStart]);
  const isVacationScheduled=(memberId:string,date:string)=>vacations.some(item=>item.memberId===memberId&&item.startDate<=date&&item.endDate>=date);
  const toggleVacationDay=(date:string)=>setVacationDays(days=>days.includes(date)?days.filter(item=>item!==date):[...days,date]);
  const departmentOptions=departmentChoices(scopedTeams,departments,canEditOrganization);
  const departmentId=departmentOptions.some(choice=>choice.id===departmentFilter)?departmentFilter:ALL_TEAMS;
  const selectedDepartment=departments?.find(department=>department.id===departmentId);
  const departmentTeams=teamsInDepartment(scopedTeams,departmentId);
  const departmentTeamIds=new Set(departmentTeams.map(team=>team.id));
  const visibleTeamOptions=departmentTeams.filter(team=>memberBrandFilter==='ALL'||(team.brand??'ZHENYAN')===memberBrandFilter);
  const selectedMemberTeam=visibleTeamOptions.some(team=>team.id===memberTeamFilter)?memberTeamFilter:ALL_TEAMS;
  const keyword=memberQuery.trim().toLowerCase();
  const matchingMembers=scopedMembers.filter(member=>{
    const team=scopedTeams.find(item=>item.id===member.teamId);
    const brand=roleBrand(member.role)??team?.brand??'ZHENYAN';
    return (departmentId===ALL_TEAMS||!!member.teamId&&departmentTeamIds.has(member.teamId))
      &&(memberEmploymentFilter==='ALL'||member.employmentStatus===memberEmploymentFilter)
      &&(memberBrandFilter==='ALL'||brand===memberBrandFilter)
      &&(selectedMemberTeam===ALL_TEAMS||member.teamId===selectedMemberTeam)
      &&(!keyword||`${member.name} ${member.username} ${member.crmEmployeeId??''}`.toLowerCase().includes(keyword));
  });
  const visibleMembers=matchingMembers.filter(member=>memberRoleFilter==='ALL'||member.role===memberRoleFilter);
  const roleCounts={MANAGER:matchingMembers.filter(member=>member.role==='MANAGER').length,OPERATOR:matchingMembers.filter(member=>member.role==='OPERATOR').length};
  const selectDepartment=(id:string)=>{
    setDepartmentFilter(id);
    setMemberBrandFilter('ALL');
    setMemberTeamFilter(ALL_TEAMS);
    setDetailMemberId(undefined);
  };
  const viewTeamMembers=(team:Team)=>{
    selectDepartment(team.departmentId??UNASSIGNED_TEAMS);
    setMemberTeamFilter(team.id);
    setMemberQuery('');
    setMemberRoleFilter('ALL');
    setMemberEmploymentFilter('IN_SERVICE');
    setDirectoryTab('MEMBERS');
  };
  const openBatchPermissions=(role:'MANAGER'|'OPERATOR')=>{const targets=visibleMembers.filter(member=>member.role===role&&(!departmentAdmin||!departmentHeads.has(member.id)));if(!targets.length){msg.info(`当前筛选条件下没有可配置的${role==='MANAGER'?'组长':'组员'}`);return;}const featureOptions=role==='MANAGER'?managerFeatureOptions:operatorFeatureOptions;const homeOptions=role==='MANAGER'?managerHomeModuleOptions:operatorHomeModuleOptions;batchForm.setFieldsValue({pagePermissions:featureOptions.map(item=>item.value),homeModules:homeOptions.map(item=>item.value)});setBatchMemberIds(targets.map(member=>member.id));setBatchRole(role);};
  const saveBatchPermissions=async()=>{if(!batchRole||!batchMemberIds.length)return;try{const values=await batchForm.validateFields();setBatchSaving(true);const result=await api<{updated:number}>('/admin/members/batch-permissions',{method:'POST',body:JSON.stringify({role:batchRole,memberIds:batchMemberIds,permissions:[...(values.pagePermissions??[]),...(values.homeModules??[])]})});await data.refreshDirectory();msg.success(`已批量更新 ${result.updated} 名${batchRole==='MANAGER'?'组长':'组员'}的模块配置`);setBatchRole(undefined);setBatchMemberIds([]);}catch(error){const code=error instanceof Error?error.message:'';msg.error(code.includes('HOME_MODULE_REQUIRED')?'请至少保留一个首页模块':'批量保存失败，请稍后重试');}finally{setBatchSaving(false);}};
  const canEditMember=(member:User)=>canEditDepartments||(departmentAdmin?
    !!departments&&scopedMembers.includes(member)&&!departmentHeads.has(member.id):
    groupManager&&member.teamId===data.user?.teamId&&member.role==='OPERATOR');
  const canRequestLeave=(member:User)=>(departmentAdmin?canEditMember(member):groupManager&&member.teamId===data.user?.teamId)&&member.role==='OPERATOR'&&member.active&&member.employmentStatus==='IN_SERVICE';
  const pendingLeaveFor=(memberId:string)=>leaveRequests.find(request=>request.memberId===memberId&&request.status==='PENDING');
  const canDirectLeave=(member:User)=>isGlobalAdmin&&!!member.teamId&&
    (member.role==='MANAGER'||member.role==='OPERATOR')&&member.employmentStatus==='IN_SERVICE';
  const openLeaveForm=(member:User)=>{
    const pending=pendingLeaveFor(member.id);
    setDirectLeaveDate(undefined);
    leaveForm.setFieldsValue({leaveDate:pending?dayjs(pending.leaveDate):beijingDay()});
    setLeaveRequesting(member);
  };
  const pendingLeaveRequests=leaveRequests.filter(request=>request.status==='PENDING');
  const memberModuleSummary=(member:User)=>{if(member.role==='SUPER_ADMIN')return <Typography.Text type="secondary">全局权限</Typography.Text>;const featureOptions=member.role==='MANAGER'?managerFeatureOptions:operatorFeatureOptions;const homeOptions=member.role==='MANAGER'?managerHomeModuleOptions:operatorHomeModuleOptions;const hasConfigured=member.permissions?.length>0;const features=hasConfigured?member.permissions.filter(item=>!item.startsWith('HOME_')&&item!=='DAILY_REPORTS'&&!isRetiredFeature(item)):featureOptions.map(item=>item.value);const homes=hasConfigured?member.permissions.filter(item=>item.startsWith('HOME_')):homeOptions.map(item=>item.value);return <Space size={4} wrap><Tag color={hasConfigured?'purple':'default'}>{hasConfigured?'已配置':'默认配置'}</Tag><Typography.Text type="secondary">功能 {features.length} · 首页 {homes.length}</Typography.Text></Space>;};
  const detailMember=scopedMembers.find(member=>member.id===detailMemberId);
  const detailLeave=detailMember?.employmentStatus==='LEFT'&&detailMember.leftAt?leaveRequests.find(request=>
    request.memberId===detailMember.id&&request.status==='APPROVED'&&request.leaveDate===beijingDay(detailMember.leftAt).format('YYYY-MM-DD')):undefined;
  const currentMonth=beijingDay().format('YYYY-MM');
  return (
    <div className="page team-management-page">
      {ctx}
      <Flex className="team-page-header" justify="space-between" align="center" wrap="wrap" gap={12}>
        <Typography.Title level={2}>团队管理</Typography.Title>
        {(data.user?.role !== "OPERATOR"||departmentAdmin) && (
          <Space wrap size={8}>
            {canEditOrganization&&<Button className="team-page-secondary" danger={pendingLeaveRequests.length>0}
              onClick={()=>setLeaveApprovalOpen(true)}>离职审批{pendingLeaveRequests.length?` (${pendingLeaveRequests.length})`:''}</Button>}
            <Button className="team-page-secondary" icon={<CalendarOutlined/>} onClick={()=>{setVacationOpen(true);setVacationMemberId(undefined);setVacationDays([]);setVacationNote('');setVacationWeekOffset(0);void loadVacations();}}>休假排班</Button>
            <Button type="primary" icon={<PlusOutlined/>} onClick={()=>{setUsernameAutoFill(true);resetPermissions(form,'OPERATOR');form.setFieldsValue({name:'',username:'',role:'OPERATOR',teamId:groupManager?data.user?.teamId:departmentAdmin&&scopedTeams.length===1?scopedTeams[0].id:undefined,active:true,employmentStatus:'IN_SERVICE'});setOpen(true);}}>
              新增成员
            </Button>
          </Space>
        )}
      </Flex>
      {departmentError&&<Alert type="warning" showIcon message="部门列表暂时无法读取" action={<Button onClick={()=>void loadDepartments()}>重试</Button>}/>}
      {organizationEdit&&data.user&&departments&&<OrganizationEditor edit={organizationEdit} user={data.user}
        teams={scopedTeams} members={scopedMembers} departments={departments} onClose={()=>setOrganizationEdit(undefined)}
        onSaved={async()=>{
          const results=await Promise.allSettled([data.refreshDirectory(),loadDepartments()]);
          if(results[0].status==='rejected')msg.warning('已保存，团队列表暂未更新，请刷新页面。');
          else msg.success('已保存');
        }}/>}
      <TeamDirectory choices={departmentOptions} departmentId={departmentId} department={selectedDepartment}
        headName={scopedMembers.find(member=>member.id===selectedDepartment?.headMemberId&&member.active&&member.employmentStatus!=='LEFT')?.name}
        teams={departmentTeams} members={scopedMembers} month={currentMonth} tab={directoryTab}
        onTabChange={setDirectoryTab} onDepartmentChange={selectDepartment} showBrands={isGlobalAdmin}
        onCreateDepartment={canEditDepartments&&departments?()=>setOrganizationEdit({kind:'DEPARTMENT'}):undefined}
        onCreateTeam={canEditOrganization&&departments?()=>setOrganizationEdit({kind:'TEAM'}):undefined}
        onEditDepartment={canEditDepartments&&selectedDepartment?()=>setOrganizationEdit({kind:'DEPARTMENT',department:selectedDepartment}):undefined}
        onEditTeam={canEditOrganization&&departments?team=>setOrganizationEdit({kind:'TEAM',team}):undefined}
        onDeleteTeam={canEditOrganization?setDeletingTeam:undefined} onViewMembers={viewTeamMembers}
        memberTeamId={selectedMemberTeam===ALL_TEAMS?undefined:selectedMemberTeam}
        membersPanel={<div className="team-member-directory">
          <div className="team-directory-member-controls">
            <Input aria-label="搜索成员" allowClear prefix={<SearchOutlined/>} value={memberQuery}
              onChange={event=>setMemberQuery(event.target.value)} placeholder="姓名 / 登录账号 / CRM ID"/>
            <div className="team-directory-member-filters">
              {isGlobalAdmin&&!selectedDepartment&&<Select aria-label="筛选品牌" value={memberBrandFilter}
                onChange={value=>{setMemberBrandFilter(value);setMemberTeamFilter(ALL_TEAMS);}}
                options={[{label:'全部品牌',value:'ALL'},{label:'帧颜',value:'ZHENYAN'},{label:'野美',value:'YEMEI'}]}/>}
              <Select aria-label="筛选小组" value={selectedMemberTeam} onChange={setMemberTeamFilter}
                options={[{label:'全部小组',value:ALL_TEAMS},...visibleTeamOptions.map(team=>({label:team.name,value:team.id}))]}/>
              <Select aria-label="筛选在职状态" value={memberEmploymentFilter} onChange={setMemberEmploymentFilter}
                options={[{label:'在职成员',value:'IN_SERVICE'},{label:'已离职成员',value:'LEFT'},{label:'全部状态',value:'ALL'}]}/>
            </div>
          </div>
          <div className="team-directory-member-actions">
            <Segmented size="small" aria-label="筛选成员身份" value={memberRoleFilter}
              onChange={value=>setMemberRoleFilter(value as 'ALL'|'MANAGER'|'OPERATOR')}
              options={[{label:`全部 ${matchingMembers.length}`,value:'ALL'},{label:`组长 ${roleCounts.MANAGER}`,value:'MANAGER'},{label:`组员 ${roleCounts.OPERATOR}`,value:'OPERATOR'}]}/>
            {canEditOrganization&&<Dropdown trigger={['click']} menu={{items:[
              {key:'MANAGER',label:'批量设置组长模块'},
              {key:'OPERATOR',label:'批量设置组员模块'},
            ],onClick:({key})=>openBatchPermissions(key as 'MANAGER'|'OPERATOR')}}>
              <Button size="small" className="team-directory-batch">批量设置模块 <DownOutlined/></Button>
            </Dropdown>}
          </div>
          <Table
            className="team-directory-table team-directory-members-table"
            size="small"
            rowKey="id"
            dataSource={visibleMembers}
            pagination={{pageSize:12,showSizeChanger:true,showTotal:total=>`共 ${total} 人`}}
            locale={{emptyText:<Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前筛选条件下暂无成员"/>}}
            columns={[
              {title:'成员',dataIndex:'name',render:(_:string,member:User)=><div className="team-directory-name">
                <span className="team-directory-member-avatar" aria-hidden="true">{Array.from(member.name)[0]}</span>
                <div className="team-directory-row-info">
                  <div className="team-directory-member-identity">
                    <Button type="text" className="team-directory-team-link" onClick={()=>setDetailMemberId(member.id)}>{member.name}</Button>
                    <NewcomerTag value={newcomerInfo(member.joinedAt)}/>
                  </div>
                  <div className="team-member-account" title={member.username}>{member.username}</div>
                  <div className="team-directory-mobile-stats">
                    <span>{memberRoleLabel[member.role]}</span><span>{memberTeamName(member)}</span>
                    <span>{member.employmentStatus==='LEFT'?(member.leftAt?`离职 ${beijingDay(member.leftAt).format('YYYY-MM-DD')}`:'离职'):'在职'}</span>
                    <span>{member.active?'登录正常':'登录停用'}</span>
                    {pendingLeaveFor(member.id)&&<span>离职待审批</span>}
                  </div>
                </div>
              </div>},
              {title:'身份',dataIndex:'role',className:'team-directory-wide-column',render:(role:Role)=><span className="team-directory-role">{memberRoleLabel[role]}</span>},
              {title:'团队',dataIndex:'teamId',className:'team-directory-wide-column',render:(_:string|null,member:User)=>memberTeamName(member)},
              {title:'在职状态',dataIndex:'employmentStatus',className:'team-directory-wide-column',render:(value:string,member:User)=><Space size={4} wrap>
                <Tag color={value==='LEFT'?'default':'green'}>{value==='LEFT'?'离职':'在职'}</Tag>
                {value==='LEFT'&&member.leftAt&&<Typography.Text type="secondary">{beijingDay(member.leftAt).format('YYYY-MM-DD')}</Typography.Text>}
                {pendingLeaveFor(member.id)&&<Tag color="gold">离职待审批</Tag>}
              </Space>},
              {title:'登录状态',dataIndex:'active',className:'team-directory-wide-column',render:(active:boolean)=><span className={`team-directory-login ${active?'is-active':'is-inactive'}`}>{active?'正常':'停用'}</span>},
              {title:'操作',className:'team-directory-actions-column',align:'right' as const,render:(_:unknown,member:User)=><Space size={4}>
                {canEditMember(member)&&<Button size="small" type="text" onClick={()=>openEdit(member)}>编辑</Button>}
                <Button size="small" type="text" icon={<EllipsisOutlined/>} aria-label={`${member.name}更多操作`} onClick={()=>setDetailMemberId(member.id)}/>
              </Space>},
            ]}
          />
        </div>}/>
      <Drawer title={detailMember?`${detailMember.name} · 成员资料`:'成员资料'} open={!!detailMemberId} onClose={()=>setDetailMemberId(undefined)} width={480}>
        {detailMember&&<div className="team-member-detail">
          <dl><dt>登录账号</dt><dd>{detailMember.username}</dd><dt>CRM 员工 ID</dt><dd>{detailMember.crmEmployeeId||'待绑定 CRM 员工 ID'}</dd><dt>身份 / 团队</dt><dd>{memberRoleLabel[detailMember.role]} · {memberTeamName(detailMember)}</dd><dt>模块配置</dt><dd>{memberModuleSummary(detailMember)}</dd><dt>入职时间</dt><dd>{dayjs(detailMember.joinedAt).format('YYYY年M月D日')} · {detailMember.joinedAtSource==='CRM'?'CRM自动同步':'手工维护'}</dd><dt>在职天数</dt><dd>第 {employmentDays(detailMember)} 天{detailMember.employmentStatus==='LEFT'?'（截至离职）':''}</dd><dt>在职状态</dt><dd>{detailMember.employmentStatus==='LEFT'?`离职${detailMember.leftAt?` · ${dayjs(detailMember.leftAt).format('YYYY年M月D日')}`:''}`:'在职'}{pendingLeaveFor(detailMember.id)&&<Tag color="gold">离职待审批 · {dayjs(pendingLeaveFor(detailMember.id)!.leaveDate).format('M月D日')}</Tag>}</dd><dt>登录状态</dt><dd>{detailMember.active?'正常':'停用'}</dd></dl>
          <Space wrap>
            {canEditMember(detailMember)&&<><Button onClick={()=>openEdit(detailMember)}>编辑资料</Button><Button onClick={()=>setResetting(detailMember)}>重置密码</Button></>}
            {canRequestLeave(detailMember)&&<Button danger disabled={!!pendingLeaveFor(detailMember.id)}
              onClick={()=>openLeaveForm(detailMember)}>{pendingLeaveFor(detailMember.id)?'离职待审批':'申请离职'}</Button>}
            {canDirectLeave(detailMember)&&<Button danger onClick={()=>openLeaveForm(detailMember)}>办理离职</Button>}
            {canEditOrganization&&canEditMember(detailMember)&&detailMember.employmentStatus!=='LEFT'&&<Button danger={detailMember.active}
              disabled={detailMember.id==='u-admin'} onClick={()=>void toggle(detailMember)}>{detailMember.active?'停用':'启用'}</Button>}
          </Space>
          {detailMember.employmentStatus==='LEFT'&&<dl aria-label="离职记录">
            <dt>离职日期</dt><dd>{detailMember.leftAt?beijingDay(detailMember.leftAt).format('YYYY年M月D日'):'待确认'}</dd>
            {detailLeave&&<><dt>操作人</dt><dd>{detailLeave.reviewerName??'—'}</dd>
              <dt>操作时间</dt><dd>{detailLeave.reviewedAt?leaveRecordTime.format(new Date(detailLeave.reviewedAt)):'—'}</dd></>}
          </dl>}
          {canEditOrganization&&canEditMember(detailMember)&&detailMember.id!==data.user?.id&&detailMember.role!=='SUPER_ADMIN'&&detailMember.employmentStatus!=='LEFT'
            &&<div className="team-member-danger"><Button danger type="link" onClick={()=>setDeletingMember(detailMember)}>删除成员</Button></div>}
        </div>}
      </Drawer>
      <Modal
        title="新增成员"
        open={open}
        onCancel={() => {setOpen(false);setUsernameAutoFill(true);}}
        onOk={create}
        okText="保存"
        confirmLoading={saving}
        cancelButtonProps={{disabled:saving}}
      >
        <Form form={form} layout="vertical">
          <Form.Item
            label="成员姓名"
            name="name"
            rules={[{ required: true }]}
          >
            <Input onChange={event=>{const name=event.target.value;if(usernameAutoFill)void usernameFromName(name).then(username=>{if(usernameAutoFill&&form.getFieldValue('name')===name)form.setFieldValue('username',username);});}} />
          </Form.Item>
              <Form.Item
                label="登录账号"
                name="username"
                extra={usernameAutoFill?'按成员姓名自动生成；可直接修改登录账号；空格会自动忽略':'已手动修改；修改姓名不会覆盖登录账号；空格会自动忽略'}
                rules={[{ required: true, message: "请输入登录账号" }]}
              >
                <Input placeholder="例如 lifei" onChange={event=>{setUsernameAutoFill(false);const username=normalizeAccountUsername(event.target.value);if(username!==event.target.value)form.setFieldValue('username',username);}} />
              </Form.Item>
              <Form.Item label="CRM员工ID" name="crmEmployeeId" extra="绑定后自动读取CRM员工账号创建时间作为入职日期">
                <Input placeholder="例如 1836329200961851392" />
              </Form.Item>
              <Form.Item label="备用入职日期" name="joinedAt" initialValue={dayjs()} rules={[{required:true,message:'请选择入职日期'}]} extra="仅在CRM员工ID不存在或暂时无法读取时使用；CRM时间优先"><DatePicker format="YYYY年M月D日" style={{width:'100%'}}/></Form.Item>
              <Form.Item name="employmentStatus" initialValue="IN_SERVICE" hidden><Input/></Form.Item>
              <Form.Item label="初始密码" name="initialPassword" rules={[{ required: true, min: 8, message: "初始密码至少 8 位" }]} extra="员工可直接使用此密码登录">
                <Input.Password />
              </Form.Item>
              <Form.Item label="身份" name="role" initialValue="OPERATOR"
                extra={newMemberBrand?'按所选身份管理整个品牌。':undefined}>
                <Select disabled={groupManager}
                  options={newMemberRoleOptions(data.user?.role,departmentAdmin)} onChange={role=>resetPermissions(form,role as Role)}
                />
              </Form.Item>
              <Form.Item noStyle shouldUpdate={(previous,current)=>previous.role!==current.role}>{({getFieldValue})=>{
                const role=getFieldValue('role');
                return canEditOrganization&&(role==='MANAGER'||role==='OPERATOR')?<MemberPermissionFields role={role}/>:null;
              }}</Form.Item>
              <Form.Item label="所属团队" name="teamId" hidden={!!newMemberBrand} rules={departmentAdmin?[{required:true,message:"请选择所属团队"}]:undefined}>
                <Select disabled={groupManager}
                  allowClear
                  options={scopedTeams.map((t) => ({
                    label: t.name,
                    value: t.id,
                  }))}
                />
              </Form.Item>
              {groupManager&&<Typography.Paragraph type="secondary">组长只能创建业务专员，新账号将自动加入“{teamName(data.user?.teamId??null)}”。</Typography.Paragraph>}
              <Form.Item
                label="立即启用"
                name="active"
                initialValue
                valuePropName="checked"
              >
                <Switch />
              </Form.Item>
        </Form>
      </Modal>
      <Modal title={`重置密码·${resetting?.name ?? ""}`} open={!!resetting} onCancel={() => setResetting(undefined)} onOk={resetPassword} okText="确认重置">
        <Typography.Paragraph type="secondary">{groupManager?'仅可重置本组业务专员的密码。':'重置后成员可直接使用新密码登录。'}</Typography.Paragraph><Form form={resetForm} layout="vertical"><Form.Item label="新的初始密码" name="initialPassword" rules={[{ required: true, min: 8, message: "密码至少 8 位" }]}><Input.Password /></Form.Item></Form>
      </Modal>
      <Modal title={`编辑成员·${editing?.name ?? ""}`} open={!!editing} onCancel={() => setEditing(undefined)} onOk={saveEdit} okText="保存修改" width={620}>
        <Form form={editForm} layout="vertical">
          <Form.Item label="成员姓名" name="name" rules={[{required:true,message:"请输入成员姓名"}]}><Input /></Form.Item>
          <Form.Item label="登录账号" name="username" extra="空格、换行会自动忽略" rules={[{required:true,message:"请输入登录账号"}]}><Input onChange={event=>{const username=normalizeAccountUsername(event.target.value);if(username!==event.target.value)editForm.setFieldValue('username',username);}} /></Form.Item>
          <Form.Item label="CRM员工ID" name="crmEmployeeId" extra="保存后优先同步CRM账号创建时间"><Input /></Form.Item>
          {groupManager?<Typography.Text type="secondary">组长仅可修改本组业务专员的姓名、登录账号与 CRM 员工 ID；入职日期、在职状态、身份和团队由超管统一维护。</Typography.Text>:<><Form.Item label="备用入职日期" name="joinedAt" rules={[{required:true,message:'请选择入职日期'}]} extra={editing?.joinedAtSource==='CRM'?'当前入职时间来自CRM；修改后如CRM员工ID有效，仍会以CRM时间为准。':'当前为手工维护时间'}><DatePicker format="YYYY年M月D日" style={{width:'100%'}}/></Form.Item>
          <Form.Item label="在职状态"><Input value={editing?.employmentStatus==='LEFT'?'已离职':'在职'} disabled /></Form.Item>
          <Typography.Paragraph type="secondary">请到成员详情办理离职或提交审批。离职日期应与企业微信一致。</Typography.Paragraph>
          <Form.Item label="身份" name="role" rules={[{required:true}]}><Select options={[{label:"业务专员",value:"OPERATOR"},{label:"组长",value:"MANAGER"}]} onChange={role=>editing&&role===editing.role?editForm.setFieldsValue(memberPermissionValues(editing.role,editing.permissions)):resetPermissions(editForm,role as Role)} /></Form.Item>
          <Form.Item label="所属团队" name="teamId" rules={[{required:true,message:"请选择所属团队"}]}><Select options={data.teams.map((team)=>({label:team.name,value:team.id}))} /></Form.Item>
          <Form.Item noStyle shouldUpdate={(previous,current)=>previous.role!==current.role}>{({getFieldValue})=>{
            const role=getFieldValue('role');
            return (role==='MANAGER'||role==='OPERATOR')?<MemberPermissionFields role={role} allowEmptyFeatures={role===editing?.role&&hasOnlyRetiredFeature(editing?.permissions)}/>:null;
          }}</Form.Item>
          <Typography.Text type="secondary">每个团队只能有一名组长。修改身份或团队后，该成员需要重新登录。</Typography.Text></>}
        </Form>
      </Modal>
      <Modal title={`${isGlobalAdmin?'办理离职':'申请离职'} · ${leaveRequesting?.name??''}`}
        open={!!leaveRequesting} onCancel={()=>{if(!leaveSaving){setLeaveRequesting(undefined);setDirectLeaveDate(undefined);leaveForm.resetFields();}}}
        onOk={()=>{
          if(!isGlobalAdmin){void submitLeaveRequest();return;}
          if(directLeaveDate){void confirmDirectLeave();return;}
          void leaveForm.validateFields().then(values=>setDirectLeaveDate(values.leaveDate.format('YYYY-MM-DD'))).catch(()=>{});
        }}
        okText={isGlobalAdmin?(directLeaveDate?'确认离职并停用账号':'下一步'):'提交超管审批'}
        okButtonProps={{danger:!!directLeaveDate}} confirmLoading={leaveSaving} cancelButtonProps={{disabled:leaveSaving}}>
        {directLeaveDate&&<Alert showIcon type="warning" message={`确认 ${leaveRequesting?.name??''} 于 ${directLeaveDate} 离职`}
          description="确认后账号会立即停用，工作台保留人员资料、离职日期和操作记录。"
          action={<Button size="small" disabled={leaveSaving} onClick={()=>setDirectLeaveDate(undefined)}>返回修改</Button>}/>}
        <div hidden={!!directLeaveDate}>
          <Typography.Paragraph type="secondary">{isGlobalAdmin?'请填写与企业微信一致的离职日期，再核对一次成员和日期。':'请填写与企业微信一致的离职日期。超管批准后，工作台会停用账号。'}</Typography.Paragraph>
          <Form form={leaveForm} layout="vertical">
            <Form.Item label="企业微信离职日期" name="leaveDate" rules={[{required:true,message:'请选择离职日期'}]}>
              <DatePicker format="YYYY年M月D日" style={{width:'100%'}} disabledDate={value=>
                (!!leaveRequesting&&value.format('YYYY-MM-DD')<beijingDay(leaveRequesting.joinedAt).format('YYYY-MM-DD'))
                ||(isGlobalAdmin&&value.format('YYYY-MM-DD')>beijingDay().format('YYYY-MM-DD'))}/>
            </Form.Item>
          </Form>
        </div>
      </Modal>
      <Modal title={`离职审批${pendingLeaveRequests.length?` · ${pendingLeaveRequests.length} 项待处理`:''}`} open={leaveApprovalOpen} onCancel={()=>setLeaveApprovalOpen(false)} footer={<Button onClick={()=>setLeaveApprovalOpen(false)}>关闭</Button>} width={760}>
        <Typography.Paragraph type="secondary">审批通过后，系统会按申请中的企业微信离职日期确认离职、停止账号登录；该成员在该月已经产生的客资与成交保留在组长实际进度，个人目标不纳入团队目标合计。</Typography.Paragraph>
        <Table rowKey="id" size="small" dataSource={leaveRequests} pagination={{pageSize:6,hideOnSinglePage:true}} locale={{emptyText:'当前没有离职申请'}} scroll={{x:700}} columns={[
          {title:'成员',dataIndex:'memberName',width:120,render:(value:string,row:LeaveRequest)=><div><b>{value}</b><br/><Typography.Text type="secondary">{row.memberUsername}</Typography.Text></div>},
          {title:'小组',dataIndex:'teamId',width:120,render:teamName},
          {title:'离职日期',dataIndex:'leaveDate',width:120,render:(value:string)=>dayjs(value).format('YYYY年M月D日')},
          {title:'发起人',dataIndex:'requesterName',width:110},
          {title:'状态',dataIndex:'status',width:110,render:(value:LeaveRequest['status'])=><Tag color={value==='APPROVED'?'green':value==='REJECTED'?'default':'gold'}>{value==='PENDING'?'待审批':value==='APPROVED'?'已离职':'已驳回'}</Tag>},
          {title:'操作',width:180,render:(_:unknown,row:LeaveRequest)=>row.status==='PENDING'?<Space><Button size="small" loading={leaveSaving} onClick={()=>void reviewLeaveRequest(row,'REJECT')}>驳回</Button><Button size="small" type="primary" danger loading={leaveSaving} onClick={()=>void reviewLeaveRequest(row,'APPROVE')}>批准离职</Button></Space>:<div>{row.reviewerName??'—'}{row.reviewedAt&&<div><Typography.Text type="secondary">{leaveRecordTime.format(new Date(row.reviewedAt))}</Typography.Text></div>}</div>},
        ]}/>
      </Modal>
      <Modal title="组员休假排班" open={vacationOpen} onCancel={()=>{if(!vacationSaving)setVacationOpen(false);}} footer={<Button onClick={()=>setVacationOpen(false)}>关闭</Button>} width={860}>
        <Typography.Paragraph type="secondary">先点选成员，再点本周休假日期即可完成排班。休假日不进入昨日派单未完成、连续未完成和日报未提交统计；CRM 实际产出仍完整保留。</Typography.Paragraph>
        <section className="vacation-quick-schedule" aria-label="快捷休假排班">
          <div className="vacation-section-head"><div><b>1. 选择休假成员</b><span>仅展示当前在职组员</span></div>{vacationMemberId&&<Tag color="purple">已选择 {vacationMembers.find(member=>member.id===vacationMemberId)?.name}</Tag>}</div>
          <div className="vacation-member-grid">{vacationMembers.map(member=><button key={member.id} type="button" className={vacationMemberId===member.id?'selected':''} aria-pressed={vacationMemberId===member.id} onClick={()=>{setVacationMemberId(member.id);setVacationDays([]);}}><b>{member.name}</b><span>{member.username}</span></button>)}</div>
          {!vacationMembers.length&&<Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无可排班的在职组员"/>}
          <div className="vacation-section-head vacation-day-head"><div><b>2. 选择休假日期</b><span>{vacationDays.length?`已选 ${vacationDays.length} 天，可连续或分散选择`:'点击日期即可选择，可连续多选'}</span></div><Space size={4}><Button size="small" onClick={()=>setVacationWeekOffset(offset=>offset-1)}>上一周</Button><Button size="small" onClick={()=>setVacationWeekOffset(0)}>本周</Button><Button size="small" onClick={()=>setVacationWeekOffset(offset=>offset+1)}>下一周</Button></Space></div>
          <div className="vacation-week-caption">{vacationWeekStart.format('YYYY年M月D日')} — {vacationWeekStart.add(6,'day').format('M月D日')}</div>
          <div className="vacation-day-grid">{vacationWeekDays.map(day=>{const date=day.format('YYYY-MM-DD');const scheduled=!!vacationMemberId&&isVacationScheduled(vacationMemberId,date);const selected=vacationDays.includes(date);return <button key={date} type="button" disabled={!vacationMemberId||scheduled} className={`${selected?'selected ':''}${scheduled?'scheduled':''}`} onClick={()=>toggleVacationDay(date)}><span>{['周一','周二','周三','周四','周五','周六','周日'][day.day()===0?6:day.day()-1]}</span><b>{day.format('M/D')}</b><small>{scheduled?'已排班':selected?'已选择':'可休假'}</small></button>;})}</div>
          <div className="vacation-note-row"><Input value={vacationNote} onChange={event=>setVacationNote(event.target.value)} maxLength={200} placeholder="说明（可选），例如：年假、调休、培训"/><Button type="primary" loading={vacationSaving} disabled={!vacationMemberId||!vacationDays.length} onClick={()=>void saveVacation()}>保存 {vacationDays.length?`${vacationDays.length} 天`:'休假排班'}</Button></div>
        </section>
        <Card size="small" style={{marginTop:18}} title="近 7 天与未来 30 天排班"><Table size="small" loading={vacationLoading} rowKey="id" dataSource={vacations} pagination={{pageSize:6,hideOnSinglePage:true}} locale={{emptyText:'暂无已排休假'}} columns={[{title:'成员',dataIndex:'memberName',render:(name:string,row:MemberVacation)=><div><b>{name}</b><br/><Typography.Text type="secondary">{row.memberUsername}</Typography.Text></div>},{title:'休假日期',render:(_:unknown,row:MemberVacation)=>`${dayjs(row.startDate).format('M月D日')}—${dayjs(row.endDate).format('M月D日')}`},{title:'说明',dataIndex:'note',render:(value:string|null)=>value??'—'},{title:'操作',render:(_:unknown,row:MemberVacation)=><Button danger type="link" loading={vacationSaving} onClick={()=>void removeVacation(row)}>删除</Button>}]}/></Card>
      </Modal>
      <Modal title={batchRole=== 'MANAGER'?'批量设置组长模块':'批量设置组员模块'} open={!!batchRole} onCancel={()=>{if(!batchSaving){setBatchRole(undefined);setBatchMemberIds([]);}}} onOk={()=>void saveBatchPermissions()} okText="覆盖并保存" width={620} confirmLoading={batchSaving} cancelButtonProps={{disabled:batchSaving}}>
        <Typography.Paragraph type="secondary">将覆盖当前筛选条件下的 <b>{batchMemberIds.length}</b> 名{batchRole==='MANAGER'?'组长':'组员'}配置。工作台首页与每日数据填报／核验是固定核心模块，其余功能可独立开关；学习入口与首页学习卡需分别勾选。</Typography.Paragraph>
        <Form form={batchForm} layout="vertical">
          {batchRole&&<MemberPermissionFields role={batchRole}/>}
        </Form>
      </Modal>
      <Modal title={`删除成员“${deletingMember?.name ?? ""}”？`} open={!!deletingMember} okText="确认删除" okButtonProps={{ danger: true, loading: deleteLoading }} cancelText="取消" onCancel={() => !deleteLoading && setDeletingMember(undefined)} onOk={confirmDeleteMember}>
        删除后，该成员的个人目标和相关任务也会删除，绑定的 CRM 员工ID将被释放。此操作不可撤销。
      </Modal>
      <Modal title={`删除团队“${deletingTeam?.name ?? ""}”？`} open={!!deletingTeam} okText="确认删除" okButtonProps={{ danger: true, loading: deleteLoading }} cancelText="取消" onCancel={() => !deleteLoading && setDeletingTeam(undefined)} onOk={confirmDeleteTeam}>
        仅空团队可以删除；团队内仍有成员时，系统会阻止删除并给出提示。
      </Modal>
    </div>
  );
}
function MetricPage({ data }: { data: ReturnType<typeof useWorkspace> }) {
  const [kind, setKind] = useState<"metric" | "TEAM" | "USER">();
  const [savingGoal, setSavingGoal] = useState(false);
  const [deletingGoal,setDeletingGoal]=useState<Goal>();
  const [editingGoal,setEditingGoal]=useState<Goal>();
  const [goalDeleteLoading,setGoalDeleteLoading]=useState(false);
  const [dailyOpen,setDailyOpen]=useState(false);
  const [editingDailyGoal,setEditingDailyGoal]=useState<DailyGoal>();
  const [dailyMode,setDailyMode]=useState<'DATE'|'LONG_TERM'>('DATE');
  const [dailyForm]=Form.useForm();
  const [goalEditForm]=Form.useForm();
  const [goalView,setGoalView]=useState<'ALL'|'USER'|'TEAM'>('ALL');
  const [goalMonth,setGoalMonth]=useState<string>(()=>dayjs().format('YYYY-MM'));
  const [goalSection,setGoalSection]=useState<'MONTH'|'DAILY'|'HISTORY'>('MONTH');
  const [goalMetric,setGoalMetric]=useState<string>('all');
  const [form] = Form.useForm();
  const [msg, ctx] = message.useMessage();
  const actor=data.user;
  const isGlobalGoalAdmin=actor?.role==='SUPER_ADMIN';
  const canManageTeamGoals=isAdminRole(actor?.role)||!!actor?.departmentAdmin;
  const ownBrand=roleBrand(actor?.role);
  const monthlyTargetMembers=data.members.filter(member=>member.active&&(canManageTeamGoals||
    (actor?.role==='MANAGER'&&!!actor.teamId&&member.teamId===actor.teamId
      &&(member.role==='OPERATOR'||member.id===actor.id)&&member.employmentStatus!=='LEFT')));
  const editableMembers=new Set(monthlyTargetMembers.map(member=>member.id));
  const canEditGoal=(goal:Goal)=>canManageTeamGoals||(actor?.role==='MANAGER'&&goal.scope==='USER'&&!!goal.userId&&editableMembers.has(goal.userId));
  const goalTeams=data.teams.filter(team=>!ownBrand||(team.brand??'ZHENYAN')===ownBrand);
  const brandLabels={ZHENYAN:'帧颜',YEMEI:'野美'};
  const openGoalForm=(next:NonNullable<typeof kind>)=>{form.resetFields();setKind(next);};
  const create = async () => {
    if (!kind||savingGoal) return;
    let values;
    try { values = await form.validateFields(); } catch { return; }
    if (kind==='TEAM'&&!canManageTeamGoals) return;
    const metricTargets=kind==='TEAM'?
      [{metricCode:'first_dispatch_customers',target:values.firstDispatchCustomers},{metricCode:'gmv',target:values.gmv}]
        .filter(item=>typeof item.target==='number'):values.metricTargets;
    if (kind==='TEAM'&&!metricTargets.length) {
      msg.warning('请至少填写派单客资目标或成交金额目标');
      return;
    }
    const payload=kind==='metric'?values:{scope:kind,month:values.month.format('YYYY-MM'),targetIds:values.targetIds,metricTargets};
    setSavingGoal(true);
    try {
      await api(kind==='metric'?'/admin/metric-definitions':'/admin/goals',{method:'POST',body:JSON.stringify(payload)});
      msg.success(kind==='metric'?'指标已创建':kind==='TEAM'?'团队月目标已保存':'个人月目标已保存');
      setKind(undefined);
      form.resetFields();
      await data.reload();
    } catch (error) {
      const code=error instanceof Error?error.message:'';
      msg.error(code.includes('TEAM_GOAL_ADMIN_REQUIRED')?'团队月目标由超管设置':code.includes('OUTSIDE_SCOPE')?'所选对象不在可设置范围内':code.includes('DUPLICATE_CODE')?'指标编码已存在':'保存失败，请检查填写内容后重试');
    } finally {
      setSavingGoal(false);
    }
  };
  const metricName = (code: string) =>
    monthlyGoalMetrics.find(m=>m.code===code)?.name ?? data.metrics.find((m) => m.code === code)?.name ?? code;
  const targetName = (goal: Goal) => {
    if (goal.scope==='USER') return data.members.find(member=>member.id===goal.userId)?.name??'成员';
    const team=goalTeams.find(item=>item.id===goal.teamId);
    if (!team) return '小组';
    return isGlobalGoalAdmin?`${brandLabels[team.brand??'ZHENYAN']} · ${team.name}`:team.name;
  };
  const visibleGoals=data.goals.filter((goal)=>(goalSection==='HISTORY'?!isMonthlyGoalMetric(goal.metricCode):isMonthlyGoalMetric(goal.metricCode))&&(goalView==='ALL'||goal.scope===goalView)&&(goalMonth==='all'||goal.month===goalMonth)&&(goalMetric==='all'||goal.metricCode===goalMetric));
  const totalFor=(metric:string,scope:Goal['scope'])=>visibleGoals
    .filter(goal=>goal.metricCode===metric&&goal.scope===scope).reduce((sum,goal)=>sum+goal.target,0);
  const goalGroupsMap=new Map<string,Goal[]>();
  visibleGoals.forEach((goal)=>{
    const ownerId=goal.scope==='TEAM'?goal.teamId:goal.userId;
    const key=`${goal.scope}:${ownerId??'unassigned'}:${goal.month}`;
    goalGroupsMap.set(key,[...(goalGroupsMap.get(key)??[]),goal]);
  });
  const groupedGoals=Array.from(goalGroupsMap.values()).map((goals)=>({id:goals.map((goal)=>goal.id).join('-'),goal:goals[0],goals}));
  const goalValue=(goal:Goal)=>{
    const unit=data.metrics.find((metric)=>metric.code===goal.metricCode)?.unit;
    return `${goal.target.toLocaleString()}${unit?` ${unit}`:''}`;
  };
  const confirmDeleteGoal=async()=>{
    if(!deletingGoal)return;
    setGoalDeleteLoading(true);
    try{await api(`/admin/goals/${deletingGoal.id}`,{method:'DELETE'});msg.success('目标已删除');setDeletingGoal(undefined);await data.reload();}
    catch{msg.error('目标删除失败，请稍后重试');}
    finally{setGoalDeleteLoading(false);}
  };
  const openGoalEdit=(goal:Goal)=>{setEditingGoal(goal);goalEditForm.setFieldsValue({target:goal.target});};
  const saveGoalEdit=async()=>{if(!editingGoal)return;try{const {target}=await goalEditForm.validateFields();await api('/admin/goals',{method:'POST',body:JSON.stringify({month:editingGoal.month,scope:editingGoal.scope,targetIds:[editingGoal.scope==='TEAM'?editingGoal.teamId:editingGoal.userId],metricTargets:[{metricCode:editingGoal.metricCode,target}]})});msg.success('目标已更新');setEditingGoal(undefined);goalEditForm.resetFields();await data.reload();}catch{msg.error('目标更新失败，请检查目标值后重试');}};
  const openDailyGoalEdit=(goal:DailyGoal)=>{setEditingDailyGoal(goal);setDailyMode(goal.date==='LONG_TERM'?'LONG_TERM':'DATE');dailyForm.setFieldsValue({dateRange:goal.date==='LONG_TERM'?undefined:[dayjs(goal.date),dayjs(goal.date)],targetIds:[goal.userId],target:goal.target});setDailyOpen(true);};
  const saveDailyGoals=async()=>{try{const values=await dailyForm.validateFields();const [start,end]=values.dateRange??[];const result=await api<{saved:number;dates:number}>('/daily-goals/batch',{method:'POST',body:JSON.stringify({...values,date:dailyMode==='LONG_TERM'?'LONG_TERM':undefined,startDate:dailyMode==='LONG_TERM'?undefined:start.format('YYYY-MM-DD'),endDate:dailyMode==='LONG_TERM'?undefined:end.format('YYYY-MM-DD')})});msg.success(dailyMode==='LONG_TERM'?'长期每日派单目标已更新':`已为 ${values.targetIds.length} 位成员设置 ${result.dates} 天目标`);setDailyOpen(false);setEditingDailyGoal(undefined);dailyForm.resetFields();await data.reload();}catch{msg.error('每日派单目标保存失败，请检查日期、权限及新人最低要求');}};
  const dailyMembers=data.members.filter((member)=>member.active&&member.role!=='SUPER_ADMIN'&&(canManageTeamGoals||member.teamId===data.user?.teamId));
  return (
    <div className="page">
      {ctx}
      <Flex className="goal-page-header" justify="space-between" align="center" wrap="wrap" gap={16}>
        <div>
          <Typography.Title level={2}>目标管理</Typography.Title>
          <Typography.Paragraph type="secondary">{canManageTeamGoals?'按月为各小组设置派单客资与成交金额目标，也可单独设置成员的个人目标。':'团队月目标由超管设置。组长可查看本组目标，并设置自己和本组成员的个人目标。'}</Typography.Paragraph>
        </div>
        {data.user?.role !== "OPERATOR" && (
          <Space className="goal-page-actions" wrap>
            <Button onClick={()=>{setEditingDailyGoal(undefined);setDailyMode('DATE');dailyForm.setFieldsValue({dateRange:[dayjs(),dayjs()],targetIds:dailyMembers.map((member)=>member.id),target:undefined});setDailyOpen(true);}}>设置每日目标</Button>
            <Button type={canManageTeamGoals?'default':'primary'} onClick={()=>openGoalForm('USER')}>设置个人月目标</Button>
            {canManageTeamGoals&&<Button type="primary" onClick={()=>openGoalForm('TEAM')}>设置团队月目标</Button>}
            {isGlobalGoalAdmin&&<Button type="text" onClick={()=>openGoalForm('metric')}>新增指标</Button>}
          </Space>
        )}
      </Flex>
      <Segmented className="goal-section-tabs" value={goalSection} onChange={value=>{setGoalSection(value as typeof goalSection);setGoalMetric('all');}} options={[{label:'月度目标',value:'MONTH'},{label:'每日派单目标',value:'DAILY'},{label:'历史客资目标',value:'HISTORY'}]}/>
      {goalSection!=='DAILY'&&<>
      {goalSection==='MONTH'&&<Row className="goal-summary-grid" gutter={[16,16]}>
        <Col xs={24} md={8}><Card className="goal-summary-card"><Statistic title="已配置对象" value={groupedGoals.length} suffix="个"/><Typography.Text type="secondary">当前筛选条件下的团队或成员</Typography.Text></Card></Col>
        <Col xs={24} md={8}><Card className="goal-summary-card"><Statistic title={goalView==='USER'?'个人派单客资目标合计':'团队派单客资目标合计'} value={totalFor('first_dispatch_customers',goalView==='USER'?'USER':'TEAM')} suffix="人"/>{goalView==='ALL'&&<Typography.Text type="secondary">个人目标合计 {totalFor('first_dispatch_customers','USER').toLocaleString()} 人</Typography.Text>}</Card></Col>
        <Col xs={24} md={8}><Card className="goal-summary-card"><Statistic title={goalView==='USER'?'个人成交金额目标合计':'团队成交金额目标合计'} value={totalFor('gmv',goalView==='USER'?'USER':'TEAM')} prefix="¥" precision={0}/>{goalView==='ALL'&&<Typography.Text type="secondary">个人目标合计 ¥{totalFor('gmv','USER').toLocaleString()}</Typography.Text>}</Card></Col>
      </Row>}
      <Card className="goal-list-card" title={goalSection==='HISTORY'?'历史目标（仅供查阅）':'月度目标'} extra={<Typography.Text type="secondary">共 {groupedGoals.length} 个目标对象</Typography.Text>}>
        <Flex className="goal-filter-bar" gap={12} wrap="wrap" align="center">
          <Segmented value={goalView} onChange={(value)=>setGoalView(value as typeof goalView)} options={[{label:'全部',value:'ALL'},{label:'个人',value:'USER'},{label:'团队',value:'TEAM'}]}/>
          <Select value={goalMonth} onChange={setGoalMonth} style={{width:150}} options={[{label:'全部月份',value:'all'},...[...new Set([dayjs().format('YYYY-MM'),...data.goals.map((goal)=>goal.month)])].sort().reverse().map((month)=>({label:`${month.slice(0,4)}年${Number(month.slice(5))}月`,value:month}))]}/>
          <Select value={goalMetric} onChange={setGoalMetric} style={{width:150}} options={[{label:'全部指标',value:'all'},...(goalSection==='HISTORY'?data.metrics:monthlyGoalMetrics).map((metric)=>({label:metric.name,value:metric.code}))]}/>
        </Flex>
        <Table
          rowKey="id"
          dataSource={groupedGoals}
          locale={{emptyText:'当前筛选条件下暂无月目标。'}}
          pagination={{pageSize:10,showSizeChanger:true,showTotal:(total)=>`共 ${total} 个对象`}}
          columns={[
            { title: "目标对象", render: (_, row) => <Space size={8}><b>{targetName(row.goal)}</b><Tag color={row.goal.scope==='TEAM'?'purple':'default'}>{row.goal.scope==='TEAM'?'团队':'个人'}</Tag></Space>, sorter:(a,b)=>targetName(a.goal).localeCompare(targetName(b.goal),'zh-CN') },
            { title: "目标值", render: (_,row) => <div className="goal-chip-list">{row.goals.map((goal:Goal)=><div className={`goal-chip ${goal.metricCode==='gmv'?'is-money':''}`} key={goal.id}><span>{metricName(goal.metricCode)}</span><b>{goalValue(goal)}</b>{goalSection!=='HISTORY'&&canEditGoal(goal)&&<Button type="link" size="small" onClick={()=>openGoalEdit(goal)}>修改</Button>}{goalSection!=='HISTORY'&&canManageTeamGoals&&<Button danger type="link" size="small" onClick={()=>setDeletingGoal(goal)}>删除</Button>}</div>)}</div> },
            { title: "月份", width:150, render: (_,row) => <Tag color="purple">{row.goal.month.slice(0,4)}年{Number(row.goal.month.slice(5))}月</Tag>, sorter:(a,b)=>a.goal.month.localeCompare(b.goal.month), defaultSortOrder:'descend' as const },
          ]}
        />
      </Card>
      </>}
      {goalSection==='DAILY'&&<Card className="goal-list-card" title="每日派单目标">
        <div className="goal-support-content">
          <Typography.Title level={4}>每日派单目标</Typography.Title>
          <Typography.Paragraph type="secondary">新人派单规则：前14天每天0人，第15—21天每天2人，第22天起每天3人。按当天首次派单客户去重统计，包含老客；手动目标可提高要求。</Typography.Paragraph>
          <Table rowKey="id" dataSource={data.dailyGoals.filter((goal)=>goal.metricCode==='first_dispatch_customers'&&goal.source!=='ONBOARDING')} pagination={false} locale={{emptyText:'暂无手动派单目标；新人派单要求已自动执行。'}} columns={[{title:'成员',dataIndex:'userId',render:(userId:string)=>data.members.find((member)=>member.id===userId)?.name??'成员'},{title:'团队',dataIndex:'userId',render:(userId:string)=>{const member=data.members.find((item)=>item.id===userId);return data.teams.find((team)=>team.id===member?.teamId)?.name??'未分组';}},{title:'生效日期',dataIndex:'date',render:(value:string)=>value==='LONG_TERM'?<Tag color="purple">长期每日</Tag>:dayjs(value).format('YYYY年M月D日')},{title:'派单客资目标',dataIndex:'target',render:(value:number)=>`${value.toLocaleString()} 人`},...(data.user?.role!=='OPERATOR'?[{title:'操作',width:100,render:(_:unknown,goal:DailyGoal)=><Button type="link" onClick={()=>openDailyGoalEdit(goal)}>修改</Button>}]:[])]}/>
        </div>
      </Card>}
      {goalSection==='HISTORY'&&<Card title="历史每日有效客资目标"><Table rowKey="id" dataSource={data.dailyGoals.filter(goal=>goal.metricCode!=='first_dispatch_customers')} columns={[{title:'成员',dataIndex:'userId',render:(id:string)=>data.members.find(m=>m.id===id)?.name??'成员'},{title:'生效日期',dataIndex:'date'},{title:'原有效客资目标',dataIndex:'target'}]} pagination={{pageSize:10}}/></Card>}
      <details className="goal-support-details"><summary>查看指标库</summary><div className="goal-support-content"><Table rowKey="id" dataSource={data.metrics} pagination={false} columns={[{title:"指标",dataIndex:"name"},{title:"编码",dataIndex:"code"},{title:"单位",dataIndex:"unit"}]}/></div></details>
      <Modal
        title={kind==='metric'?'新增指标':kind==='TEAM'?'设置团队月目标':'设置个人月目标'}
        open={!!kind}
        width={kind==='USER'?720:undefined}
        onCancel={() => {if(!savingGoal)setKind(undefined);}}
        onOk={create}
        okText="保存"
        confirmLoading={savingGoal}
        destroyOnHidden
      >
        <Form form={form} layout="vertical" preserve={false}>
          {kind === "metric" ? (
            <>
              <Form.Item
                label="指标名称"
                name="name"
                rules={[{ required: true }]}
              >
                <Input />
              </Form.Item>
              <Form.Item
                label="指标编码"
                name="code"
                rules={[{ required: true, pattern: /^[a-z][a-z0-9_]*$/ }]}
              >
                <Input placeholder="例如 valid_customers" />
              </Form.Item>
              <Form.Item label="单位" name="unit" rules={[{ required: true }]}>
                <Input placeholder="人、元、单" />
              </Form.Item>
              <Form.Item label="CRM字段" name="crmField">
                <Input />
              </Form.Item>
            </>
          ) : kind && (
            <>
              <Form.Item label="月份" name="month" initialValue={goalMonth==='all'?dayjs():dayjs(`${goalMonth}-01`)} rules={[{ required: true }]}>
                <DatePicker picker="month" format="YYYY年MM月" placeholder="请选择月份" style={{ width: "100%" }} />
              </Form.Item>
              {kind==='TEAM'?<>
                {isGlobalGoalAdmin&&<Form.Item label="品牌" name="brand" initialValue="ALL">
                  <Select options={[{value:'ALL',label:'全部品牌'},{value:'ZHENYAN',label:'帧颜'},{value:'YEMEI',label:'野美'}]} onChange={()=>form.setFieldValue('targetIds',[])}/>
                </Form.Item>}
                <Form.Item noStyle shouldUpdate={(previous,current)=>previous.brand!==current.brand}>
                  {({getFieldValue})=>{
                    const brand=getFieldValue('brand')??'ALL';
                    const options=goalTeams.filter(team=>brand==='ALL'||(team.brand??'ZHENYAN')===brand).map(team=>({
                      label:isGlobalGoalAdmin?`${brandLabels[team.brand??'ZHENYAN']} · ${team.name}`:team.name,value:team.id,
                    }));
                    return <Form.Item label="选择小组（可多选）" name="targetIds" rules={[{required:true,message:'请选择小组'}]}
                      extra="多选时，每个小组分别使用下方填写的目标值。">
                      <BulkSelect optionFilterProp="label" maxTagCount="responsive" options={options}/>
                    </Form.Item>;
                  }}
                </Form.Item>
                <Form.Item label="团队派单客资目标" name="firstDispatchCustomers">
                  <InputNumber min={0} precision={0} style={{width:'100%'}} addonAfter="人"/>
                </Form.Item>
                <Form.Item label="团队成交金额目标" name="gmv">
                  <InputNumber min={0} precision={2} style={{width:'100%'}} addonAfter="元"/>
                </Form.Item>
              </>:<>
                <Form.Item label="选择成员（可多选）" name="targetIds" rules={[{required:true,message:'请选择成员'}]}>
                  <BulkSelect optionFilterProp="label" maxTagCount="responsive" options={monthlyTargetMembers.map(member=>({
                    label:`${member.name}（${member.username}）`,value:member.id,
                  }))}/>
                </Form.Item>
                <Form.List name="metricTargets" initialValue={[{}]}>
                {(fields,{add,remove})=><><Typography.Text strong>指标与目标值（可添加多项）</Typography.Text><div className="desktop-scroll-list">{fields.map((field,index)=><Row gutter={12} key={field.key} style={{marginTop:12}}><Col span={11}><Form.Item name={[field.name,'metricCode']} rules={[{required:true,message:'请选择指标'}]}><Select placeholder="选择指标" options={monthlyGoalMetrics.map((m)=>({label:m.name,value:m.code}))}/></Form.Item></Col><Col span={10}><Form.Item name={[field.name,'target']} rules={[{required:true,message:'请输入目标值'}]}><InputNumber min={0} placeholder="目标值" style={{width:'100%'}}/></Form.Item></Col><Col span={3}><Button danger disabled={fields.length===1} onClick={()=>remove(field.name)}>删除</Button></Col></Row>)}</div><Button type="dashed" block onClick={()=>add()}>＋ 添加指标</Button></>}
                </Form.List>
              </>}
            </>
          )}
        </Form>
      </Modal>
      <Modal title={editingDailyGoal?'修改每日派单目标':'批量设置每日派单目标'} open={dailyOpen} onCancel={()=>{setDailyOpen(false);setEditingDailyGoal(undefined);dailyForm.resetFields();}} onOk={saveDailyGoals} okText={editingDailyGoal?'保存修改':'保存目标'}>
        <Form form={dailyForm} layout="vertical"><Form.Item label="生效方式"><Segmented disabled={!!editingDailyGoal} block value={dailyMode} onChange={(value)=>setDailyMode(value as typeof dailyMode)} options={[{label:'指定日期或区间',value:'DATE'},{label:'长期每日',value:'LONG_TERM'}]}/></Form.Item>{dailyMode==='DATE'&&<Form.Item label="日期范围" name="dateRange" rules={[{required:true,message:'请选择开始和结束日期'}]} extra="可选同一天；最多连续 31 天。"><RangePicker disabled={!!editingDailyGoal} format="YYYY年MM月DD日" style={{width:'100%'}}/></Form.Item>}<Form.Item label="选择成员（可多选）" name="targetIds" rules={[{required:true,message:'请选择成员'}]}><BulkSelect disabled={!!editingDailyGoal} maxTagCount="responsive" options={dailyMembers.map((member)=>({label:`${member.name}（${member.username}）`,value:member.id}))}/></Form.Item><Form.Item label="每人每日派单客资目标" name="target" rules={[{required:true,message:'请输入目标值'}]}><InputNumber min={0} precision={0} style={{width:'100%'}} addonAfter="人"/></Form.Item><Form.Item noStyle shouldUpdate>{({getFieldValue})=>{const ids:string[]=getFieldValue("targetIds")??[];const dates=getFieldValue("dateRange");return <Alert type="info" showIcon message={`影响 ${ids.length} 位成员 · ${dailyMode==='LONG_TERM'?'长期每日':dates?.[0]&&dates?.[1]?`${dates[0].format('YYYY年M月D日')}—${dates[1].format('YYYY年M月D日')}`:'请选择日期'}`} description={ids.map(id=>dailyMembers.find(member=>member.id===id)?.name??id).join("、")||"请选择成员"}/>;}}</Form.Item></Form>
      </Modal>
      <Modal title={`修改${editingGoal?`${targetName(editingGoal)}的${metricName(editingGoal.metricCode)}目标`:''}`} open={!!editingGoal} onCancel={()=>{setEditingGoal(undefined);goalEditForm.resetFields();}} onOk={()=>void saveGoalEdit()} okText="保存修改"><Typography.Paragraph type="secondary">{editingGoal&&`${editingGoal.month.slice(0,4)}年${Number(editingGoal.month.slice(5))}月 · ${editingGoal.scope==='TEAM'?'团队目标':'个人目标'}`}</Typography.Paragraph><Form form={goalEditForm} layout="vertical"><Form.Item label="目标值" name="target" rules={[{required:true,message:'请输入目标值'}]}><InputNumber min={0} precision={editingGoal?.metricCode==='gmv'?2:0} style={{width:'100%'}} addonAfter={editingGoal?data.metrics.find(metric=>metric.code===editingGoal.metricCode)?.unit:''}/></Form.Item></Form></Modal>
      <Modal title="确认删除这条目标？" open={!!deletingGoal} okText="确认删除" okButtonProps={{danger:true,loading:goalDeleteLoading}} cancelText="取消" onCancel={()=>!goalDeleteLoading&&setDeletingGoal(undefined)} onOk={confirmDeleteGoal}>
        {deletingGoal&&`${targetName(deletingGoal)} · ${metricName(deletingGoal.metricCode)} · ${deletingGoal.target.toLocaleString()}`}<br/><Typography.Text type="secondary">删除后无法恢复。</Typography.Text>
      </Modal>
    </div>
  );
}
function MemberProfilePage({data}:{data:ReturnType<typeof useWorkspace>}) {
  const {id}=useParams();const nav=useNavigate();const [submissions,setSubmissions]=useState<LearningSubmission[]>([]);
  const member=data.members.find((item)=>item.id===id);const team=data.effectiveness?.teams.find((item)=>item.teamId===member?.teamId);const effect=team?.members.find((item)=>item.memberId===id);const tasks=data.tasks.filter((item)=>item.assigneeId===id);const interventions=data.interventionEffects.filter((item)=>item.memberId===id);
  const allowed=member&&(isAdminRole(data.user?.role)||data.user?.id===member.id||data.user?.role==='MANAGER'&&data.user.teamId===member.teamId);
  useEffect(()=>{if(allowed)void api<LearningSubmission[]>('/learning/submissions').then((items)=>setSubmissions(items.filter((item)=>item.userId===id)));},[id,allowed]);
  if(!allowed)return <div className="page"><Empty description="无权查看该成员资料"/></div>;if(!effect)return <div className="page"><Empty description="该成员暂无成长快照"/></div>;
  const status=effect.status==='AVERAGE_REACHED'?{color:'green',label:'已达团队人均'}:effect.status==='NEAR_AVERAGE'?{color:'orange',label:'接近团队人均'}:{color:'red',label:'需要重点提升'};return <div className="page member-profile"><Flex justify="space-between" align="center"><div><Button type="link" onClick={()=>nav(-1)}>← 返回</Button><Typography.Title level={2}>{member.name} <NewcomerTag value={effect.newcomer}/> · 个人成长档案</Typography.Title><Typography.Paragraph type="secondary">{team?.teamName} · {dayjs(member.joinedAt).format('YYYY年M月D日')}入职 · 第 {effect.daysInRole} 天 · {effect.stage} <Tag color={member.joinedAtSource==='CRM'?'green':'default'}>{member.joinedAtSource==='CRM'?'CRM入职时间':'手工入职时间'}</Tag></Typography.Paragraph></div><Tag color={status.color}>{status.label}</Tag></Flex>
    <Row gutter={[14,14]}><Col xs={12} lg={6}><Card><Statistic title="当前人均达成" value={effect.averageScore} suffix="%"/></Card></Col><Col xs={12} lg={6}><Card><Statistic title="学习通过率" value={effect.learningRate} suffix="%"/></Card></Col><Col xs={12} lg={6}><Card><Statistic title="待完成任务" value={effect.openTasks} suffix="项"/></Card></Col><Col xs={12} lg={6}><Card><Statistic title="首次达标" value={effect.daysToAverage??0} suffix={effect.daysToAverage?'天':'未达标'}/></Card></Col></Row>
    <div className="section-title"><Typography.Title level={3}>指标与成长趋势</Typography.Title><Typography.Text type="secondary">连续落后 {effect.consecutiveBelowDays} 天</Typography.Text></div><Card className="panel"><Row gutter={[16,16]}>{[['有效客资',effect.values.validLeads,team?.benchmarks.validLeads],['派单客户',effect.values.dispatchCustomers,team?.benchmarks.dispatchCustomers],['成交金额',effect.values.gmv,team?.benchmarks.gmv]].map(([name,value,benchmark])=><Col xs={24} md={8} key={String(name)}><div className="growth-metric"><span>{name}</span><b>{Number(value).toLocaleString()}{name==='成交金额'?'元':'人'}</b><small>团队人均 {Math.round(Number(benchmark??0)).toLocaleString()}</small></div></Col>)}</Row><MiniTrend values={effect.trend.map((item)=>item.averageScore)}/></Card>
    <Row gutter={[18,18]} style={{marginTop:18}}><Col xs={24} xl={12}><Card className="panel" title="学习验收记录"><Table size="small" rowKey="id" pagination={false} dataSource={submissions} columns={[{title:'课程',render:(_,item)=>item.moduleId},{title:'状态',render:(_,item)=><Tag color={item.status==='APPROVED'?'green':item.status==='REJECTED'?'red':'orange'}>{item.status==='APPROVED'?'通过':item.status==='REJECTED'?'重做':'待验收'}</Tag>},{title:'提交时间',dataIndex:'submittedAt',render:(value)=>dayjs(value).format('M月D日 HH:mm')}]} /></Card></Col><Col xs={24} xl={12}><Card className="panel" title="任务与干预记录"><Table size="small" rowKey="id" pagination={false} dataSource={tasks} columns={[{title:'任务',dataIndex:'title'},{title:'诊断',dataIndex:'diagnosisType',render:(value)=>value??'常规任务'},{title:'状态',dataIndex:'status',render:(value)=><Tag>{value==='DONE'?'已完成':value==='SUBMITTED'?'待验收':'进行中'}</Tag>}]} />{interventions.length>0&&<Typography.Paragraph type="secondary">最近干预：{interventions[0].diagnosisType}，指标变化 {interventions[0].change>=0?'+':''}{interventions[0].change}</Typography.Paragraph>}</Card></Col></Row>
  </div>;
}

function LearningMapPage({data}:{data:ReturnType<typeof useWorkspace>}) {
  const [items,setItems]=useState<LearningModule[]>([]);const [submissions,setSubmissions]=useState<LearningSubmission[]>([]);const [selected,setSelected]=useState<LearningModule>();const [open,setOpen]=useState(false);const [editing,setEditing]=useState<LearningModule>();const [form]=Form.useForm();const [answerForm]=Form.useForm();const [msg,ctx]=message.useMessage();const admin=data.user?.role==='SUPER_ADMIN',manager=data.user?.role==='MANAGER'||isBrandAdminRole(data.user?.role);
  const load=async()=>{setItems(await api<LearningModule[]>(admin?'/admin/learning/modules':'/learning/modules'));if(manager)setSubmissions(await api<LearningSubmission[]>('/learning/submissions'));};
  useEffect(()=>{void load();},[admin,manager]);
  const launch=(item:LearningModule)=>{const app=data.apps.find((value)=>value.id===item.appId);if(!app)return;app.openMode==='NEW_TAB'?window.open(app.url,'_blank'):window.location.assign(`/apps/${app.id}`);};
  const submit=async(item:LearningModule)=>{const {answer}=await answerForm.validateFields();await api(`/learning/modules/${item.id}/submit`,{method:'POST',body:JSON.stringify({answer})});msg.success('实操结果已提交，等待组长验收');setSelected(undefined);answerForm.resetFields();await load();};
  const review=async(item:LearningSubmission,approved:boolean)=>{let feedback='';if(!approved)feedback=await new Promise<string>((resolve)=>{let value='';Modal.confirm({title:'退回重做',content:<Input.TextArea placeholder="请写清需要改进的地方" onChange={(event)=>value=event.target.value}/>,okText:'确认退回',onOk:()=>value.trim()?resolve(value.trim()):Promise.reject(),onCancel:()=>resolve('')});});if(!approved&&!feedback)return;await api(`/learning/submissions/${item.id}/review`,{method:'PATCH',body:JSON.stringify({approved,feedback})});msg.success(approved?'已通过验收':'已退回重做');await load();};
  const show=(item?:LearningModule)=>{setEditing(item);form.setFieldsValue(item??{stage:'基础学习',teamIds:[],sort:items.length+1,enabled:true,assessmentType:'REVIEW'});setOpen(true);};
  const save=async()=>{const values=await form.validateFields();await api(editing?`/admin/learning/modules/${editing.id}`:'/admin/learning/modules',{method:editing?'PATCH':'POST',body:JSON.stringify(values)});msg.success(editing?'课程已更新':'课程已新增');setOpen(false);setEditing(undefined);form.resetFields();await load();};
  const remove=(item:LearningModule)=>Modal.confirm({title:`删除“${item.title}”？`,content:'课程及员工对应的学习记录将一起删除。',okText:'确认删除',okButtonProps:{danger:true},cancelText:'取消',onOk:async()=>{await api(`/admin/learning/modules/${item.id}`,{method:'DELETE'});msg.success('课程已删除');await load();}});
  const completed=items.filter((item)=>item.completedAt).length;const percent=Math.round(completed/Math.max(1,items.length)*100);
  if(admin)return <div className="page">{ctx}<Flex justify="space-between" align="center"><div><Typography.Title level={2}>学习中心</Typography.Title><Typography.Paragraph type="secondary">由超管统一配置课程、适用团队与通过标准；阅读不再等于掌握。</Typography.Paragraph></div><Button type="primary" onClick={()=>show()}>新增课程</Button></Flex><Table rowKey="id" dataSource={items} pagination={false} columns={[{title:'顺序',dataIndex:'sort',width:72},{title:'阶段',dataIndex:'stage',render:(value)=><Tag color="purple">{value}</Tag>},{title:'课程',render:(_,item)=><div><b>{item.title}</b><br/><Typography.Text type="secondary">{item.description}</Typography.Text></div>},{title:'通过标准',dataIndex:'passStandard'},{title:'状态',render:(_,item)=><Tag color={item.enabled?'green':'default'}>{item.enabled?'启用':'停用'}</Tag>},{title:'操作',render:(_,item)=><Space><Button onClick={()=>show(item)}>编辑</Button><Button danger onClick={()=>remove(item)}>删除</Button></Space>}]}/><Modal width={700} title={editing?'编辑课程':'新增课程'} open={open} onCancel={()=>setOpen(false)} onOk={()=>void save()} okText="保存"><Form form={form} layout="vertical"><Row gutter={16}><Col span={12}><Form.Item label="学习阶段" name="stage" rules={[{required:true}]}><Input/></Form.Item></Col><Col span={12}><Form.Item label="课程名称" name="title" rules={[{required:true}]}><Input/></Form.Item></Col></Row><Form.Item label="课程简介" name="description"><Input/></Form.Item><Form.Item label="操作教程" name="content" rules={[{required:true}]}><Input.TextArea rows={5}/></Form.Item><Form.Item label="实操通过标准" name="passStandard" rules={[{required:true,message:'请定义组长可验收的通过标准'}]}><Input.TextArea rows={2}/></Form.Item><Form.Item name="assessmentType" initialValue="REVIEW" hidden><Input/></Form.Item><Row gutter={16}><Col span={12}><Form.Item label="关联工具" name="appId"><Select allowClear options={data.apps.map((app)=>({value:app.id,label:app.name}))}/></Form.Item></Col><Col span={12}><Form.Item label="适用团队" name="teamIds"><BulkSelect options={data.teams.map((team)=>({value:team.id,label:team.name}))}/></Form.Item></Col></Row><Row gutter={16}><Col span={12}><Form.Item label="顺序" name="sort"><InputNumber min={1}/></Form.Item></Col><Col span={12}><Form.Item label="启用" name="enabled" valuePropName="checked"><Switch/></Form.Item></Col></Row></Form></Modal></div>;
  if(manager)return <div className="page">{ctx}<Typography.Title level={2}>学习验收</Typography.Title><Typography.Paragraph type="secondary">只有通过组长验收的实操结果，才计入员工学习完成率。</Typography.Paragraph><Table rowKey="id" dataSource={submissions} columns={[{title:'成员',render:(_,item)=>data.members.find((member)=>member.id===item.userId)?.name??item.userId},{title:'课程',render:(_,item)=>items.find((module)=>module.id===item.moduleId)?.title??item.moduleId},{title:'提交内容',dataIndex:'answer',ellipsis:true},{title:'状态',render:(_,item)=><Tag color={item.status==='APPROVED'?'green':item.status==='REJECTED'?'red':'orange'}>{item.status==='APPROVED'?'已通过':item.status==='REJECTED'?'已退回':'待验收'}</Tag>},{title:'操作',render:(_,item)=>item.status==='SUBMITTED'?<Space><Button type="primary" onClick={()=>void review(item,true)}>通过</Button><Button danger onClick={()=>void review(item,false)}>退回</Button></Space>:item.feedback??'—'}]}/></div>;
  return <div className="page learning-page">{ctx}<div className="learning-hero"><div><Tag color="purple">新人学习地图</Tag><Typography.Title>学完必须会做，通过才算掌握</Typography.Title><Typography.Paragraph>阅读标准、完成实操、提交组长验收，把知识变成真实能力。</Typography.Paragraph></div><Progress type="circle" percent={percent} size={112}/></div><div className="section-title"><Typography.Title level={3}>我的学习路径</Typography.Title><Typography.Text type="secondary">通过 {completed}/{items.length} 节</Typography.Text></div><Row gutter={[18,18]} className="desktop-scroll-list" tabIndex={0} aria-label="可滚动列表">{items.map((item,index)=><Col xs={24} md={12} xl={8} key={item.id}><Card hoverable className={`learning-card ${item.completedAt?'completed':''}`} onClick={()=>setSelected(item)}><Flex justify="space-between"><span className="learning-number">{String(index+1).padStart(2,'0')}</span>{item.completedAt?<Tag color="green">已通过</Tag>:item.submission?.status==='SUBMITTED'?<Tag color="orange">待验收</Tag>:item.submission?.status==='REJECTED'?<Tag color="red">需重做</Tag>:<Tag>{item.stage}</Tag>}</Flex><Typography.Title level={4}>{item.title}</Typography.Title><Typography.Paragraph>{item.description}</Typography.Paragraph></Card></Col>)}</Row><Drawer width={560} title={selected?.title} open={!!selected} onClose={()=>setSelected(undefined)}><Typography.Paragraph className="lesson-content">{selected?.content}</Typography.Paragraph><Card size="small" title="通过标准">{selected?.passStandard}</Card>{selected?.submission?.feedback&&<Typography.Paragraph type="danger">组长反馈：{selected.submission.feedback}</Typography.Paragraph>}<Flex vertical gap={12} style={{marginTop:18}}>{selected?.appId&&<Button onClick={()=>selected&&launch(selected)}>打开工具练习</Button>}{selected&&!selected.completedAt&&selected.submission?.status!=='SUBMITTED'&&<Form form={answerForm} layout="vertical"><Form.Item label="提交实操结果或案例说明" name="answer" rules={[{required:true,min:10,message:'请至少填写10个字'}]}><Input.TextArea rows={6}/></Form.Item><Button type="primary" block onClick={()=>void submit(selected)}>提交组长验收</Button></Form>}{selected?.submission?.status==='SUBMITTED'&&<Button disabled>等待组长验收</Button>}{selected?.completedAt&&<Button disabled icon={<CheckCircleOutlined/>}>已通过验收</Button>}</Flex></Drawer></div>;
}

/**
 * 学习中心入口。原学习地图保持不变，学习库作为并列页签，
 * 内容全部懒加载自 features/learning-library/，不再往这个文件里堆业务正文。
 */
function LearningPage({data}:{data:ReturnType<typeof useWorkspace>}) {
  const [search,setSearch]=useSearchParams();
  const tab=search.get('tab')==='library'?'library':'map';
  return <Tabs activeKey={tab} onChange={key=>setSearch({tab:key},{replace:true})} items={[
    {key:'map',label:'学习地图',children:<LearningMapPage data={data}/>},
    {key:'library',label:'学习库',children:<Suspense fallback={<FeedbackState kind="loading" title="正在打开学习库" detail="首次打开会加载资料列表"/>}><LearningLibraryPage data={data}/></Suspense>},
  ]}/>;
}

function BattleStepsAdminPage({data}:{data:ReturnType<typeof useWorkspace>}) {
  const [items,setItems]=useState<BattleStep[]>([]);const [open,setOpen]=useState(false);const [editing,setEditing]=useState<BattleStep>();const [form]=Form.useForm();const [msg,ctx]=message.useMessage();
  const load=async()=>setItems(await api<BattleStep[]>('/admin/battle-steps'));
  useEffect(()=>{void load();},[]);
  const show=(item?:BattleStep)=>{setEditing(item);form.setFieldsValue(item??{completionType:'METRIC',threshold:1,actionType:'APP',teamIds:[],sort:items.length+1,enabled:true});setOpen(true);};
  const save=async()=>{const values=await form.validateFields();await api(editing?`/admin/battle-steps/${editing.id}`:'/admin/battle-steps',{method:editing?'PATCH':'POST',body:JSON.stringify(values)});msg.success(editing?'标准动作已更新':'标准动作已新增');setOpen(false);setEditing(undefined);form.resetFields();await load();await data.reload();};
  const remove=(item:BattleStep)=>Modal.confirm({title:`删除“${item.title}”？`,content:'删除后业务专员首页将不再显示这个动作。',okText:'确认删除',okButtonProps:{danger:true},cancelText:'取消',onOk:async()=>{await api(`/admin/battle-steps/${item.id}`,{method:'DELETE'});msg.success('标准动作已删除');await load();await data.reload();}});
  const completionLabel=(item:BattleStep)=>item.completionType==='DAILY_GOAL'?'已设置今日目标':item.completionType==='TASKS_CLOSED'?'今日任务全部完成':`${data.metrics.find((metric)=>metric.code===item.metricCode)?.name??item.metricCode} ≥ ${item.threshold}`;
  return <div className="page">{ctx}<Flex justify="space-between" align="center"><div><Typography.Title level={2}>作战流程</Typography.Title><Typography.Paragraph type="secondary">把优秀员工的每日动作配置成新人可以照做、系统可以验收的标准流程。</Typography.Paragraph></div><Button type="primary" onClick={()=>show()}>新增动作</Button></Flex><Table rowKey="id" dataSource={items} pagination={false} columns={[
    {title:'顺序',dataIndex:'sort',width:72},{title:'标准动作',render:(_,item)=><div><b>{item.title}</b><br/><Typography.Text type="secondary">{item.description}</Typography.Text></div>},{title:'自动完成条件',render:(_,item)=><Tag color="blue">{completionLabel(item)}</Tag>},{title:'执行入口',render:(_,item)=>item.actionType==='TASKS'?'任务中心':item.actionType==='APP'?(data.apps.find((app)=>app.id===item.appId)?.name??'未关联应用'):'无'},{title:'适用团队',render:(_,item)=>item.teamIds.length?item.teamIds.map((id)=><Tag key={id}>{data.teams.find((team)=>team.id===id)?.name??id}</Tag>):<Tag>全部团队</Tag>},{title:'状态',render:(_,item)=><Tag color={item.enabled?'green':'default'}>{item.enabled?'启用':'停用'}</Tag>},{title:'操作',render:(_,item)=><Space><Button onClick={()=>show(item)}>编辑</Button><Button danger icon={<DeleteOutlined/>} onClick={()=>remove(item)}>删除</Button></Space>},
  ]}/><Modal width={680} title={editing?'编辑标准动作':'新增标准动作'} open={open} onCancel={()=>setOpen(false)} onOk={()=>void save()} okText="保存"><Form form={form} layout="vertical"><Form.Item label="动作名称" name="title" rules={[{required:true,message:'请输入动作名称'}]}><Input placeholder="例如：完成首次派单"/></Form.Item><Form.Item label="执行说明" name="description"><Input.TextArea rows={2} placeholder="告诉新人具体应该做什么"/></Form.Item><Row gutter={16}><Col span={12}><Form.Item label="自动完成条件" name="completionType" rules={[{required:true}]}><Select options={[{value:'DAILY_GOAL',label:'已设置今日目标'},{value:'METRIC',label:'CRM指标达到值'},{value:'TASKS_CLOSED',label:'今日任务全部完成'}]}/></Form.Item></Col><Col span={12}><Form.Item noStyle shouldUpdate>{({getFieldValue})=>getFieldValue('completionType')==='METRIC'?<Form.Item label="CRM指标" name="metricCode" rules={[{required:true}]}><Select options={[{value:'total_customers',label:'总客资'},{value:'valid_leads',label:'有效客资'},{value:'dispatch_customers',label:'派单客户'},{value:'deal_customers',label:'成交客户'},{value:'gmv',label:'成交金额'}]}/></Form.Item>:null}</Form.Item></Col></Row><Form.Item noStyle shouldUpdate>{({getFieldValue})=>getFieldValue('completionType')==='METRIC'?<Form.Item label="完成阈值" name="threshold" rules={[{required:true}]}><InputNumber min={1} precision={0} style={{width:'100%'}}/></Form.Item>:null}</Form.Item><Row gutter={16}><Col span={12}><Form.Item label="点击后进入" name="actionType" rules={[{required:true}]}><Select options={[{value:'APP',label:'指定应用'},{value:'TASKS',label:'任务中心'},{value:'NONE',label:'不设置入口'}]}/></Form.Item></Col><Col span={12}><Form.Item noStyle shouldUpdate>{({getFieldValue})=>getFieldValue('actionType')==='APP'?<Form.Item label="关联应用" name="appId" rules={[{required:true}]}><Select options={data.apps.map((app)=>({value:app.id,label:app.name}))}/></Form.Item>:null}</Form.Item></Col></Row><Form.Item label="适用团队" name="teamIds"><BulkSelect allowClear placeholder="不选择代表全部团队" options={data.teams.map((team)=>({value:team.id,label:team.name}))}/></Form.Item><Row gutter={16}><Col span={12}><Form.Item label="显示顺序" name="sort"><InputNumber min={1} precision={0} style={{width:'100%'}}/></Form.Item></Col><Col span={12}><Form.Item label="立即启用" name="enabled" valuePropName="checked"><Switch/></Form.Item></Col></Row></Form></Modal></div>;
}

function OperationsPage() {
  const [status,setStatus]=useState<OperationsStatus>();
  const [loading,setLoading]=useState(true);
  const load=async()=>{setLoading(true);try{setStatus(await api<OperationsStatus>('/admin/operations'));}finally{setLoading(false);}};
  useEffect(()=>{void load();const timer=window.setInterval(()=>void load(),60_000);return()=>window.clearInterval(timer);},[]);
  const serviceLabel:Record<string,string>={api:'工作台 API',database:'PostgreSQL 数据库',crm:'CRM 数据网关'};
  const actionLabel:Record<string,string>={PASSWORD_CHANGE:'修改个人密码',APP_CREATE:'新增应用',APP_UPDATE:'修改应用',TEAM_CREATE:'新增团队',TEAM_UPDATE:'修改团队',TEAM_DELETE:'删除团队',MEMBER_CREATE:'新增成员',MEMBER_UPDATE:'修改成员',MEMBER_DELETE:'删除成员',MEMBER_PASSWORD_RESET:'重置成员密码',METRIC_CREATE:'新增指标',METRIC_UPDATE:'修改指标',GOAL_BATCH_SAVE:'批量设置月目标',GOAL_UPDATE:'修改月目标',GOAL_DELETE:'删除月目标',DAILY_GOAL_BATCH_SAVE:'批量设置今日目标',DAILY_GOAL_DELETE:'删除今日目标',TASK_CREATE:'派发任务',TASK_SUBMIT:'提交任务',TASK_APPROVE:'验收任务'};
  const entries=status?Object.entries(status.services):[];
  return <div className="page operations-page"><Flex justify="space-between" align="center"><div><Typography.Title level={2}>运行保障</Typography.Title><Typography.Paragraph type="secondary">查看服务健康、自动备份和关键操作记录。</Typography.Paragraph></div><Button loading={loading} onClick={()=>void load()}>立即检查</Button></Flex><Spin spinning={loading&&!status}>
    <Row gutter={[16,16]}>{entries.map(([key,value])=><Col xs={24} md={8} key={key}><Card className="panel service-card"><Flex justify="space-between" align="start"><div><Typography.Text type="secondary">{serviceLabel[key]}</Typography.Text><Typography.Title level={3}>{value.status==='HEALTHY'?'运行正常':value.status==='MOCK'?'模拟模式':'需要处理'}</Typography.Title></div><span className={`service-dot ${value.status==='HEALTHY'?'healthy':'warning'}`}/></Flex>{'latencyMs' in value&&<Typography.Text type="secondary">响应 {value.latencyMs}ms</Typography.Text>}</Card></Col>)}</Row>
    <Row gutter={[16,16]} className="operations-row"><Col xs={24} lg={12}><Card className="panel" title="自动备份"><Flex vertical gap={8}><Tag color={status?.backup?.status==='SUCCESS'?'green':'red'}>{status?.backup?.status==='SUCCESS'?'最近备份成功':'暂无成功备份'}</Tag><Typography.Text>执行时间：{status?.backup?.checkedAt?dayjs(status.backup.checkedAt).format('YYYY-MM-DD HH:mm:ss'):'--'}</Typography.Text><Typography.Text>备份大小：{status?.backup?.sizeBytes?`${(status.backup.sizeBytes/1024/1024).toFixed(2)} MB`:'--'}</Typography.Text><Typography.Text type="secondary">每日 03:30 自动执行，保留 {status?.backup?.retentionDays??14} 天</Typography.Text></Flex></Card></Col><Col xs={24} lg={12}><Card className="panel" title="五分钟巡检"><Flex vertical gap={8}><Tag color={status?.monitor?.status==='HEALTHY'?'green':'red'}>{status?.monitor?.status==='HEALTHY'?'所有服务正常':'发现服务异常'}</Tag><Typography.Text>巡检时间：{status?.monitor?.checkedAt?dayjs(status.monitor.checkedAt).format('YYYY-MM-DD HH:mm:ss'):'--'}</Typography.Text><Typography.Text type="secondary">异常会写入服务器系统日志，运行保障页同步显示。</Typography.Text></Flex></Card></Col></Row>
    <div className="section-title"><Typography.Title level={3}>操作审计日志</Typography.Title><Typography.Text type="secondary">最近 100 条关键变更</Typography.Text></div><Table rowKey="id" dataSource={status?.auditLogs??[]} pagination={{pageSize:15,hideOnSinglePage:true}} columns={[{title:'时间',dataIndex:'createdAt',width:180,render:(value:string)=>dayjs(value).format('YYYY-MM-DD HH:mm:ss')},{title:'操作人',dataIndex:'actorName',width:120},{title:'操作',dataIndex:'action',render:(value:string)=><Tag color="blue">{actionLabel[value]??value}</Tag>},{title:'对象',dataIndex:'resourceId',render:(value:string|null,row)=><Typography.Text type="secondary">{row.resource}{value?` · ${value}`:''}</Typography.Text>}]} />
  </Spin></div>;
}
type DataCenterResult={brand:BrandKey;startDate:string;endDate:string;teamId:string|null;userId:string|null;summary:Summary;rows:Array<{id:string;name:string;kind:'TEAM'|'MEMBER';memberCount:number;syncStatus:Summary['syncStatus'];warning?:string;syncedAt:string;total_customers?:number;valid_leads?:number;dispatch_customers?:number;new_customer_dispatch_customers?:number;first_dispatch_customers?:number;dispatch_organizations?:number;deal_customers?:number;deal_organizations?:number;gmv?:number;valid_rate?:number;dispatch_rate?:number}>};
type WeeklyReport={brand:BrandKey;startDate:string;endDate:string;month:string;teamId:string|null;syncStatus:Summary['syncStatus'];syncedAt:string;cacheValidUntil?:string;cacheTtlSeconds?:number;warning?:string;funnelWarning?:string;goals:{gmv:number;firstDispatchCustomers:number};monthData:{gmv:number|null;firstDispatchCustomers:number|null;syncStatus:Summary['syncStatus'];warning?:string};week:{memberCount:number;joined:number;left:number;netGrowth:number;privateMessages:number;contentCount:number;workloadPerMember:number;totalCustomers:number;validLeads:number;validRate:number;customersPerMember:number;validPerMember:number;dispatchCustomers:number;dispatchPerMember:number;firstDispatchCustomers:number|null;dispatchRate:number|null;wechatPassRate?:number|null;arrivalCustomers?:number|null;arrivalRate?:number|null;arrivalDealRate?:number|null;gmv:number|null;dealCustomers:number}};
type WeeklyCore=Omit<WeeklyReport,'monthData'>&{coreOutcomes?:{dispatchDealRate:number|null;averageOrderValue:number|null};summary?:Summary;monthData?:WeeklyReport['monthData'];periodGoals?:{gmv:number|null;firstDispatchCustomers:number|null}};
type WeeklyMonth=Pick<WeeklyReport,'goals'|'monthData'>;
const defaultWeekRange=()=>{const end=dayjs().subtract(1,'day'),offset=(end.day()+6)%7;return [end.subtract(offset,'day'),end] as [dayjs.Dayjs,dayjs.Dayjs];};
type DataCenterView = 'WEEK'|'SALES'|'COMPARE'|'QUALITY';
function dataCenterView(search:string):DataCenterView|undefined {
  const view=new URLSearchParams(search).get('view');
  if(view==='report')return 'WEEK';
  if(view==='compare')return 'COMPARE';
  if(view==='sales')return 'SALES';
  if(view==='quality')return 'QUALITY';
}

export function DataCenterPage({data,requestedView}:{data:ReturnType<typeof useWorkspace>;requestedView?:DataCenterView}){
  const managerBrand=data.teams.find((team)=>team.id===data.user?.teamId)?.brand;const fixedBrand=data.user?.departmentBrand??roleBrand(data.user?.role);
  const departmentView=!!data.user?.departmentAdmin&&!data.user.departmentTeamId;
  const isOperator=data.user?.role==='OPERATOR'&&!departmentView;
  const storageKey=`workbench:data-center:${data.user?.id??'unknown'}:${data.user?.role??'unknown'}${departmentView?':department':''}`;
  const [savedScope]=useState(()=>{try{return JSON.parse(sessionStorage.getItem(storageKey)??'{}') as {brand?:BrandKey;teamId?:string;userId?:string;start?:string;end?:string;view?:string};}catch{return {};}});
  const defaultBrand:BrandKey=!departmentView&&(data.user?.role==='MANAGER'||isOperator)?(managerBrand??'ZHENYAN'):(fixedBrand??'ALL');
  const initialBrand:BrandKey=data.user?.role==='SUPER_ADMIN'&&['ALL','ZHENYAN','YEMEI'].includes(savedScope.brand??'')?savedScope.brand!:defaultBrand;
  const initialTeamId=!departmentView&&(data.user?.role==='MANAGER'||isOperator)?data.user?.teamId??undefined:data.teams.some(team=>team.id===savedScope.teamId&&(initialBrand==='ALL'||team.brand===initialBrand))?savedScope.teamId:undefined;
  const initialUserId=isOperator?data.user?.id:data.members.some(member=>member.id===savedScope.userId&&member.active&&(!initialTeamId||member.teamId===initialTeamId)&&(initialBrand==='ALL'||data.teams.some(team=>team.id===member.teamId&&team.brand===initialBrand)))?savedScope.userId:undefined;
  const savedStart=dayjs(savedScope.start),savedEnd=dayjs(savedScope.end);const initialRange:[dayjs.Dayjs,dayjs.Dayjs]=savedScope.start&&savedScope.end&&savedStart.isValid()&&savedEnd.isValid()&&!savedStart.isAfter(savedEnd)?[savedStart,savedEnd]:defaultWeekRange();
  const [brand,setBrand]=useState<BrandKey>(initialBrand);const [teamId,setTeamId]=useState<string|undefined>(initialTeamId);const [userId,setUserId]=useState<string|undefined>(initialUserId);const [range,setRange]=useState<[dayjs.Dayjs,dayjs.Dayjs]>(initialRange);const [result,setResult]=useState<DataCenterResult>();const [weekly,setWeekly]=useState<WeeklyCore>();const [loading,setLoading]=useState(false);const [weeklyLoading,setWeeklyLoading]=useState(false);const [error,setError]=useState('');const [weeklyError,setWeeklyError]=useState('');
  const [centerView,setCenterView]=useState<DataCenterView>(requestedView??(savedScope.view==='SALES'?'SALES':savedScope.view==='COMPARE'?'COMPARE':savedScope.view==='QUALITY'?'QUALITY':'WEEK'));
  const [salesVisited,setSalesVisited]=useState(centerView==='SALES');
  const [salesRefresh,setSalesRefresh]=useState(0);
  useEffect(()=>{try{sessionStorage.setItem(storageKey,JSON.stringify({brand,teamId,userId,start:range[0].format('YYYY-MM-DD'),end:range[1].format('YYYY-MM-DD'),view:centerView}));}catch{/* 浏览器禁止存储时仍可正常使用筛选 */}},[storageKey,brand,teamId,userId,range,centerView]);
  const [monthly,setMonthly]=useState<WeeklyMonth>();const [monthLoading,setMonthLoading]=useState(false);const [monthError,setMonthError]=useState('');const sectionReads=useRef(new SectionReads());
  const scopedTeams=data.teams.filter((team)=>brand==='ALL'||team.brand===brand);const members=data.members.filter((member)=>member.active&&member.role!=='SUPER_ADMIN'&&(!teamId||member.teamId===teamId)&&(!brand||brand==='ALL'||scopedTeams.some((team)=>team.id===member.teamId)));
  const activeView=useRef(centerView);
  activeView.current=centerView;
  const sameMonthRange=range[0].format('YYYY-MM-DD')===range[1].startOf('month').format('YYYY-MM-DD');
  const weeklyDispatchQuery=new URLSearchParams({brand,startDate:range[0].format('YYYY-MM-DD'),endDate:range[1].format('YYYY-MM-DD'),...(teamId?{teamId}:{}),...(userId?{userId}:{})}).toString();
  const weeklyDispatchActive=centerView==='WEEK'&&(!!weekly||!!weeklyError);
  const qualityScope=JSON.stringify([data.user?.id,data.user?.role,data.user?.departmentAdmin,data.user?.teamId,data.user?.departmentTeamId]);
  const qualitySummary=useCustomerQualitySummary(weeklyDispatchQuery,centerView==='QUALITY'||weeklyDispatchActive,qualityScope);
  const readSection=(section:DataSection,bundle=false)=>{
    const query=new URLSearchParams({brand,startDate:range[0].format('YYYY-MM-DD'),endDate:range[1].format('YYYY-MM-DD')});if(teamId)query.set('teamId',teamId);if(userId)query.set('userId',userId);
    const centerQuery=new URLSearchParams(query);
    const failure=(set:(value:string)=>void,label:string)=>(cause:unknown)=>set(cause instanceof Error&&cause.message==='OUTSIDE_SCOPE'?'所选团队不属于当前品牌，请重新选择。':`${label}暂时无法读取，可单独重试；其他模块不受影响。`);
    if(section==='summary'){centerQuery.set('summaryOnly','true');return sectionReads.current.run(section,signal=>api<DataCenterResult>(`/metrics/data-center?${centerQuery}`,{signal}),{start:()=>{setLoading(true);setError('');},apply:setResult,failed:failure(setError,'CRM 汇总'),settled:()=>setLoading(false)});}
    if(section==='week'){
      query.set('section','week');
      let received:WeeklyCore|undefined;
      if(bundle)query.set('includeSummary','true');
      return sectionReads.current.run(section,signal=>api<WeeklyCore>(`/metrics/weekly-report?${query}`,{signal}),{
        start:()=>{
          setWeeklyLoading(true);setWeeklyError('');
          if(bundle){setLoading(true);setError('');if(sameMonthRange){setMonthLoading(true);setMonthError('');}}
        },
        apply:value=>{
          setWeekly(value);
          if(!bundle)return;
          received=value;
          if(value.summary)setResult({brand:value.brand,startDate:value.startDate,endDate:value.endDate,teamId:value.teamId,userId:userId??null,summary:value.summary,rows:[]});
          if(sameMonthRange&&value.monthData)setMonthly({goals:value.goals,monthData:value.monthData});
        },
        failed:cause=>{
          failure(setWeeklyError,'报表')(cause);
          if(bundle){failure(setError,'CRM 汇总')(cause);if(sameMonthRange)failure(setMonthError,'月度累计')(cause);}
        },
        settled:()=>{
          setWeeklyLoading(false);
          if(!bundle)return;
          if(received&&!received.summary)void readSection('summary');
          else setLoading(false);
          if(sameMonthRange){
            if(received&&!received.monthData)void readSection('month');
            else setMonthLoading(false);
          }
        },
      });
    }
    if(section==='month'){query.set('section','month');return sectionReads.current.run(section,signal=>api<WeeklyMonth>(`/metrics/weekly-report?${query}`,{signal}),{start:()=>{setMonthLoading(true);setMonthError('');},apply:setMonthly,failed:failure(setMonthError,'月度累计'),settled:()=>setMonthLoading(false)});}

  };
  const clearSections=(parts:DataSection[]=['summary','week','month'])=>{
    sectionReads.current.reset(parts);
    if(parts.includes('summary')){setResult(undefined);setLoading(true);setError('');}
    if(parts.includes('week')){setWeekly(undefined);setWeeklyLoading(true);setWeeklyError('');}
    if(parts.includes('month')){setMonthly(undefined);setMonthLoading(true);setMonthError('');}
  };
  const readVisible=(view:typeof centerView)=>{
    if(view==='COMPARE'||view==='QUALITY')return;
    if(view==='SALES'){
      void readSection('summary');
      return;
    }
    void readSection('week',true);
    if(!sameMonthRange)void readSection('month');
  };
  const load=()=>{
    if(centerView==='SALES')setSalesRefresh(value=>value+1);
    readVisible(centerView);
  };
  const baseScope=JSON.stringify([data.user?.id,data.user?.role,data.user?.departmentTeamId,brand,teamId,range[0].valueOf(),range[1].valueOf()]);
  useEffect(()=>{
    clearSections();
    setLoading(activeView.current==='WEEK'||activeView.current==='SALES');
    setWeeklyLoading(activeView.current==='WEEK');
    setMonthLoading(activeView.current==='WEEK');
    if(activeView.current==='COMPARE'||activeView.current==='QUALITY')return;
    const timer=window.setTimeout(()=>readVisible(activeView.current),220);
    return()=>window.clearTimeout(timer);
  },[baseScope,userId]);
  useEffect(()=>()=>sectionReads.current.reset(),[]);
  const salesSummary=result?.summary;
  const salesFields=salesSummary?.values;
  const salesQuick=salesSummary?.syncStatus==='SUCCESS'&&salesSummary.source==='CRM_GATEWAY'&&!salesSummary.warning
    &&salesFields&&[salesFields.gmv,salesFields.deal_orders,salesFields.deal_customers].every(value=>typeof value==='number'&&Number.isFinite(value)&&value>=0)
    &&result?.brand===brand&&result.startDate===range[0].format('YYYY-MM-DD')&&result.endDate===range[1].format('YYYY-MM-DD')
    &&(result.teamId??undefined)===teamId&&(result.userId??undefined)===userId
    ?{startDate:result.startDate,endDate:result.endDate,syncStatus:'SUCCESS' as const,
      syncedAt:salesSummary.syncedAt??'',updatedAt:salesSummary.syncedAt??'',
      summary:{gmv:salesFields.gmv,deal_orders:salesFields.deal_orders,deal_customers:salesFields.deal_customers,
        average_order_value:salesFields.deal_orders?Math.round(salesFields.gmv/salesFields.deal_orders*100)/100:null}}
    :undefined;
  const exportCsv=()=>{if(!result)return;const values=result.summary.values;const labels=['总客户','有效客户','本期首次派单','派单率','成交客户','成交金额'];const keys=['total_customers','valid_leads','first_dispatch_customers','dispatch_rate','deal_customers','gmv'];const lines=[labels,keys.map(key=>values[key]??'—')].map(row=>row.join(','));const blob=new Blob([`\uFEFF${lines.join('\n')}`],{type:'text/csv;charset=utf-8'});const url=URL.createObjectURL(blob);const link=document.createElement('a');link.href=url;link.download=`经营汇总-${range[0].format('YYYYMMDD')}-${range[1].format('YYYYMMDD')}.csv`;link.click();URL.revokeObjectURL(url);};
  const values=result?.summary.values??{},crmReliable=result?.summary.syncStatus==='SUCCESS'&&!result.summary.warning,week=weekly?.week,weeklyReliable=weekly?.syncStatus==='SUCCESS'&&!weekly.warning,monthReliable=monthly?.monthData?.syncStatus==='SUCCESS'&&!monthly.monthData.warning;
  const progress=(actual:number,target:number)=>target?Math.round(actual/target*10_000)/100:null;
  const brandLabel=data.user?.role==='SUPER_ADMIN'?(brand==='YEMEI'?'野美':brand==='ZHENYAN'?'帧颜':'全部品牌'):departmentView?'所辖部门':'当前范围';
  const goals=monthly?.goals??weekly?.goals;
  const monthlyGoalLabel=userId?'个人月目标':departmentView&&!teamId?'部门月目标':teamId?'小组月目标':'月目标';
  const goalCards=[
    {label:'当月成交目标',target:goals?.gmv,monthValue:monthly?.monthData?.gmv,periodTarget:weekly?.periodGoals?.gmv,periodValue:week?.gmv,unit:'元'},
    {label:'当月派单客资目标',target:goals?.firstDispatchCustomers,monthValue:monthly?.monthData?.firstDispatchCustomers,periodTarget:weekly?.periodGoals?.firstDispatchCustomers,periodValue:week?.firstDispatchCustomers,unit:'人'},
  ];
  const projectReliable=!!weekly?.coreOutcomes&&weeklyReliable;
  const frontMetrics:[string,number|null|undefined,string][]=[['本期客户数',week?.totalCustomers,'人'],['获客率',week?(week.privateMessages?Math.round((week.totalCustomers/week.privateMessages)*10_000)/100:0):null,'%'],['有效客资',week?.validLeads,'人'],['有效率',week?.validRate,'%'],['本期首次派单',week?.firstDispatchCustomers,'人'],['派单率',week?.dispatchRate,'%'],['微信通过率',week?.wechatPassRate,'%']];
  const dispatchCustomerValue=weeklyReliable&&week?periodDispatchCustomerValue(week.gmv,week.dispatchCustomers):null;
  type WeeklyMetric=[string,number|null|undefined,string,ReactNode?];
  const backMetrics:WeeklyMetric[]=[['到院人数',week?.arrivalCustomers,'人'],['到院率',week?.arrivalRate,'%'],['到院成交率',week?.arrivalDealRate,'%'],['成交金额',week?.gmv,'元'],
    [weeklyFiledDealLabel,null,'元',<WeeklyFiledDealAmount query={weeklyDispatchQuery} active={weeklyDispatchActive}/>],
    ['成交人数',week?.dealCustomers,'人'],['客单价',projectReliable?weekly?.coreOutcomes?.averageOrderValue:null,'元'],['当月派单客户价值',dispatchCustomerValue,'元/人']];
  const renderMetrics=(metrics:WeeklyMetric[],className='',extra?:ReactNode)=> <Row gutter={[12,12]} className={`weekly-metric-row ${className}`}>{metrics.map(([name,value,unit,content])=><Col xs={12} md={6} xl={4} key={name}>{content??<div className={`weekly-metric ${name==='本期首次派单'||name==='派单率'||name==='当月派单客户价值'?'dispatch-emphasis':''}`}><span>{name}</span><b className={(name==='本期首次派单'||name==='派单率'||name==='当月派单客户价值')&&weeklyReliable&&value!=null?'dispatch-value':undefined}>{weeklyReliable&&value!=null?Number(value).toLocaleString():'—'}<small>{weeklyReliable&&value!=null?unit:''}</small></b></div>}</Col>)}{extra}</Row>;

  const goalNumber=(value:number|null|undefined,unit:string)=>value==null?'—':`${value.toLocaleString('zh-CN',{maximumFractionDigits:2})}${unit}`;
  const summaryMetrics:[string,string,string][]=[['总客户','total_customers','人'],['有效客户','valid_leads','人'],['本期首次派单','first_dispatch_customers','人'],['派单率','dispatch_rate','%'],['成交客户','deal_customers','人'],['成交金额','gmv','元']];
  return <div className="page data-center-page">
    <Flex justify="space-between" align="center" wrap="wrap" gap={12}><div><Typography.Title level={2}>数据中心</Typography.Title><Typography.Paragraph type="secondary">当前查看：{brandLabel}。本期首次派单按客户去重，包含老客；派单率＝本期首次派单客户÷本期建档客户。报表按所选日期范围统计。</Typography.Paragraph></div>{(centerView==='WEEK'||centerView==='SALES')&&<Button onClick={exportCsv} disabled={!result||!crmReliable}>导出数据</Button>}</Flex>
    <Card className="panel data-filter-card"><div className="data-current-scope">当前查看：{centerView==='COMPARE'?'当前对比范围（在下方继续筛选）':userId?(data.members.find(member=>member.id===userId)?.name??'所选成员'):(teamId?(data.teams.find(team=>team.id===teamId)?.name??'所选团队'):brandLabel)} · {range[0].format('YYYY年M月D日')}—{range[1].format('YYYY年M月D日')}</div><Flex gap={12} wrap="wrap"><Segmented value={brand} disabled={data.user?.role!=='SUPER_ADMIN'} onChange={(value)=>{setBrand(value as BrandKey);setTeamId(undefined);setUserId(undefined);}} options={data.user?.role==='SUPER_ADMIN'?[{label:'全部',value:'ALL'},{label:'帧颜',value:'ZHENYAN'},{label:'野美',value:'YEMEI'}]:[{label:'当前范围',value:brand}]}/><RangePicker allowClear={false} value={range} format="YYYY年M月D日" onChange={(values)=>values?.[0]&&values[1]&&setRange([values[0],values[1]])}/>{centerView!=='COMPARE'&&(isAdminRole(data.user?.role)||departmentView)&&<Select allowClear aria-label="筛选团队" placeholder="当前范围全部团队"
      value={teamId??''} style={{minWidth:180}}
      options={[{value:'',label:'当前范围全部团队'},...scopedTeams.map((team)=>({value:team.id,label:team.name}))]}
      onChange={(value)=>{setTeamId(value||undefined);setUserId(undefined);}}/>}
    {centerView!=='COMPARE'&&!isOperator&&<Select allowClear aria-label="筛选成员" placeholder="全部成员" showSearch optionFilterProp="label"
      value={userId??''} style={{minWidth:180}}
      options={[{value:'',label:teamId?'整个团队':'当前范围全部成员'},...members.map((member)=>({value:member.id,label:`${member.name} · ${member.username}`}))]}
      onChange={(value)=>setUserId(value||undefined)}/>}{(centerView==='WEEK'||centerView==='SALES')&&<RefreshDataButton type="primary" loading={loading||weeklyLoading||monthLoading} onClick={load}>刷新</RefreshDataButton>}</Flex></Card>
    <Segmented block aria-label="数据中心模块" className="data-center-tabs" value={centerView}
      onChange={value=>{
        if(value==='COMPARE'||value==='QUALITY'){
          sectionReads.current.reset();
          setLoading(false);
          setWeeklyLoading(false);
          setMonthLoading(false);
        }else if(value==='SALES'){
          setSalesVisited(true);
          sectionReads.current.reset(['week','month']);
          setWeeklyLoading(false);
          setMonthLoading(false);
          if(!result)void readSection('summary');
          else setLoading(false);
        }else{
          if(!result||!weekly||(sameMonthRange&&!monthly))void readSection('week',true);
          if(!sameMonthRange&&!monthly)void readSection('month');
        }
        setCenterView(value as typeof centerView);
      }}
      options={[
        {label:'周报/月报',value:'WEEK',icon:<CalendarOutlined/>},
        {label:'成员对比',value:'COMPARE',icon:<TeamOutlined/>},
        {label:'成交分析',value:'SALES',icon:<BarChartOutlined/>},
        {label:'客户质量星级',value:'QUALITY',icon:<StarOutlined/>},
      ]}/>
    {centerView==='QUALITY'&&<CustomerQualityRatings key={JSON.stringify([baseScope,userId])} query={weeklyDispatchQuery} summary={qualitySummary}/>}
    <div hidden={centerView==='COMPARE'||centerView==='QUALITY'}>
    {error&&<Card className="panel"><FeedbackState kind="error" title="数据暂时无法读取" detail={error} onRetry={()=>void readSection('summary')}/></Card>}
    {centerView==='WEEK'&&weeklyError&&<Card className="panel"><Typography.Text type="warning">{weeklyError}</Typography.Text></Card>}
    {centerView==='WEEK'&&monthError&&<Card className="panel"><Typography.Text type="warning">{monthError}</Typography.Text></Card>}
    {centerView==='WEEK'&&weeklyLoading&&<Typography.Text type="secondary">正在读取报表。</Typography.Text>}
    {centerView==='WEEK'&&monthLoading&&!sameMonthRange&&<Typography.Text type="secondary">正在读取月度累计。</Typography.Text>}
    <Space wrap><RefreshDataButton size="small" loading={loading} onClick={()=>void readSection('summary')}>刷新汇总</RefreshDataButton></Space>
    <Spin spinning={loading&&!result}><CrmDataStatus data={result?.summary}/>
      {crmReliable&&values.first_dispatch_customers==null&&<Alert type="warning" showIcon message="首次派单与派单率待确认" description={result?.summary.funnelWarning??'开放平台暂未返回所选范围的首次派单人数。'}/>}
      <Row gutter={[14,14]} className="data-summary-row">{summaryMetrics.map(([name,code,unit])=><Col xs={12} md={8} xl={4} key={code}><Card className={code==='first_dispatch_customers'||code==='dispatch_rate'?'dispatch-emphasis':undefined}><Statistic title={name} valueStyle={crmReliable&&(code==='first_dispatch_customers'||code==='dispatch_rate')?{color:'var(--wb-dispatch)',fontWeight:750}:undefined} value={crmReliable&&typeof values[code]==='number'?values[code]:'—'} suffix={crmReliable&&typeof values[code]==='number'?unit:''}/></Card></Col>)}</Row></Spin>
    </div>
    <MemberComparison key={`${data.user?.id}:${data.user?.role}`} canCompareTeams={isAdminRole(data.user?.role)||!!data.user?.departmentLead} brand={brand} startDate={range[0].format('YYYY-MM-DD')} endDate={range[1].format('YYYY-MM-DD')} active={centerView==='COMPARE'}/>
    <div hidden={centerView!=='WEEK'}><Card className="panel weekly-report-card" title={`周报/月报 · ${range[0].format('M月D日')}—${range[1].format('M月D日')}`} extra={<Space><RefreshDataButton size="small" loading={weeklyLoading} onClick={()=>void readSection('week')}>刷新报表</RefreshDataButton><RefreshDataButton size="small" loading={monthLoading} onClick={()=>void readSection('month')}>刷新月度</RefreshDataButton></Space>}>
      <CrmDataStatus data={weekly ? {...weekly,source:'CRM_GATEWAY'} : undefined}/>
      <Typography.Paragraph type="secondary">月进度按月累计计算。本期进度＝所选日期内的实际业绩 ÷ 按所选自然日折算的目标。跨月时分别按各月天数折算后相加。工作量来自日报，其余经营数据来自 CRM。</Typography.Paragraph>
      <Row gutter={[14,14]}>{goalCards.map(item=>{
        const monthActual=monthReliable?item.monthValue:null;
        const periodActual=weeklyReliable?item.periodValue:null;
        const monthProgress=item.target&&monthActual!=null?progress(monthActual,item.target):null;
        const periodProgress=item.periodTarget&&periodActual!=null?progress(periodActual,item.periodTarget):null;
        return <Col xs={24} md={12} key={item.label}>
          <div className="weekly-goal-card">
            <b>{item.label}</b>
            <div className="weekly-goal-breakdown">
              <section>
                <span>{monthlyGoalLabel} <strong>{item.target?goalNumber(item.target,item.unit):goals?'未设置':'—'}</strong></span>
                <span>月数据 <strong>{goalNumber(monthActual,item.unit)}</strong></span>
                <Tag color={monthProgress!=null?'purple':'default'}>月进度 {monthProgress==null?'—':`${monthProgress}%`}</Tag>
              </section>
              <section>
                <span>本期折算目标 <strong>{goalNumber(item.periodTarget,item.unit)}</strong></span>
                <span>本期数据 <strong>{goalNumber(periodActual,item.unit)}</strong></span>
                <Tag color={periodProgress!=null?'blue':'default'}>本期进度 {periodProgress==null?'—':`${periodProgress}%`}</Tag>
              </section>
            </div>
          </div>
        </Col>;
      })}</Row>
      {monthly?.monthData.warning&&<Typography.Text type="warning">月度 CRM 数据暂不可用：{monthly.monthData.warning}</Typography.Text>}
      {monthReliable&&monthly?.monthData.firstDispatchCustomers==null&&<Typography.Text type="warning">月度派单进度待确认</Typography.Text>}
      <Row gutter={[14,14]} className="weekly-workload-row"><Col xs={24} md={8}><Statistic title={userId?'查看人数':'运营组员人数'} value={week?.memberCount??0} suffix="人"/><Typography.Text type="secondary">本期新增 {week?.joined??0} · 离职 {week?.left??0} · 净增长 {week?.netGrowth??0}</Typography.Text></Col><Col xs={24} md={8}><Statistic title="本期工作量" value={week?.privateMessages??0} suffix="次私信"/><Typography.Text type="secondary">内容 {week?.contentCount??0} 条</Typography.Text></Col><Col xs={24} md={8}><Statistic title="人均工作量" value={week?.workloadPerMember??0} suffix="次/条"/><Typography.Text type="secondary">私信次数与内容条数合计 ÷ 运营组员</Typography.Text></Col></Row>
      <div className="weekly-metric-group">
        <h3>前端数据</h3>
        <Typography.Paragraph type="secondary">获客、客户质量和派单表现。微信通过率按所选期间建档客户的当前通过状态统计。</Typography.Paragraph>
        {renderMetrics(frontMetrics)}
        {weeklyDispatchActive&&<CustomerQualityRatings key={JSON.stringify([baseScope,userId])} query={weeklyDispatchQuery} summary={qualitySummary} compact/>}
        <WeeklyDispatchTopFive active={weeklyDispatchActive} query={weeklyDispatchQuery}/>
        <WeeklyDispatchCities active={weeklyDispatchActive} query={weeklyDispatchQuery}/>
      </div>
      <div className="weekly-metric-group">
        <h3>后端数据</h3>
        <Typography.Paragraph type="secondary">到院率 = 本期到院人数 ÷ 本期派单人数；到院成交率 = 本期成交人数 ÷ 本期到院人数。分子、分母可能不是同一批客户，比例可能超过 100%。当月建档成交金额统计所选期间内建档与成交同月的有效成交。<br/>当月派单客户价值按页面所选期间计算：成交总金额 ÷ 实际派单去重客户数。历史价值截至所选月份上月末，团队按成员历史价值取平均。</Typography.Paragraph>
        {renderMetrics(backMetrics,'weekly-back-metric-row',<>
          <Col xs={12} md={6} xl={4}><WeeklyAverageDealCycle query={weeklyDispatchQuery} active={weeklyDispatchActive}/></Col>
          <Col xs={12} md={6} xl={4}><WeeklyHistoricalDispatchValue month={range[1].format('YYYY-MM')} brand={brand} teamId={teamId} userId={userId} active={weeklyDispatchActive}/></Col>
        </>)}
      </div>
      {weeklyReliable&&week&&(week.firstDispatchCustomers==null||week.arrivalCustomers==null||week.wechatPassRate==null)&&
        <Alert type="warning" showIcon
          message={`${[week.firstDispatchCustomers==null?'首次派单':null,week.wechatPassRate==null?'微信通过率':null,week.arrivalCustomers==null?'到院':null].filter(Boolean).join('、')}待确认`}
          description={weekly?.funnelWarning??'开放平台未确认所选范围的这些指标。'}/>}
      {weekly?.warning&&<Typography.Text type="warning">{weekly.warning}</Typography.Text>}

    </Card></div>
    <div hidden={centerView!=='SALES'}>{salesVisited&&<Suspense fallback={<FeedbackState kind="loading" title="正在打开成交看板"/>}><SalesBoard active={centerView==='SALES'} refreshKey={salesRefresh} key={[brand,teamId??'',userId??'',range[0].format('YYYY-MM-DD'),range[1].format('YYYY-MM-DD')].join(':')} teamId={teamId??''} month={range[1].format('YYYY-MM')} personal={!!userId} scopeUserId={userId} scopeBrand={brand} scopeRange={[range[0].format('YYYY-MM-DD'),range[1].format('YYYY-MM-DD')]} sharedSummary={salesQuick} sharedSummaryPending={loading} sharedFilters/></Suspense>}</div>
  </div>;
}
function AdminPlaceholder({ title, kind }: { title: string; kind: string }) {
  return (
    <div className="page">
      <Typography.Title level={2}>{title}</Typography.Title>
      <Card className="panel">
        <Empty description={`${kind}管理界面已预留，首版数据接口已建立`} />
      </Card>
    </div>
  );
}

export default function App() {
  const data = useWorkspace();
  const loc = useLocation();
  const nav = useNavigate();
  const [mobile, setMobile] = useState(false);
  const [mobileMenuOpen,setMobileMenuOpen]=useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [installPrompt,setInstallPrompt]=useState<any>();
  const [installHelp,setInstallHelp]=useState(false);
  const standalone=window.matchMedia('(display-mode: standalone)').matches;
  useEffect(()=>{const handler=(event:Event)=>{event.preventDefault();setInstallPrompt(event);};window.addEventListener('beforeinstallprompt',handler);return()=>window.removeEventListener('beforeinstallprompt',handler);},[]);
  const install=async()=>{if(installPrompt){await installPrompt.prompt();setInstallPrompt(undefined);}else setInstallHelp(true);};
  const directions=useMemo(()=>data.user?workspaceDirections(data.user):[],[data.user]);
  const homeItem={key:'/',icon:<DashboardOutlined/>,label:data.user?.role==='MANAGER'?'工作台':'工作台首页'};
  const directionMenu=directions.map(group=>({
    key:group.key,icon:group.icon,label:group.label,
    children:group.entries.map(entry=>({key:entry.path,icon:entry.icon,label:entry.label})),
  }));
  const activeNavigation=activeWorkspaceEntry(directions,loc);
  const [openNavigation,setOpenNavigation]=useState<string>();
  useEffect(()=>setOpenNavigation(activeNavigation.groupKey),[activeNavigation.groupKey,loc.key]);
  const openKeys=openNavigation?[openNavigation]:[];
  const changeOpenNavigation=(keys:string[])=>setOpenNavigation(keys[keys.length-1]);
  const openDirection=(key:string)=>{
    setOpenNavigation(key);
    if(mobile)setMobileMenuOpen(true);
    else setCollapsed(false);
  };
  const selectedKeys=activeNavigation.entryKey?[activeNavigation.entryKey]:[];
  const reportView=dataCenterView(loc.search);
  const availableEntries=directions.flatMap(group=>group.entries);
  const managerMobileFocus=['/team','/follow-ups','/tasks','/metrics','/data-center','/apps','/learning'].find(path=>availableEntries.some(entry=>entry.path===path));
  const reportShortcut={
    key:'/daily-reports',
    icon:<MessageOutlined/>,
    label:data.user?.role==='OPERATOR'?'每日数据填报':data.user?.role==='MANAGER'?'每日核验':'数据核验',
  };
  const mobileFocus=availableEntries.find(entry=>entry.path===(data.user?.role==='MANAGER'?managerMobileFocus:'/tasks'));
  const mobilePrimaryMenu=[homeItem,reportShortcut,...(mobileFocus?[{key:mobileFocus.path,icon:mobileFocus.icon,label:mobileFocus.label}]:[])];
  const mobileBadgeCount=(key:string)=>{if(key==='/daily-reports')return data.user?.role==='OPERATOR'?(data.dailyReports.some(report=>report.userId===data.user?.id&&report.date===dayjs().format('YYYY-MM-DD'))?0:1):data.dailyReports.filter(report=>report.status!=='APPROVED').length;if(key==='/tasks')return data.tasks.filter(task=>task.assigneeId===data.user?.id&&task.status!=='DONE').length;if(key==='/follow-ups')return data.tasks.filter(task=>task.status==='SUBMITTED').length;return 0;};
  const openDailyBriefing=()=>window.dispatchEvent(new Event('zhenye:open-daily-briefing'));
  const briefingTeam=data.effectiveness?.teams.find(team=>team.teamId===data.user?.teamId)??data.effectiveness?.teams[0];
  const briefingMonthlyByMember=data.monthlyMembers??(briefingTeam?Object.fromEntries(briefingTeam.members.map(member=>[member.memberId,member.values])):undefined);
  if (data.loading)
    return (
      <div className="loading">
        <Spin size="large" />
        <span>正在进入工作台</span>
      </div>
    );
  if (data.error || !data.user)
    return (
      <main className="login-page">
        <section className="login-card">
          <Typography.Title level={2}>暂时无法进入工作台</Typography.Title>
          <Typography.Paragraph>{data.error}</Typography.Paragraph>
          <Button type="primary" onClick={() => void logout()}>
            退出并更换账号
          </Button>
        </section>
      </main>
    );
  return (
    <><PwaUpdatePrompt/><Layout className="shell">
      <Header className="topbar">
        <div className="brand">
          <div className="brand-mark" aria-label="全站运营工作台"><img src="/pwa-icon.svg" alt="" aria-hidden="true" /></div>
          <div>
            <b>全站运营工作台</b>
            <small>让工具创造结果</small>
          </div>
        </div>
        <Space className="user-actions" size={12}>
          <DepartmentTeamSwitcher user={data.user!} teamName={data.teams.find(team=>team.id===data.user?.departmentTeamId)?.name}/>
          {(data.user!.role==='MANAGER'||data.user!.role==='OPERATOR'||isAdminRole(data.user!.role))&&<Button type="text" className="daily-briefing-entry" aria-label="查看新版经营简报" title="查看新版经营简报" icon={<ReadOutlined/>} onClick={openDailyBriefing}/>}
          <NotificationCenter user={data.user!} onChanged={data.refreshDirectory}/>
          <PointsCenter user={data.user!}/>
          {data.user.role==='SUPER_ADMIN'?<Dropdown trigger={['click']} placement="bottomRight" menu={{items:[
            {key:'/battle-steps',label:'作战流程',icon:<ThunderboltOutlined/>},
            {key:'/settings',label:'应用管理',icon:<SettingOutlined/>},
            {key:'/operations',label:'运行保障',icon:<SafetyCertificateOutlined/>},
          ],onClick:({key})=>nav(key)}}>
            <Button className="user-avatar" shape="circle" icon={<SettingOutlined/>} aria-label="系统管理" title="系统管理"/>
          </Dropdown>:<Avatar className="user-avatar" icon={<UserOutlined />} />}
          <div className="user-name">
            <b>{data.user!.name}</b>
            <small>{data.user!.departmentAdmin?'部门超管':data.user!.departmentLead?'部门负责人':roleLabel[data.user!.role]}</small>
          </div>
          {!standalone&&<Button className="install-button" onClick={()=>void install()}>安装到桌面</Button>}
          <Button
            type="text"
            className="logout-button"
            aria-label="退出登录"
            icon={<LogoutOutlined />}
            onClick={() => void logout()}
          >
            <span className="logout-label">退出登录</span>
          </Button>
        </Space>
      </Header>
      <Layout>
        <Sider
          breakpoint="lg"
          width={228}
          collapsedWidth="72"
          collapsible
          collapsed={collapsed}
          onCollapse={setCollapsed}
          onBreakpoint={setMobile}
          trigger={null}
          className="sidebar"
        >
          <button className="sidebar-collapse" type="button" aria-label={collapsed?'展开导航':'收起导航'} title={collapsed?'展开导航':'收起导航'} onClick={()=>setCollapsed(value=>!value)}>{collapsed?<MenuUnfoldOutlined/>:<><MenuFoldOutlined/><span>收起导航</span></>}</button>
          <Menu className="workspace-navigation" mode="inline" inlineIndent={18}
            selectedKeys={selectedKeys} items={[homeItem,...directionMenu]}
            {...(!collapsed?{openKeys,onOpenChange:changeOpenNavigation}:{})}
            onClick={({key})=>nav(key)}/>
          <div className="workspace-version" title="版本目标 1.0">{!collapsed&&<span>版本目标</span>}<b>1.0</b></div>
        </Sider>
        <Content className="content">
          {loc.pathname!=='/'&&!data.configurationReady?<div className="page"><FeedbackState kind="loading" title="正在读取工作台配置"/></div>:
          <Suspense fallback={<div className="page"><FeedbackState kind="loading" title="正在打开功能页面" detail="首次打开会加载对应模块"/></div>}>
          <Routes>
            <Route path="/" element={<Home data={data} directions={directions} onOpenDirection={openDirection}/>} />
            <Route path="/workspace/goals/acquisition" element={<AcquisitionDirectionPage key={data.user.id} user={data.user} teamBrand={data.teams.find(team=>team.id===data.user?.teamId)?.brand}/>}/>
            <Route path="/apps" element={canViewFeature(data.user,'APPS')?<AppsPage apps={data.apps}/>:<Navigate to="/" replace/>} />
            <Route path="/learning" element={canViewFeature(data.user,'LEARNING')?<LearningPage data={data}/>:<Navigate to="/" replace/>} />
            <Route path="/members/:id" element={<MemberProfilePage data={data}/>} />
            <Route
              path="/apps/:id"
              element={canViewFeature(data.user,'APPS')?<EmbeddedApp apps={data.apps} />:<Navigate to="/" replace/>}
            />
            <Route path="/tasks" element={canViewFeature(data.user,'TASKS')?<TasksPage data={data}/>:<Navigate to="/" replace/>} />
            <Route path="/daily-reports" element={<DailyReportsPageV2 data={data}/>} />
            <Route path="/team" element={canViewFeature(data.user,'TEAM')?<TeamPage data={data}/>:<Navigate to="/" replace/>} />
            <Route path="/follow-ups" element={data.user?.role!=='OPERATOR'&&canViewFeature(data.user,'FOLLOW_UPS')?<FollowUpCenterPage data={data}/>:<Navigate to="/" replace/>} />
            <Route path="/metrics" element={canViewFeature(data.user,'METRICS')?<MetricPage data={data}/>:<Navigate to="/" replace/>} />
            <Route path="/dispatch-warnings" element={data.user?<DispatchWarningsPage
              scopeKey={`${data.user.id}:${data.user.role}`} personal={data.user.role==='OPERATOR'&&!data.user.departmentLead}/>:<Navigate to="/" replace/>}/>
            <Route path="/data-center" element={canViewFeature(data.user,'DATA_CENTER')?<DataCenterPage key={reportView??'saved'} data={data} requestedView={reportView}/>:<Navigate to="/" replace/>}/>
            <Route
              path="/settings"
              element={
                data.user?.role === "SUPER_ADMIN" ? (
                  <AppsAdminPage reloadWorkspace={data.reload} teams={data.teams} />
                ) : (
                  <Navigate to="/" replace />
                )
              }
            />
            <Route path="/operations" element={data.user?.role==='SUPER_ADMIN'?<OperationsPage/>:<Navigate to="/" replace/>}/>
            <Route path="/battle-steps" element={data.user?.role==='SUPER_ADMIN'?<BattleStepsAdminPage data={data}/>:<Navigate to="/" replace/>}/>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
          </Suspense>}
        </Content>
      </Layout>
      {(data.user.role==='MANAGER'||data.user.role==='OPERATOR'||isAdminRole(data.user.role))&&<Suspense fallback={null}><MobileDailyBriefing user={data.user} month={data.selectedMonth} goals={data.goals} members={data.members} monthlyByMember={briefingMonthlyByMember} monthlyLoading={data.refreshing} teamSummary={data.summary} automaticEnabled={loc.pathname==='/'&&!loc.hash}/></Suspense>}
      {mobile&&<><nav className="mobile-nav" aria-label="手机导航">{mobilePrimaryMenu.map((item)=>{const badge=mobileBadgeCount(item.key);return <button key={item.key} className={loc.pathname===item.key||item.key!=='/'&&loc.pathname.startsWith(item.key)?'active':''} onClick={()=>nav(item.key)}>{item.icon}<span>{item.key==='/'?'首页':item.label}</span>{badge>0&&<i className="mobile-nav-badge">{badge>9?'9+':badge}</i>}</button>})}{directionMenu.length>0&&<button type="button" className={!mobilePrimaryMenu.some(item=>item.key===activeNavigation.entryKey)&&Boolean(activeNavigation.groupKey)?'active':''} onClick={()=>setMobileMenuOpen(true)}><AppstoreOutlined/><span>更多</span></button>}</nav><Drawer className="mobile-menu-drawer" title="工作方向" placement="bottom" height="auto" open={mobileMenuOpen} onClose={()=>setMobileMenuOpen(false)}>{<Menu className="workspace-navigation" mode="inline" inlineIndent={18} selectedKeys={selectedKeys} items={directionMenu} openKeys={openKeys} onOpenChange={changeOpenNavigation} onClick={({key})=>{setMobileMenuOpen(false);nav(key);}}/>}</Drawer></>}
    </Layout><Modal title="安装全站运营工作台" open={installHelp} footer={<Button type="primary" onClick={()=>setInstallHelp(false)}>知道了</Button>} onCancel={()=>setInstallHelp(false)}><Typography.Paragraph>{window.isSecureContext?'苹果手机请在 Safari 中点击“分享”，选择“添加到主屏幕”；安卓手机请使用浏览器菜单中的“安装应用”或“添加到主屏幕”。':'当前使用的是服务器 IP 和 HTTP，浏览器会限制直接安装。手机端页面已经可以正常使用；配置域名和 HTTPS 后即可正式安装到桌面。'}</Typography.Paragraph></Modal></>
  );
}
