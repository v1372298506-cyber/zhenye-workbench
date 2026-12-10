import { salesPeriod } from "../sales-period";
import { isCurrentTeamMember, memberInPeriod, shanghaiDate, shanghaiMonth, shiftDate, shiftMonth, snapshotCacheMs } from "../report-period";
import { Controller, Get, Headers, Query } from "@nestjs/common";
import { CrmGatewayClient, directCrmQueries, syncWarning } from "../crm-gateway";
import { withCrmPriority } from "../crm-priority";
import { personalBenchmark } from "../personal-benchmark";
import { readSummaryPlan } from "../crm-read-plan";
import { newcomerStatus, onboardingDispatchTarget, dailyDispatchGoal } from "../onboarding-lead-target";
import { brandForMember, brandForMembers, brandForTeam } from "../crm-brand-scope";
import { isAdmin, isGlobalAdmin } from "../access-scope";
import { factsReady, CRM_DATA_UNAVAILABLE } from "../metric-readiness";
import { canAccessMemberScope, canAccessTeamScope, currentUser, isBrandScopedAdmin, teamsForActor } from "../auth/request-access";
import { store } from "../platform/workbench-state";
import { monthEnd } from "../report-period";


@Controller('api')
export class HomeController {
  constructor(private readonly crm: CrmGatewayClient) {}

  private readonly adminYesterdayBriefingCache = new Map<string,{expiresAt:number;value:any}>();

  @Get('metrics/daily-guidance') async dailyGuidance(@Headers('x-demo-user') id?:string) {
    const actor=currentUser(id);if(actor.role!=='OPERATOR')return {error:'FORBIDDEN'};
    const date=shanghaiDate(),month=date.slice(0,7),onboarding=onboardingDispatchTarget(actor.joinedAt,date),manualDaily=dailyDispatchGoal(store.dailyGoals,actor.id,date),manualDailyTarget=Math.max(0,Number(manualDaily?.target??0)),requiredToday=Math.max(onboarding.target,manualDailyTarget),crmEmployeeIds=actor.crmEmployeeId?[actor.crmEmployeeId]:[],brand=brandForMember(store.teams,actor);
    const todayResult=(await this.crm.facts('dispatch_goal',[{date,brand,crmEmployeeIds,bindingRequired:true,allowCurrentSnapshot:true}],1))[0];
    if(!factsReady([todayResult],['first_dispatch_customers']))return CRM_DATA_UNAVAILABLE;
    const todayActual=Math.max(0,Number(todayResult.values.first_dispatch_customers));
    return {date,month,todayActual,suggestedToday:requiredToday,remainingToday:todayResult.currentSnapshot?null:Math.max(0,requiredToday-todayActual),requiredToday,onboarding,manualDailyTarget,dataAsOf:todayResult.dataAsOf,currentSnapshot:todayResult.currentSnapshot,basis:'MANAGER_SET_TARGET',syncStatus:todayResult.syncStatus==='SUCCESS'&& !todayResult.warning?'SUCCESS':'UNAVAILABLE'};
  }

