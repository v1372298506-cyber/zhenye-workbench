import { beijingMemberDate, memberInPeriod, shanghaiDate, shiftDate } from "../report-period";
import { Body, Controller, Get, Headers, Patch, Query } from "@nestjs/common";
import { CrmGatewayClient, directCrmQueries, type GatewayScope, type MetricSummary } from "../crm-gateway";
import { currentQueryDeadline, currentQuerySignal, runQueryRequest } from "../query-lifecycle";
import { withCrmPriority } from "../crm-priority";
import { WorkbenchStore, type StoredMember, type StoredTeam } from "../store";
import { departmentAdminScope, leadsDepartment } from "../department-access";
import { yesterdayLeadCompletion } from "../yesterday-lead-completion";
import { confirmedFirstDispatch, confirmedWarningHistory, dispatchWarningLabels, dispatchWarningsFor, dispatchWarningScope, dispatchWarningWithSchedule, isDispatchWarningMember, monthlyDispatchTargets, type DispatchWarningDay, type DispatchWarningKind, type DispatchWarningRow } from "../dispatch-warnings";
import { overtimeFilters, readDispatchOvertime } from "../dispatch-overtime";
import { newcomerStatus, onboardingDispatchTarget, dailyDispatchGoal } from "../onboarding-lead-target";
import { brandForTeam } from "../crm-brand-scope";
import { isGlobalAdmin } from "../access-scope";
import { store } from "../platform/workbench-state";
import { accountUser, canAdminTeam, currentUser, isBrandScopedAdmin, isTeamAdmin, teamsForActor } from "../auth/request-access";

const dispatchCheckDates=(date:string)=>[0,1,2,3].map(offset=>shiftDate(date,-offset));

@Controller('api')
export class DispatchWarningsController {
  constructor(private readonly crm: CrmGatewayClient) {}

  private dispatchWarningRun?:Promise<void>;

  private readonly yesterdayLeadCompletionCache = new Map<string,{expiresAt:number;vacationKey:string;value:any}>();

  private async readBatchedDispatchFacts(scopes:GatewayScope[]){
    // Send each batch after the previous one releases the CRM lane.
    // Eight statistics scopes fit one provider query. Keep four of those
    // batches per gateway request so one timeout cannot discard a brand's results.
    const results:MetricSummary[]=[],batchSize=32;
    const deadline=currentQueryDeadline(),parentSignal=currentQuerySignal();
    for(let offset=0;offset<scopes.length;offset+=batchSize){
      const fetch=()=>this.crm.facts('dispatch_goal',scopes.slice(offset,offset+batchSize),1);
      if(!deadline){results.push(...await fetch());continue;}
      const remaining=deadline-Date.now()-1_000;
      if(remaining<=0||parentSignal?.aborted)break;
      const timeout=AbortSignal.timeout(remaining);
      const signal=parentSignal?AbortSignal.any([parentSignal,timeout]):timeout;
      const batch=await runQueryRequest({signal,deadline:Date.now()+remaining},fetch).catch(()=>null);
      if(!batch)break;
      results.push(...batch);
    }
    return results;
  }

  private async dispatchVacations(memberIds:string[],date:string){
    return memberIds.length?store.memberVacations({memberIds,startDate:shiftDate(date,-3),endDate:date}):[];
  }

  private async readForegroundDispatchFacts(scopes:GatewayScope[],date:string,confirmedYesterday=false){
    if(!scopes.length)return [];
    if(!directCrmQueries())return this.crm.facts('dispatch_goal',scopes,1);
    const latest=scopes.filter(scope=>scope.date===date);
    const history=scopes.filter(scope=>scope.date!==date);
    const confirmed=await this.readBatchedDispatchFacts(latest);
    const parentSignal=currentQuerySignal();
    const remaining=Math.min(40_000,(currentQueryDeadline()??Infinity)-Date.now()-1_000);
    let earlier:MetricSummary[]=[];
    if((confirmedYesterday||confirmed.some(result=>confirmedFirstDispatch(result)!==null))&&history.length&&remaining>0&&!parentSignal?.aborted){
      // Leave time to send yesterday's results even when the history read expires.
      const timeout=AbortSignal.timeout(remaining);
      const signal=parentSignal?AbortSignal.any([parentSignal,timeout]):timeout;
      earlier=await runQueryRequest({signal,deadline:Date.now()+remaining},
        ()=>this.crm.facts('dispatch_goal',history,1)).catch(()=>[]);
    }
    let latestIndex=0,historyIndex=0;
    return scopes.map(scope=>scope.date===date?confirmed[latestIndex++]:earlier[historyIndex++]);
  }

