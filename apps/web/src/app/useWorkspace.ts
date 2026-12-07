import { readHomeMetric } from "../features/home/read-home-metric";
import { dataLoadProblem } from "../shared/data/data-load-feedback";
import { useEffect, useRef, useState } from "react";
import dayjs from "dayjs";
import { startRefreshLoop } from "../refresh-schedule";
import { loadIndependent, type IndependentRead } from "../shared/data/loading";
import { useLocation } from "react-router-dom";
import { api } from "../api";
import { isAdminRole } from "./access";
import type { Goal, DailyGoal, Metric, Summary, Task, TodayData, Team, TeamRanking, TeamPerformance, User, WorkApp, RecentDeal, BattleStep, InterventionEffect, Effectiveness, ManagementReview, DailyReport, DailyAccount } from "../types";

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