  @Get('metrics/summary') async summary(@Headers('x-demo-user') id?: string, @Query('month') month = shanghaiMonth(), @Query('teamId') teamId?: string, @Query('userId') userId?: string, @Query('includeRate') includeRate='true') {
    const user = currentUser(id);
    const seed = user.role === 'OPERATOR' ? 1 : user.role === 'MANAGER' ? 4 : 8;
    const periodStart=`${month}-01`,periodEnd=monthEnd(month);
    let selected = user.role === 'OPERATOR' ? [user] : userId ? store.members.filter((m) => m.id === userId) : (user.role === 'MANAGER' || teamId) ? store.members.filter((m) => m.teamId === (user.role === 'MANAGER' ? user.teamId : teamId)) : [];
    if (user.role === 'MANAGER') selected = selected.filter((m) => m.teamId === user.teamId && isCurrentTeamMember(m) && memberInPeriod(m,periodStart,periodEnd) && m.role !== 'SUPER_ADMIN');
    if (isBrandScopedAdmin(user)) {
      if (teamId && !canAccessTeamScope(user, teamId)) return { error: 'OUTSIDE_SCOPE' };
      selected = selected.filter((member) => member.role !== 'SUPER_ADMIN' && canAccessMemberScope(user, member) && memberInPeriod(member, periodStart, periodEnd));
    }
    const crmEmployeeIds = [...new Set(selected.map((m) => m.crmEmployeeId).filter((value): value is string => !!value))];
    const scope={ month, brand:brandForMembers(store.teams,selected), crmEmployeeIds, allowCurrentSnapshot:month===shanghaiMonth(), bindingRequired: user.role !== 'SUPER_ADMIN' || !!userId || !!teamId };
    if(includeRate==='false')return (await this.crm.facts('summary_core',[scope],seed))[0];
    return this.crm.summary(scope,seed);
  }

  @Get('metrics/brand-summary') async brandSummary(@Headers('x-demo-user') id:string|undefined,@Query('brand') requestedBrand='ALL',@Query('startDate') requestedStart?:string,@Query('endDate') requestedEnd?:string) {
    const actor=currentUser(id);if(!isAdmin(actor))return {error:'FORBIDDEN'};
    const requested=['ALL','ZHENYAN','YEMEI'].includes(requestedBrand)?requestedBrand as 'ALL'|'ZHENYAN'|'YEMEI':'ALL';
    const brand=isBrandScopedAdmin(actor)?(actor.role==='ZHENYAN_ADMIN'?'ZHENYAN':'YEMEI'):requested;
    const today=shanghaiDate();const month=today.slice(0,7);const startDate=/^\d{4}-\d{2}-\d{2}$/.test(requestedStart??'')?String(requestedStart):`${month}-01`;const endDate=/^\d{4}-\d{2}-\d{2}$/.test(requestedEnd??'')?String(requestedEnd):today;
    if(startDate>endDate)return {error:'INVALID_DATE_RANGE'};
    const [rangeSummary,todaySummary]=await readSummaryPlan(this.crm,[{scope:{startDate,endDate,brand,allowCurrentSnapshot:endDate===today},seed:8},{scope:{date:today,brand,allowCurrentSnapshot:true},seed:8}]);
    const goals=store.brandGoals.filter((goal)=>goal.month===startDate.slice(0,7)&&goal.brand===brand);
    const completion=rangeSummary.syncStatus!=='SUCCESS'||rangeSummary.warning||rangeSummary.currentSnapshot?{}:Object.fromEntries(goals.map((goal)=>[goal.metricCode,goal.target?Math.round(Number(rangeSummary.values[goal.metricCode]??0)/goal.target*10_000)/100:0]));
    return {brand,startDate,endDate,month:rangeSummary,today:todaySummary,goals,completion};
  }