  private async readDispatchCompletion(members:StoredMember[],date:string,includeRolling:boolean,
    latestVacations?:Awaited<ReturnType<WorkbenchStore['memberVacations']>>,section:'full'|'yesterday'|'history'='full',reusable:ReadonlyMap<string,number>=new Map()) {
    const historyDates=dispatchCheckDates(date);
    const rollingStart=shiftDate(date,-6);
    const scopesFor=(member:StoredMember)=>({
      brand:brandForTeam(store.teams,member.teamId??''),crmEmployeeIds:member.crmEmployeeId?[member.crmEmployeeId]:[],bindingRequired:true,
    });
    const requestedDates=section==='yesterday'?[date]:section==='history'?historyDates.slice(1):historyDates;
    const historyTasks=requestedDates.flatMap(day=>members.filter(member=>memberInPeriod(member,day,day)).map(member=>({
      key:member.id+':'+day,scope:{...scopesFor(member),date:day},
    })));
    const rollingTasks=includeRolling?members.filter(member=>memberInPeriod(member,rollingStart,rollingStart)).map(member=>({
      key:member.id+':rolling',scope:{...scopesFor(member),startDate:rollingStart,endDate:date},
    })):[];
    const tasks=includeRolling?[...historyTasks.filter(task=>task.scope.date===date),...rollingTasks,
      ...historyTasks.filter(task=>task.scope.date!==date)]:historyTasks;
    const missing=tasks.filter(task=>!reusable.has(task.key));
    const scopes=missing.map(task=>task.scope);
    const confirmedYesterday=members.some(member=>reusable.has(member.id+':'+date));
    const [vacations,results]=await Promise.all([
      latestVacations??this.dispatchVacations(members.map(member=>member.id),date),
      includeRolling?this.readBatchedDispatchFacts(scopes):section==='full'?this.readForegroundDispatchFacts(scopes,date,confirmedYesterday):
        section==='history'?withCrmPriority('reference',()=>this.readBatchedDispatchFacts(scopes)):
          this.readBatchedDispatchFacts(scopes),
    ]);
    const summaries=new Map(missing.map((task,index)=>[task.key,results[index]]));
    const rows=members.map(member=>{
      const history=historyDates.map(day=>{
        const summary=summaries.get(member.id+':'+day);
        const firstDispatchCustomers=reusable.get(member.id+':'+day)??confirmedFirstDispatch(summary);
        const onboarding=onboardingDispatchTarget(member.joinedAt,day);
        const target=memberInPeriod(member,day,day)?Math.max(onboarding.target,dailyDispatchGoal(store.dailyGoals,member.id,day)?.target??0):0;
        const onLeave=vacations.some(item=>item.memberId===member.id&&item.startDate<=day&&item.endDate>=day);
        const status=onLeave?'ON_LEAVE':firstDispatchCustomers===null?'UNAVAILABLE':target===0?'NOT_REQUIRED':firstDispatchCustomers>=target?'COMPLETED':'BELOW_TARGET';
        return {date:day,target,onboardingStage:onboarding.stage,validLeads:null,firstDispatchCustomers,
          reliable:firstDispatchCustomers!==null,onLeave,status,warning:summary?.warning??(!member.crmEmployeeId?'未绑定 CRM 员工 ID':null)};
      });
      const yesterday=history[0];
      const completion=yesterdayLeadCompletion(history.map(({date:firstDay,firstDispatchCustomers,reliable,target,onLeave})=>({
        date:firstDay,validLeads:firstDispatchCustomers,reliable,target,onLeave,
      })));
      const rollingEligible=includeRolling&&memberInPeriod(member,rollingStart,rollingStart);
      const sevenDayCount=rollingEligible?confirmedFirstDispatch(summaries.get(member.id+':rolling')):null;
      const pending=completion.status==='UNAVAILABLE'||(completion.status==='BELOW_TARGET'&&completion.consecutiveMissedDays===null)
        ||(rollingEligible&&sevenDayCount===null);
      return {memberId:member.id,teamId:member.teamId,name:member.name,username:member.username,newcomer:newcomerStatus(member.joinedAt,date),
        target:yesterday.target,onboardingStage:yesterday.onboardingStage,validLeads:null,firstDispatchCustomers:yesterday.firstDispatchCustomers,
        status:completion.status,missing:completion.missing,consecutiveMissedDays:completion.consecutiveMissedDays,
        onLeave:yesterday.onLeave,history,sevenDayCount,rollingEligible,pending,retryable:pending&&!!member.crmEmployeeId};
    });
    return {rows,dataAsOf:results.find(result=>result?.dataAsOf)?.dataAsOf};
  }