  @Get('metrics/member-progress') async memberProgress(@Headers('x-demo-user') id:string|undefined,@Query('teamId') requestedTeamId:string,@Query('startDate') startDate:string,@Query('endDate') endDate:string,@Query('includeRate') includeRate='true',@Query('section') section?:string) {
    const actor=currentUser(id);
    const teamId=actor.role==='MANAGER'||actor.role==='OPERATOR'?actor.teamId:requestedTeamId;
    if(actor.role!=='OPERATOR'&&(!teamId||!store.teams.some((team)=>team.id===teamId)))return {error:'INVALID_TEAM'};
    if(teamId&&!canAccessTeamScope(actor,teamId))return {error:'OUTSIDE_SCOPE'};
    const validDate=(value:string)=>/^\d{4}-\d{2}-\d{2}$/.test(value??'')&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
    if(!validDate(startDate)||!validDate(endDate)||startDate>endDate)return {error:'INVALID_DATE_RANGE'};
    const members=actor.role==='OPERATOR'?[actor]:store.members.filter((member)=>member.teamId===teamId&&isCurrentTeamMember(member)&&member.role!=='SUPER_ADMIN'&&memberInPeriod(member,startDate,endDate));
    const brand=brandForTeam(store.teams,teamId);
    const scopes=members.map(member=>({startDate,endDate,brand,crmEmployeeIds:member.crmEmployeeId?[member.crmEmployeeId]:[],bindingRequired:true}));
    const rateOnly=section==='rate';
    const readCore=(requested:typeof scopes)=>includeRate==='false'
      ?this.crm.facts('member_progress_core',requested,4):this.crm.memberProgressSummaries(requested,4);
    let summaries=rateOnly?await withCrmPriority('reference',()=>this.crm.facts('member_progress_rate',scopes,4)):await readCore(scopes);
    let confirmedThrough:string|undefined;
    const today=shanghaiDate();
    if(!rateOnly&&startDate<today&&endDate>=today){
      const invalidResponse=syncWarning('OPEN_PLATFORM_QUERY_STATS_INVALID_RESPONSE');
      const boundSummaries=summaries.filter((_,index)=>scopes[index].crmEmployeeIds.length>0);
      if(boundSummaries.length&&boundSummaries.every(summary=>summary.syncStatus==='STALE'&&summary.warning===invalidResponse)){
        const yesterday=shiftDate(today,-1);
        const closed=await readCore(scopes.map(scope=>({...scope,endDate:yesterday})));
        if(closed.some((summary,index)=>scopes[index].crmEmployeeIds.length>0&&summary.syncStatus==='SUCCESS'&&!summary.warning)){
          summaries=closed;
          confirmedThrough=yesterday;
        }
      }
    }
    const rows=members.map((member,index)=>{
      const result=summaries[index];
      return {memberId:member.id,values:result.values,syncStatus:result.syncStatus,syncedAt:result.syncedAt,warning:result.warning,bound:!!member.crmEmployeeId};
    });
    return {teamId:teamId??'',startDate,endDate,rows,...(confirmedThrough?{confirmedThrough}:{}),...(rateOnly?{section:'rate'}:{})};
  }

  @Get('metrics/personal-dashboard') async personalDashboard(@Headers('x-demo-user') id:string|undefined,@Query('date') requestedDate?:string){
    const actor=currentUser(id);if(actor.role!=='OPERATOR')return {error:'FORBIDDEN'};
    const date=requestedDate??shiftDate(shanghaiDate(),-1);
    try{salesPeriod(date,date,shanghaiDate());}catch{return {error:'INVALID_DATE'};}
    const report=store.dailyReports.find(item=>item.userId===actor.id&&item.date===date);
    const brand=brandForMember(store.teams,actor);
    const scope={date,brand,allowCurrentSnapshot:date===shanghaiDate(),crmEmployeeIds:actor.crmEmployeeId?[actor.crmEmployeeId]:[],bindingRequired:true};
    const [accounts,summary]=await Promise.all([
      store.operatingAccounts([actor.id]),
      directCrmQueries()?this.crm.reader('management').summary(scope):this.crm.summary(scope,1,snapshotCacheMs(date)),
    ]);
    const reliable=!!actor.crmEmployeeId&&factsReady([summary],['total_customers','valid_leads','dispatch_customers']);
    // Old open browser tabs still read these shapes. Preserve only explicit
    // unknown placeholders; never fetch references or invent zero benchmarks.
    const pendingBenchmark={memberCount:null,accountAverage:null,privateMessageAverage:null,customerAverage:null,conversionRate:null};
    const messages=report?.privateMessages??null,goal=dailyDispatchGoal(store.dailyGoals,actor.id,date),dailyLeadTarget=Math.max(onboardingDispatchTarget(actor.joinedAt,date).target,Number(goal?.target??0));
    return {date,accountCount:accounts.filter(a=>a.status==='NORMAL'&&['抖音','小红书'].includes(a.platform)).length,
      privateMessages:messages,totalCustomers:reliable?summary.values.total_customers:null,validLeads:reliable?summary.values.valid_leads:null,dispatchCustomers:reliable?summary.values.dispatch_customers:null,firstDispatchCustomers:reliable?summary.values.first_dispatch_customers??null:null,dailyLeadTarget,
      conversionRate:reliable&&messages?Math.round(summary.values.total_customers/messages*10000)/100:null,
      dataAsOf:summary.dataAsOf,currentSnapshot:summary.currentSnapshot,reportUpdatedAt:report?.updatedAt??null,reportStatus:report?.status??null,syncStatus:summary.syncStatus,syncedAt:summary.syncedAt,cacheValidUntil:summary.cacheValidUntil,cacheTtlSeconds:summary.cacheTtlSeconds,
      teamBenchmark:pendingBenchmark,brandBenchmark:{brand,...pendingBenchmark},benchmarksPending:true,warning:summary.warning??(!actor.crmEmployeeId?'尚未绑定 CRM 员工ID':null)};
  }

  @Get('metrics/personal-benchmarks') async personalBenchmarks(@Headers('x-demo-user') id:string|undefined,@Query('date') requestedDate?:string,@Query('scope') scope='TEAM'){
    const actor=currentUser(id);if(actor.role!=='OPERATOR')return {error:'FORBIDDEN'};
    const date=requestedDate??shiftDate(shanghaiDate(),-1);
    try{salesPeriod(date,date,shanghaiDate());}catch{return {error:'INVALID_DATE'};}
    if(scope!=='TEAM'&&scope!=='BRAND')return {error:'INVALID_SCOPE'};
    const brand=brandForMember(store.teams,actor);
    const teamIds=new Set(store.teams.filter(team=>(team.brand??'ZHENYAN')===brand).map(team=>team.id));
    const selected=store.members.filter(member=>member.active&&member.employmentStatus!=='LEFT'&&member.role==='OPERATOR'&&!!member.teamId&&(scope==='TEAM'?member.teamId===actor.teamId:teamIds.has(member.teamId)));
    return withCrmPriority('reference',async()=>{
      const [summary,accounts]=await Promise.all([this.crm.customerSummaries([{date,brand,crmEmployeeIds:[...new Set(selected.flatMap(member=>member.crmEmployeeId?[member.crmEmployeeId]:[]))],bindingRequired:true}]).then(rows=>rows[0]),store.operatingAccounts(selected.map(member=>member.id))]);
      const warning=summary.warning??(selected.some(member=>!member.crmEmployeeId)?'部分成员尚未绑定 CRM 员工 ID，参考客资与转化率暂不展示。':null);
      return {date,scope,benchmark:personalBenchmark(selected,store.dailyReports,accounts,date,{...summary,warning:warning??undefined}),syncStatus:warning?'STALE':summary.syncStatus,warning};
    });
  }

  @Get('metrics/recent-deals') async recentDeals(@Headers('x-demo-user') id?:string,@Query('month') month=shanghaiMonth()) {
    const user=currentUser(id);const selected=user.role==='OPERATOR'?[user]:user.role==='MANAGER'?store.members.filter((member)=>member.active&&member.teamId===user.teamId):isBrandScopedAdmin(user)?store.members.filter((member)=>member.active&&canAccessMemberScope(user,member)):[];
    const crmEmployeeIds=[...new Set(selected.map((member)=>member.crmEmployeeId).filter((value):value is string=>!!value))];
    // The celebration card is supplementary.  A slow optional detail query
    // must never make the entire home-page refresh fail after summary data has
    // already arrived from the CRM gateway.
    const brand=isGlobalAdmin(user)?'ALL':isBrandScopedAdmin(user)?(user.role==='ZHENYAN_ADMIN'?'ZHENYAN':'YEMEI'):brandForMember(store.teams,user);
    try{return {month,syncStatus:'SUCCESS',deals:await this.crm.recentDeals({month,brand,crmEmployeeIds,bindingRequired:!isGlobalAdmin(user)})};}
    catch{return CRM_DATA_UNAVAILABLE;}
  }