  @Get('metrics/yesterday-lead-completion') async yesterdayLeadCompletion(@Headers('x-demo-user') id?:string,@Query('scope') requestedScope?:string,@Query('section') section='full',@Query('refresh') refresh='false') {
    if(section!=='full'&&section!=='yesterday'&&section!=='history')return {error:'INVALID_SECTION'};
    const actor=currentUser(id),account=accountUser(id),department=actor.departmentAccess;
    const scope=requestedScope??(department?'DEPARTMENT':'ACTIVE_TEAM');
    if(scope!=='DEPARTMENT'&&scope!=='OWN_TEAM'&&scope!=='ACTIVE_TEAM')return {error:'INVALID_SCOPE'};
    const isDepartment=scope==='DEPARTMENT';
    const teamActor=scope==='OWN_TEAM'?account:actor;
    const teamId=teamActor.role==='MANAGER'?teamActor.teamId:null;
    const teamIds=isDepartment?department?.teamIds:teamId?new Set([teamId]):undefined;
    if(!teamIds)return {error:'FORBIDDEN'};
    const includeLeaders=isDepartment||(scope==='OWN_TEAM'&&!!department);
    const date=shiftDate(shanghaiDate(),-1);
    const teamNames=new Map(store.teams.filter(team=>teamIds.has(team.id)).map(team=>[team.id,team.name]));
    const members=store.members.filter(member=>teamIds.has(member.teamId??'')&&
      (member.role==='OPERATOR'||(includeLeaders&&member.role==='MANAGER'))&&memberInPeriod(member,date,date));
    const cacheKey=JSON.stringify([scope,section,date,[...teamNames].sort(),members.map(member=>member.id).sort()]);
    const direct=directCrmQueries();
    const [vacations,snapshots]=await Promise.all([
      this.dispatchVacations(members.map(member=>member.id),date),
      refresh==='true'||!direct?[]:store.dispatchWarningDays(date,[...teamIds]).catch(()=>[]),
    ]);
    const vacationKey=JSON.stringify(vacations.map(({memberId,startDate,endDate})=>[memberId,startDate,endDate].join(':')).sort());
    const cached=this.yesterdayLeadCompletionCache.get(cacheKey);
    if(refresh!=='true'&&!direct&&cached&&cached.expiresAt>Date.now()&&cached.vacationKey===vacationKey)return cached.value;
    const reusable=confirmedWarningHistory(snapshots,members,date,member=>brandForTeam(store.teams,member.teamId??''));
    const {rows,dataAsOf}=await this.readDispatchCompletion(members,date,false,vacations,section,reusable);
    if(section==='history'){
      const historyRows=rows.map(row=>{
        const history=row.history.slice(1);
        // Compute the streak conditional on an independently verified miss yesterday.
        const {consecutiveMissedDays}=yesterdayLeadCompletion([
          {date,target:1,validLeads:0,reliable:true},
          ...history.map(day=>({date:day.date,target:day.target,validLeads:day.firstDispatchCustomers,
            reliable:day.reliable,onLeave:day.onLeave})),
        ]);
        return {memberId:row.memberId,history,consecutiveMissedDays};
      });
      return {section,date,historyRows,pendingHistory:historyRows.filter(row=>row.consecutiveMissedDays===null).length};
    }
    rows.sort((a,b)=>{
      const rank=(row:typeof a)=>row.status==='BELOW_TARGET'?Math.max(0,4-(row.consecutiveMissedDays??0)):row.status==='UNAVAILABLE'?5:6;
      return rank(a)-rank(b)||(b.consecutiveMissedDays??0)-(a.consecutiveMissedDays??0)
        ||(a.firstDispatchCustomers??-1)-(b.firstDispatchCustomers??-1)||a.name.localeCompare(b.name,'zh-CN');
    });
    const unavailable=rows.filter(row=>row.status==='UNAVAILABLE').length,belowTarget=rows.filter(row=>row.status==='BELOW_TARGET');
    const expiresAt=Date.now()+(directCrmQueries()?0:5*60_000);
    const value={date,section,metricCode:'first_dispatch_customers',defaultTarget:3,cachedAt:new Date().toISOString(),
      cacheValidUntil:new Date(expiresAt).toISOString(),cacheTtlSeconds:directCrmQueries()?0:300,dataAsOf,
      syncStatus:unavailable?'STALE':'SUCCESS',summary:{memberCount:rows.length,completed:rows.filter(row=>row.status==='COMPLETED').length,
        notRequired:rows.filter(row=>row.status==='NOT_REQUIRED').length,onLeave:rows.filter(row=>row.status==='ON_LEAVE').length,
        belowTarget:belowTarget.length,unavailable,consecutive2:belowTarget.filter(row=>row.consecutiveMissedDays===2).length,
        consecutive3:belowTarget.filter(row=>(row.consecutiveMissedDays??0)>=3).length,
        consecutive4:belowTarget.filter(row=>(row.consecutiveMissedDays??0)>=4).length},rows:rows.map(row=>({...row,teamName:teamNames.get(row.teamId??'')}))};
    if(!directCrmQueries())this.yesterdayLeadCompletionCache.set(cacheKey,{expiresAt:unavailable?Date.now()+5_000:expiresAt,vacationKey,value});
    return value;
  }