  @Get('metrics/today') async today(@Headers('x-demo-user') id?:string,@Query('date') date=shanghaiDate()) {
    const user=currentUser(id);const allowCurrentSnapshot=date===shanghaiDate();const personalIds=user.crmEmployeeId?[user.crmEmployeeId]:[];const teamMembers=isGlobalAdmin(user)?store.members.filter((member)=>member.active&&member.role!=='SUPER_ADMIN'):isBrandScopedAdmin(user)?store.members.filter((member)=>member.active&&member.role!=='SUPER_ADMIN'&&canAccessMemberScope(user,member)):store.members.filter((member)=>member.active&&member.teamId===user.teamId&&member.role!=='SUPER_ADMIN');const teamIds=[...new Set(teamMembers.map((member)=>member.crmEmployeeId).filter((value):value is string=>!!value))];
    const brand=isGlobalAdmin(user)?'ALL':isBrandScopedAdmin(user)?(user.role==='ZHENYAN_ADMIN'?'ZHENYAN':'YEMEI'):brandForMember(store.teams,user);const [personal,teamSummary]=await readSummaryPlan(this.crm,[{scope:{date,brand,allowCurrentSnapshot,crmEmployeeIds:personalIds,bindingRequired:true},seed:1},{scope:{date,brand,allowCurrentSnapshot,crmEmployeeIds:teamIds,bindingRequired:!isGlobalAdmin(user)},seed:isGlobalAdmin(user)?8:4}]);const divisor=Math.max(1,teamIds.length);const benchmark={memberCount:teamIds.length,values:Object.fromEntries(Object.entries(teamSummary.syncStatus==='SUCCESS'&&!teamSummary.warning&&!teamSummary.currentSnapshot?teamSummary.values:{}).map(([key,value])=>[key,Math.round(Number(value??0)/divisor*100)/100]))};return {date,personal,team:user.role==='OPERATOR'?undefined:teamSummary,benchmark};
  }

  @Get('metrics/team-ranking') async teamRanking(@Headers('x-demo-user') id?:string,@Query('date') date=shanghaiDate(),@Query('teamId') requestedTeamId?:string) {
    const actor=currentUser(id);if(actor.role==='OPERATOR')return {error:'FORBIDDEN'};
    const teamId=actor.role==='MANAGER'?actor.teamId:requestedTeamId;
    if(!teamId)return {date,teamId:null,rows:[]};
    if(!canAccessTeamScope(actor,teamId))return {error:'OUTSIDE_SCOPE'};
    const members=store.members.filter((member)=>member.active&&member.teamId===teamId&&member.role!=='SUPER_ADMIN'),brand=brandForTeam(store.teams,teamId);
    const queried=await this.crm.facts('ranking',members.map(member=>({date,brand,crmEmployeeIds:member.crmEmployeeId?[member.crmEmployeeId]:[],bindingRequired:true})),1);
    if(!factsReady(queried,['total_customers','valid_leads','dispatch_customers','deal_customers','gmv']))return CRM_DATA_UNAVAILABLE;
    const rows=members.map((member,index)=>{
      const summary=queried[index];
      const goal=dailyDispatchGoal(store.dailyGoals,member.id,date),onboarding=onboardingDispatchTarget(member.joinedAt,date);
      const validLeads=summary.values.valid_leads??0;const target=Math.max(onboarding.target,Number(goal?.target??0));const completionRate=summary.values.first_dispatch_customers==null?null:target?Math.round(summary.values.first_dispatch_customers/target*10_000)/100:0;
      return {memberId:member.id,name:member.name,role:member.role,newcomer:newcomerStatus(member.joinedAt,date),target,completionRate,totalCustomers:summary.values.total_customers??0,validLeads,dispatchCustomers:summary.values.dispatch_customers??0,firstDispatchCustomers:summary.values.first_dispatch_customers,dealCustomers:summary.values.deal_customers??0,gmv:summary.values.gmv??0,syncStatus:summary.syncStatus,warning:summary.warning};
    });
    rows.sort((a,b)=>(b.completionRate??-1)-(a.completionRate??-1)||b.validLeads-a.validLeads||b.gmv-a.gmv);
    return {date,teamId,rows:rows.map((row,index)=>({...row,rank:index+1}))};
  }

  @Get('metrics/admin-yesterday-briefing') async adminYesterdayBriefing(@Headers('x-demo-user') id?:string) {
    const actor=currentUser(id);if(!isAdmin(actor))return {error:'FORBIDDEN'};
    const date=shiftDate(shanghaiDate(),-1);
    const brand=isBrandScopedAdmin(actor)?(actor.role==='ZHENYAN_ADMIN'?'ZHENYAN':'YEMEI'):'ALL';
    const cacheKey=`${brand}:${date}`,cached=this.adminYesterdayBriefingCache.get(cacheKey);if(!directCrmQueries()&&cached&&cached.expiresAt>Date.now())return cached.value;
    const members=store.members.filter((member)=>member.role==='OPERATOR'&&memberInPeriod(member,date,date)&&(isGlobalAdmin(actor)||canAccessMemberScope(actor,member)));
    const memberIds=new Set(members.map((member)=>member.id));
    const vacations=await store.memberVacations({startDate:date,endDate:date});
    const onLeave=new Set(vacations.filter((item)=>memberIds.has(item.memberId)&&item.startDate<=date&&item.endDate>=date).map((item)=>item.memberId));
    const targets=members.map((member)=>{
      const onboarding=onboardingDispatchTarget(member.joinedAt,date);
      const manual=dailyDispatchGoal(store.dailyGoals,member.id,date);
      return onLeave.has(member.id)?0:Math.max(onboarding.target,Number(manual?.target??0));
    });
    const crmEmployeeIds=[...new Set(members.flatMap((member)=>member.crmEmployeeId?[member.crmEmployeeId]:[]))];
    const unbound=members.length-crmEmployeeIds.length;
    const crm=crmEmployeeIds.length?await this.crm.summary({date,brand,crmEmployeeIds,bindingRequired:true},isGlobalAdmin(actor)?8:4):null;
    const reliable=!!crm&&crm.syncStatus==='SUCCESS'&&!crm.warning;
    const expiresAt=Date.now()+(directCrmQueries()?0:5*60_000);
    const label=isGlobalAdmin(actor)?(brand==='ZHENYAN'?'帧颜':brand==='YEMEI'?'野美':'全站'):'当前范围';
    const value={brand,label,date,syncStatus:reliable?'SUCCESS':'STALE',syncedAt:crm?.syncedAt??new Date().toISOString(),cacheValidUntil:new Date(expiresAt).toISOString(),warning:crm?.warning??(!crmEmployeeIds.length?'当前范围没有已绑定 CRM 的在岗成员':unbound?`${unbound} 名成员未绑定 CRM 员工 ID，昨日总数据未覆盖其 CRM 产出。`:null),summary:{memberCount:members.length,targetMemberCount:targets.filter((target)=>target>0).length,noRequirement:targets.filter((target)=>target===0).length,onLeave:onLeave.size,unbound,dailyLeadTarget:targets.reduce((sum,target)=>sum+target,0),firstDispatchCustomers:reliable?crm?.values.first_dispatch_customers??null:null,validLeads:reliable?Number(crm?.values.valid_leads??0):null,totalCustomers:reliable?Number(crm?.values.total_customers??0):null,dispatchCustomers:reliable?Number(crm?.values.dispatch_customers??0):null,gmv:reliable?Number(crm?.values.gmv??0):null}};
    if(!directCrmQueries())this.adminYesterdayBriefingCache.set(cacheKey,{expiresAt,value});return value;
  }