  async refreshDispatchWarnings(retryRecent=false){
    if(process.env.CRM_GATEWAY_MODE!=='gateway'||!directCrmQueries())return;
    const hour=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Shanghai',hour:'2-digit',hourCycle:'h23'}).format(new Date());
    if(Number(hour)<8)return;
    if(this.dispatchWarningRun)return this.dispatchWarningRun;
    this.dispatchWarningRun=withCrmPriority('background',async()=>{
      const sourceDate=shiftDate(shanghaiDate(),-1);
      const existing=new Map((await store.dispatchWarningDays(sourceDate,store.teams.map(team=>team.id))).map(day=>[day.teamId,day]));
      const targets=monthlyDispatchTargets(store.goals,sourceDate);
      const members=store.members.filter(member=>member.teamId&&isDispatchWarningMember(member)&&memberInPeriod(member,sourceDate,sourceDate));
      const due=store.teams.filter(team=>{
        const day=existing.get(team.id);
        if(!day)return true;
        if(!retryRecent&&Date.now()-day.checkedAt.getTime()<60*60_000)return false;
        if(day.retryable)return true;
        const known=new Map(day.rows.map(row=>[row.memberId,row]));
        return members.some(member=>{
          if(member.teamId!==team.id)return false;
          const row=known.get(member.id);
          return !row?.history||(targets.has(member.id)&&!!member.crmEmployeeId&&row.monthCount==null);
        });
      });
      const monthlyBatches:Array<{members:StoredMember[];days:DispatchWarningDay[]}>=[];
      for(const brand of ['ZHENYAN','YEMEI']){
        const targetTeams=due.filter(team=>(team.brand??'ZHENYAN')===brand);
        if(!targetTeams.length)continue;
        const teamIds=new Set(targetTeams.map(team=>team.id));
        const selected=members.filter(member=>member.teamId&&teamIds.has(member.teamId));
        const {rows}=await this.readDispatchCompletion(selected,sourceDate,true);
        const selectedById=new Map(selected.map(member=>[member.id,member]));
        const monthCounts=new Map<string,number>();
        for(const team of targetTeams){
          for(const row of existing.get(team.id)?.rows??[]){
            if(row.monthCount!=null)monthCounts.set(row.memberId,row.monthCount);
          }
        }
        const monthly=selected.filter(member=>targets.has(member.id)&&member.crmEmployeeId&&!monthCounts.has(member.id));
        const checkedAt=new Date();
        const days=targetTeams.flatMap((team):DispatchWarningDay[]=>{
          const teamRows=rows.filter(row=>row.teamId===team.id);
          const pendingCount=teamRows.filter(row=>row.pending).length;
          const previous=existing.get(team.id);
          if(previous&&previous.pendingCount<pendingCount){
            return [{...previous,checkedAt}];
          }
          const warnings=teamRows.map((row):DispatchWarningRow=>({
            memberId:row.memberId,sourceEmployeeId:selectedById.get(row.memberId)?.crmEmployeeId??undefined,sourceBrand:brand,
            missedDays:row.consecutiveMissedDays,yesterday:row.firstDispatchCustomers,
            target:row.target,sevenDayCount:row.sevenDayCount,belowTarget:row.status==='BELOW_TARGET',
            history:row.history.map(day=>({date:day.date,validLeads:day.firstDispatchCustomers,reliable:day.reliable,target:day.target})),
            rollingEligible:row.rollingEligible,monthCount:monthCounts.get(row.memberId)??null,
            ...(row.pending?{pending:true}:{}),
          }));
          return [{teamId:team.id,sourceDate,rows:warnings,pendingCount,retryable:teamRows.some(row=>row.retryable),checkedAt}];
        });
        await store.saveDispatchWarningDays(days);
        if(monthly.length)monthlyBatches.push({members:monthly,days});
      }
      // Publish the daily warnings before querying optional date-range context.
      const monthStart=sourceDate.slice(0,7)+'-01';
      for (const {members,days} of monthlyBatches){
        const results=await this.readBatchedDispatchFacts(members.map(member=>({
          brand:brandForTeam(store.teams,member.teamId!),crmEmployeeIds:[member.crmEmployeeId!],
          bindingRequired:true,startDate:monthStart,endDate:sourceDate,
        }))).catch(()=>[] as MetricSummary[]);
        const counts=new Map(members.map((member,index)=>[member.id,confirmedFirstDispatch(results[index])]));
        const enriched=days.filter(day=>day.rows.some(row=>counts.get(row.memberId)!=null)).map(day=>({
          ...day,rows:day.rows.map(row=>{
            const monthCount=counts.get(row.memberId);
            return monthCount==null?row:{...row,monthCount};
          }),
        }));
        if(enriched.length)await store.saveDispatchWarningDays(enriched);
      }
    }).finally(()=>{this.dispatchWarningRun=undefined;});
    return this.dispatchWarningRun;
  }