  @Get('metrics/team-overview') async teamOverview(@Headers('x-demo-user') id?:string,@Query('month') month=shanghaiMonth(),@Query('date') date=shanghaiDate()) {
    const actor=currentUser(id);if(!isAdmin(actor))return {error:'FORBIDDEN'};
    const plans=teamsForActor(actor).map(team=>{
      const members=store.members.filter(member=>member.active&&member.teamId===team.id&&member.role!=='SUPER_ADMIN');
      return {team,members,operators:members.filter(member=>member.role==='OPERATOR'),brand:brandForTeam(store.teams,team.id),ids:[...new Set(members.flatMap(member=>member.crmEmployeeId?[member.crmEmployeeId]:[]))]};
    });
    const queried=await readSummaryPlan(this.crm.reader('ranking'),plans.flatMap(({brand,ids})=>[{scope:{month,brand,crmEmployeeIds:ids,bindingRequired:true},seed:4},{scope:{date,brand,crmEmployeeIds:ids,bindingRequired:true},seed:4}]));
    if(!factsReady(queried,['total_customers','valid_leads','dispatch_customers','deal_customers','gmv']))return CRM_DATA_UNAVAILABLE;
    const rows=plans.map(({team,members,operators},index)=>{const [monthSummary,todaySummary]=queried.slice(index*2,index*2+2);const manager=members.find((member)=>member.role==='MANAGER');const goalTarget=operators.reduce((sum,member)=>{const manual=dailyDispatchGoal(store.dailyGoals,member.id,date);return sum+Math.max(onboardingDispatchTarget(member.joinedAt,date).target,Number(manual?.target??0));},0);const todayValid=Number(todaySummary.values.valid_leads??0);const total=Number(monthSummary.values.total_customers??0),valid=Number(monthSummary.values.valid_leads??0),dispatch=Number(monthSummary.values.dispatch_customers??0);const validRate=total?Math.round(valid/total*10_000)/100:0,dispatchRate=monthSummary.values.dispatch_rate??null;const pendingTasks=store.tasks.filter((task)=>task.teamId===team.id&&task.status!=='DONE').length;const goalCompletionRate=todaySummary.values.first_dispatch_customers==null?null:goalTarget?Math.round(todaySummary.values.first_dispatch_customers/goalTarget*10_000)/100:0;const status=validRate<70||dispatchRate<50?'RISK':goalCompletionRate!==null&&goalCompletionRate<80||pendingTasks>0?'ATTENTION':'HEALTHY';return {teamId:team.id,teamName:team.name,managerId:manager?.id??null,managerName:manager?.name??'暂未设置',memberCount:members.length,goalTarget,goalCompletionRate,totalCustomers:total,validLeads:valid,dispatchCustomers:dispatch,dealCustomers:Number(monthSummary.values.deal_customers??0),gmv:Number(monthSummary.values.gmv??0),validRate,dispatchRate,pendingTasks,status};});rows.sort((a,b)=>(b.goalCompletionRate??-1)-(a.goalCompletionRate??-1)||b.gmv-a.gmv);return {month,date,rows:rows.map((row,index)=>({...row,rank:index+1}))};
  }