  private hasPersonalDispatchWarnings(actor:StoredMember) {
    return actor.role==='OPERATOR'&&!(store.departments??[]).some(department=>leadsDepartment(actor,department,store.teams));
  }

  private async visibleDispatchWarnings(teams:StoredTeam[],sourceDate:string,memberId?:string,includeMonth=false) {
    const days=await store.dispatchWarningDays(sourceDate,teams.map(team=>team.id));
    const teamMap=new Map(teams.map(team=>[team.id,team]));
    const members=new Map(store.members.filter(member=>(!memberId||member.id===memberId)&&isDispatchWarningMember(member))
      .map(member=>[member.id,member]));
    const eligibleRows=days.flatMap(day=>day.rows.flatMap(row=>{
      const team=teamMap.get(day.teamId),member=members.get(row.memberId);
      return team&&member&&member.teamId===team.id?[{team,member,row,checkedAt:day.checkedAt.toISOString()}]:[];
    }));
    const vacations=await this.dispatchVacations([...new Set(eligibleRows.map(({member})=>member.id))],sourceDate);
    const dates=dispatchCheckDates(sourceDate),rollingStart=shiftDate(sourceDate,-6),today=shanghaiDate();
    const targets=includeMonth?monthlyDispatchTargets(store.goals,sourceDate):undefined;
    const visible=eligibleRows.map(({team,member,row,checkedAt})=>{
      const {history,rollingEligible,monthCount,sourceEmployeeId,sourceBrand,...warning}=dispatchWarningWithSchedule({
        ...row,rollingEligible:row.rollingEligible??memberInPeriod(member,rollingStart,rollingStart),
      },dates,date=>vacations.some(item=>item.memberId===member.id&&item.startDate<=date&&item.endDate>=date));
      const monthTarget=targets?.get(member.id);
      const joinedDate=Number.isFinite(Date.parse(member.joinedAt))?beijingMemberDate(member.joinedAt):null;
      const tenure=joinedDate&&joinedDate<=today?newcomerStatus(member.joinedAt,today):null;
      return {...warning,name:member.name,teamId:team.id,teamName:team.name,brand:team.brand??'ZHENYAN',
        kinds:dispatchWarningsFor(warning),checkedAt,tenure,...(monthCount!=null&&monthTarget&&monthCount>=monthTarget
          ?{monthlyDispatchGoal:{actual:monthCount,target:monthTarget}}:{})};
    });
    const pending=visible.filter(row=>row.pending).length;
    const legacyPending=memberId?0:days.reduce((count,day)=>count+Math.max(0,day.pendingCount-day.rows.filter(row=>row.pending).length),0);
    return {days,rows:visible.filter(row=>row.kinds.length>0),pending:pending+legacyPending};
  }

  @Get('metrics/dispatch-warnings') async dispatchWarnings(@Headers('x-demo-user') id?:string,@Query('teamId') teamId?:string,
    @Query('brand') brand='ALL',@Query('departmentId') departmentId?:string,
    @Query('section') section='warnings',@Query('page') requestedPage='1',@Query('status') status='ALL') {
    if(!['ALL','ZHENYAN','YEMEI'].includes(brand))return {error:'INVALID_BRAND'};
    if(section!=='warnings'&&section!=='overtime')return {error:'INVALID_SECTION'};
    const overtimeFilter=overtimeFilters.find(value=>value===status);
    if(section==='overtime'&&status!=='ALL'&&!overtimeFilter)return {error:'INVALID_SCOPE'};
    const page=Number(requestedPage);
    if(!Number.isSafeInteger(page)||page<1||page>10_000)return {error:'INVALID_SCOPE'};
    const actor=accountUser(id);
    const today=shanghaiDate(),date=shiftDate(today,-1),startDate=shiftDate(date,-6);
    const overtime=(teams:StoredTeam[],memberId?:string)=>readDispatchOvertime(teams,store.members,today,page,memberId,
      (memberIds,endDate)=>store.memberVacations({memberIds,endDate}),
      scopes=>withCrmPriority('reference',()=>this.crm.facts('dispatch_goal',scopes)),
      scopes=>withCrmPriority('reference',()=>this.crm.dispatchQuality(scopes)),overtimeFilter);
    if(this.hasPersonalDispatchWarnings(actor)){
      if((teamId&&teamId!==actor.teamId)||brand!=='ALL'||departmentId)return {error:'OUTSIDE_SCOPE'};
      const teams=isDispatchWarningMember(actor)?teamsForActor(actor):[];
      if(section==='overtime')return {...await overtime(teams,actor.id),teams:[],departments:[]};
      const {days,rows,pending}=await this.visibleDispatchWarnings(teams,date,actor.id,true);
      return {date,startDate,rows,teams:[],pendingMembers:pending||teams.length>days.length?1:0,pendingTeams:0};
    }
    const departments=store.departments??[];
    const allowed=dispatchWarningScope(actor,store.teams,departments);
    const ownTeam=teamId&&actor.role==='MANAGER'&&actor.teamId===teamId&&!allowed.some(team=>team.id===teamId)
      ?store.teams.find(team=>team.id===teamId):undefined;
    const accessible=ownTeam?[...allowed,ownTeam]:allowed;
    const departmentById=new Map(departments.map(department=>[department.id,department]));
    const options=accessible.map(team=>{
      const teamBrand=team.brand??'ZHENYAN';
      const department=team!==ownTeam&&team.departmentId?departmentById.get(team.departmentId):undefined;
      return {id:team.id,name:team.name,brand:teamBrand,departmentId:department?.brand===teamBrand?department.id:null};
    });
    const brandOptions=options.filter(team=>brand==='ALL'||team.brand===brand);
    if((brand!=='ALL'&&!brandOptions.length)||(departmentId&&!brandOptions.some(team=>team.departmentId===departmentId))){
      return {error:'OUTSIDE_SCOPE'};
    }
    const selectedIds=new Set(brandOptions.filter(team=>(!departmentId||team.departmentId===departmentId)
      &&(!teamId||team.id===teamId)).map(team=>team.id));
    if(teamId&&!selectedIds.size)return {error:'OUTSIDE_SCOPE'};
    const teams=accessible.filter(team=>selectedIds.has(team.id));
    const departmentIds=new Set(options.map(team=>team.departmentId));
    const catalog={teams:options,
      departments:departments.filter(department=>departmentIds.has(department.id)).map(({id,name,brand})=>({id,name,brand}))};
    if(section==='overtime')return {...await overtime(teams),...catalog};
    const {days,rows,pending}=await this.visibleDispatchWarnings(teams,date,undefined,true);
    return {date,startDate,rows,...catalog,pendingMembers:pending,pendingTeams:teams.length-days.length};
  }