  @Get('metrics/team-performance') async teamPerformance(@Headers('x-demo-user') id?:string,@Query('month') month=shanghaiMonth(),@Query('teamId') requestedTeamId?:string) {
    const actor=currentUser(id);if(actor.role==='OPERATOR')return {error:'FORBIDDEN'};
    if(requestedTeamId&&!canAccessTeamScope(actor,requestedTeamId))return {error:'OUTSIDE_SCOPE'};const selected=actor.role==='MANAGER'?store.members.filter((member)=>member.active&&member.teamId===actor.teamId):requestedTeamId?store.members.filter((member)=>member.active&&member.teamId===requestedTeamId):isBrandScopedAdmin(actor)?store.members.filter((member)=>member.active&&member.role!=='SUPER_ADMIN'&&canAccessMemberScope(actor,member)):store.members.filter((member)=>member.active&&member.role!=='SUPER_ADMIN');
    const crmEmployeeIds=[...new Set(selected.map((member)=>member.crmEmployeeId).filter((value):value is string=>!!value))],brand=brandForMembers(store.teams,selected);
    const bindingRequired=!isGlobalAdmin(actor);const months=Array.from({length:6},(_,index)=>shiftMonth(month,index-5));
    const summaries=await this.crm.facts('trend',months.map(value=>({month:value,brand,crmEmployeeIds,bindingRequired})),actor.role==='MANAGER'?4:8);
    if(!factsReady(summaries,['total_customers','valid_leads','dispatch_customers','deal_customers','gmv','dispatch_deal_customers']))return CRM_DATA_UNAVAILABLE;
    const current=summaries[5];const previous=summaries[4];const value=(summary:any,key:string)=>Number(summary.values[key]??0);const rate=(to:number,from:number)=>from?Math.round(to/from*10_000)/100:0;
    const stages=[{key:'total_customers',name:'总客资',value:value(current,'total_customers'),rate:100},{key:'valid_leads',name:'有效客资',value:value(current,'valid_leads'),rate:rate(value(current,'valid_leads'),value(current,'total_customers'))},{key:'dispatch_customers',name:'派单客户',value:value(current,'dispatch_customers'),rate:current.values.dispatch_rate??null},{key:'deal_customers',name:'成交客户',value:value(current,'deal_customers'),rate:rate(value(current,'dispatch_deal_customers'),value(current,'dispatch_customers'))}];
    const comparison=['valid_leads','dispatch_customers','deal_customers','gmv'].map((key)=>{const currentValue=value(current,key);const previousValue=value(previous,key);return {key,current:currentValue,previous:previousValue,changeRate:previousValue?Math.round((currentValue-previousValue)/previousValue*10_000)/100:currentValue?100:0};});
    const alerts:any[]=[];if(stages[1].rate!=null&&stages[1].rate<70)alerts.push({level:'HIGH',title:'有效客资率偏低',detail:`当前 ${stages[1].rate}%，建议检查渠道质量和客资判定标准`});if(stages[2].rate!=null&&stages[2].rate<60)alerts.push({level:'MEDIUM',title:'派单率偏低',detail:`当前 ${stages[2].rate}%，计算同范围首次派单客户（含老客），建议检查客户首次派单推进情况`});if(stages[3].rate!=null&&stages[3].rate<20)alerts.push({level:'MEDIUM',title:'派单到成交转化偏低',detail:`当前 ${stages[3].rate}%，建议复盘派单项目和成交阻碍`});for(const item of comparison)if(item.changeRate<=-20)alerts.push({level:'HIGH',title:`${item.key==='gmv'?'成交金额':item.key==='valid_leads'?'有效客资':item.key==='dispatch_customers'?'派单客户':'成交客户'}环比下降`,detail:`较上月下降 ${Math.abs(item.changeRate)}%，建议立即定位异常成员和渠道`});
    return {month,stages,comparison,trend:months.map((monthValue,index)=>({month:monthValue,validLeads:Number(summaries[index].values.valid_leads??0),dispatchCustomers:Number(summaries[index].values.dispatch_customers??0),dealCustomers:Number(summaries[index].values.deal_customers??0),gmv:Number(summaries[index].values.gmv??0)})),alerts,syncStatus:current.syncStatus,syncedAt:current.syncedAt};
  }
}