  private async dispatchWarningNotifications(actor:StoredMember) {
    const personal=this.hasPersonalDispatchWarnings(actor)&&isDispatchWarningMember(actor);
    const department=departmentAdminScope(actor,store.departments??[],store.teams);
    if(!department&&!personal&&actor.role!=='MANAGER'&&!isBrandScopedAdmin(actor))return [];
    const teams=department?store.teams.filter(team=>department.teamIds.has(team.id)):teamsForActor(actor);
    const date=shiftDate(shanghaiDate(),-1);
    const {rows}=await this.visibleDispatchWarnings(teams,date,personal?actor.id:undefined);
    if(personal)return rows.flatMap(row=>row.kinds.filter(kind=>kind!=='YESTERDAY').map(kind=>({
      id:`dispatch-warning:${date}:member:${actor.id}:${kind}`,kind:'DISPATCH_WARNING',createdAt:row.checkedAt,
      pending:true,status:'PENDING',title:dispatchWarningLabels[kind],
      detail:kind==='LOW_7'?`截至 ${date}，你近 7 天首次派单 ${row.sevenDayCount} 人。`:`截至 ${date}，你的每日派单目标已连续 ${row.missedDays} 天未完成。`,
      actionPath:`/dispatch-warnings?${new URLSearchParams({kind})}`,
    })));
    const notices=new Map<string,{teamId:string;teamName:string;kind:DispatchWarningKind;count:number;checkedAt:string}>();
    for(const row of rows){
      for(const kind of row.kinds){
        if(kind==='YESTERDAY')continue;
        const key=row.teamId+':'+kind;
        const notice=notices.get(key)??{teamId:row.teamId,teamName:row.teamName,kind,count:0,checkedAt:row.checkedAt};
        notice.count++;
        notices.set(key,notice);
      }
    }
    return [...notices.entries()].map(([key,notice])=>({
      id:`dispatch-warning:${date}:${key}`,kind:'DISPATCH_WARNING',createdAt:notice.checkedAt,
      pending:true,status:'PENDING',title:dispatchWarningLabels[notice.kind],
      detail:`${notice.teamName}有 ${notice.count} 人符合提醒条件 · ${date}`,
      actionPath:`/dispatch-warnings?${new URLSearchParams({teamId:notice.teamId,kind:notice.kind})}`,
    }));
  }

  @Patch('notifications/dispatch-warnings/view') async viewDispatchWarning(@Headers('x-demo-user') id:string|undefined,@Body() body:{id?:unknown}) {
    const actor=accountUser(id),notificationId=body?.id;
    if(typeof notificationId!=='string'||!notificationId.startsWith('dispatch-warning:')||notificationId.length>256)
      return {error:'INVALID_NOTIFICATION'};
    const visible=await this.dispatchWarningNotifications(actor);
    if(!visible.some(item=>item.id===notificationId))return {error:'NOT_FOUND'};
    await store.markDispatchWarningViewed(actor,notificationId);
    return {viewed:true};
  }

  @Get('notifications') async notifications(@Headers('x-demo-user') id?:string) {const actor=currentUser(id),items:any[]=[];if(actor.role==='OPERATOR'&&!actor.departmentAccess){const followUps=await store.managementFollowUps({memberId:actor.id});for(const item of followUps.filter(value=>value.status!=='GREEN')){const label=item.dimension==='ACCOUNT_COUNT'?'账号数量':item.dimension==='PRIVATE_MESSAGES'?'私信数量':'话术效果',unit=item.dimension==='SPEECH_QUALITY'?'%':item.dimension==='ACCOUNT_COUNT'?'个':'次';items.push({id:`follow-up-${item.id}`,kind:'MANAGEMENT_FOLLOW_UP',createdAt:item.updatedAt.toISOString(),pending:true,title:'新的管理跟进',detail:`${label}：${item.baselineValue}${unit} → ${item.targetValue}${unit}，请按组长约定完成行动。`,status:item.status,followUpId:item.id,actionPath:`/tasks?followUpId=${item.id}`});}}else{const requests=store.leaveRequests.filter(request=>isGlobalAdmin(actor)||canAdminTeam(actor,request.teamId));for(const request of requests.filter(value=>value.status==='PENDING')){const member=store.members.find(value=>value.id===request.memberId);items.push({id:`leave-${request.id}`,kind:'LEAVE_REQUEST',createdAt:request.submittedAt,pending:isTeamAdmin(actor),title:'离职审批',detail:`${member?.name??'成员'} 申请离职，离职日期 ${request.leaveDate}。`,status:request.status,leaveRequestId:request.id,memberName:member?.name??'已删除成员'});}if(actor.role==='MANAGER'&&actor.teamId){const followUps=await store.managementFollowUps({teamId:actor.teamId});for(const item of followUps.filter(value=>value.submissionStatus==='PENDING')){const member=store.members.find(value=>value.id===item.memberId);items.push({id:`follow-up-submission-${item.id}`,kind:'FOLLOW_UP_SUBMISSION',createdAt:item.submittedAt?.toISOString()??item.updatedAt.toISOString(),pending:true,title:'组员提交了跟进结果',detail:`${member?.name??'成员'} 已提交管理跟进结果，等待验收。`,status:item.status,followUpId:item.id,actionPath:'/follow-ups'});}}}
    try {
      const account=accountUser(id);
      const warnings=await this.dispatchWarningNotifications(account);
      if(warnings.length){
        const viewed=await store.viewedDispatchWarnings(account.id,warnings.map(item=>item.id)).catch(()=>{
          console.error('Dispatch warning receipts could not be read');
          return new Set<string>();
        });
        items.push(...warnings.filter(item=>!viewed.has(item.id)));
      }
    } catch {
      console.error('Dispatch warning inbox could not be read');
    }
    items.sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));
    return {items,pendingCount:items.filter(item=>item.pending).length};
  }
}
