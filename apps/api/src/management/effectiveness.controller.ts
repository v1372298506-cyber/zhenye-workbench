import { shanghaiDate, shanghaiMonth, shiftDate, shiftMonth, snapshotCacheMs } from "../report-period";
import { Controller, Get, Headers, Post, Query } from "@nestjs/common";
import { CrmGatewayClient, directCrmQueries } from "../crm-gateway";
import { withCrmPriority } from "../crm-priority";
import { newcomerStatus } from "../onboarding-lead-target";
import { brandForMember } from "../crm-brand-scope";
import { isGlobalAdmin } from "../access-scope";
import { factsReady, CRM_DATA_UNAVAILABLE } from "../metric-readiness";
import { currentUser, isBrandScopedAdmin, teamsForActor } from "../auth/request-access";
import { store } from "../platform/workbench-state";
import { mapWithCrmConcurrency } from "../crm-read-plan";
import { syncJoinedAt } from "../platform/request-actions";

@Controller('api')
export class EffectivenessController {
  constructor(private readonly crm: CrmGatewayClient) {}

  private readonly effectivenessCache = new Map<string,{expiresAt:number;value:any}>();

  @Get('metrics/effectiveness') async effectiveness(@Headers('x-demo-user') id?:string,@Query('month') month=shanghaiMonth(),@Query('date') date=shanghaiDate()) {
    return this.calculateEffectiveness(id,month,date,false);
  }

  private async calculateEffectiveness(id:string|undefined,month:string,date:string,persist:boolean) {
    const actor=currentUser(id),cacheKey=`${actor.role}:${actor.teamId??'ALL'}:${month}:${date}`,cached=this.effectivenessCache.get(cacheKey);if(!persist&&!directCrmQueries()&&cached&&cached.expiresAt>Date.now())return cached.value;
    const scopedTeams=isGlobalAdmin(actor)?store.teams:isBrandScopedAdmin(actor)?teamsForActor(actor):store.teams.filter((team)=>team.id===actor.teamId);
    const monthStart=new Date(`${month}-01T00:00:00+08:00`).getTime();const monthEnd=new Date(`${shiftMonth(month,1)}-01T00:00:00+08:00`).getTime();
    const reportingEnd=month===date.slice(0,7)?shiftDate(date,-1):shiftDate(shiftMonth(month,1)+'-01',-1),periodCacheMs=snapshotCacheMs(reportingEnd);
    // On the first day the month-to-yesterday interval has no dates. Never
    // send an inverted range or substitute fabricated CRM values.
    if(reportingEnd<`${month}-01`)return {...CRM_DATA_UNAVAILABLE,message:'本月截至昨日尚无完整自然日，经营分析将在有可统计日期后读取。'};
    if(persist)await syncJoinedAt(this.crm, store.members.filter((member)=>member.active&&scopedTeams.some((team)=>team.id===member.teamId)));
    const plannedTeams=scopedTeams.map(team=>({team,members:store.members.filter(member=>member.active&&member.teamId===team.id&&member.role!=='SUPER_ADMIN')}));
    const plannedOperators=plannedTeams.flatMap(({members})=>members.filter(member=>member.role==='OPERATOR'));
    const allMetrics=await this.crm.facts('performance',plannedOperators.flatMap(member=>{const brand=brandForMember(store.teams,member),crmEmployeeIds=member.crmEmployeeId?[member.crmEmployeeId]:[];return [{startDate:`${month}-01`,endDate:reportingEnd,brand,crmEmployeeIds,bindingRequired:true},{date,brand,crmEmployeeIds,bindingRequired:true}];}),1);
    const metricsByMember=new Map(plannedOperators.map((member,index)=>[member.id,{period:allMetrics[index*2],today:allMetrics[index*2+1]}]));
    const fields=['valid_leads','dispatch_customers','gmv'];
    const readyTeams=plannedTeams.filter(({members})=>members.filter(member=>member.role==='OPERATOR').every(member=>{const facts=metricsByMember.get(member.id);return !!facts?.period&&!!facts.today&&factsReady([facts.period,facts.today],fields);}));
    // Interactive views remain all-or-nothing. Background snapshots may save
    // only complete teams, without inventing facts for an unavailable team.
    if(readyTeams.length!==plannedTeams.length&&!persist)return CRM_DATA_UNAVAILABLE;
    if(!readyTeams.length&&plannedTeams.length)return CRM_DATA_UNAVAILABLE;
    const teams=await mapWithCrmConcurrency(readyTeams,async({team,members})=>{
      const operators=members.filter((member)=>member.role==='OPERATOR');const manager=members.find((member)=>member.role==='MANAGER');
      const memberMetrics=operators.map(member=>({member,...metricsByMember.get(member.id)!}));
      const average=(key:string)=>memberMetrics.length?memberMetrics.reduce((sum,item)=>sum+Number(item.period.values[key]??0),0)/memberMetrics.length:0;const benchmarks={validLeads:average('valid_leads'),dispatchCustomers:average('dispatch_customers'),gmv:average('gmv')};
      const rows=memberMetrics.map(({member,period,today})=>{const ratios=[['valid_leads',benchmarks.validLeads],['dispatch_customers',benchmarks.dispatchCustomers],['gmv',benchmarks.gmv]].map(([key,benchmark])=>Number(benchmark)?Number(period.values[String(key)]??0)/Number(benchmark):1);const averageScore=Math.round(ratios.reduce((sum,value)=>sum+Math.min(1.2,value),0)/ratios.length*100);const newcomer=newcomerStatus(member.joinedAt,date),daysInRole=newcomer.dayNumber;const learningDone=store.learningProgress.filter((item)=>item.userId===member.id).length;const availableLearning=store.learningModules.filter((item)=>item.enabled&&(!item.teamIds.length||(item.teamIds as string[]).includes(team.id))).length;const learningRate=availableLearning?Math.round(learningDone/availableLearning*100):100;const openTasks=store.tasks.filter((task)=>task.assigneeId===member.id&&task.status!=='DONE').length;const status=averageScore>=100?'AVERAGE_REACHED':averageScore>=80?'NEAR_AVERAGE':'BELOW_AVERAGE';const syncStatus=period.syncStatus==='SUCCESS'&&today.syncStatus==='SUCCESS'?'SUCCESS':'STALE';return {memberId:member.id,name:member.name,joinedAt:member.joinedAt,daysInRole,newcomer,stage:daysInRole<=7?'首周上手':daysInRole<=30?'试用成长':'稳定提升',status,averageScore,learningRate,openTasks,syncStatus,values:{validLeads:Number(period.values.valid_leads??0),dispatchCustomers:Number(period.values.dispatch_customers??0),gmv:Number(period.values.gmv??0)},today:{validLeads:Number(today.values.valid_leads??0),dispatchCustomers:Number(today.values.dispatch_customers??0),gmv:Number(today.values.gmv??0)}};});
      const dailyGoalUsers=new Set(store.dailyGoals.filter((goal)=>goal.metricCode==='first_dispatch_customers'&&(goal.date===date||goal.date==='LONG_TERM')&&operators.some((member)=>member.id===goal.userId)).map((goal)=>goal.userId));const goalCoverage=operators.length?Math.round(dailyGoalUsers.size/operators.length*100):100;const issues=rows.filter((row)=>row.status==='BELOW_AVERAGE');const monthTasks=store.tasks.filter((task)=>task.teamId===team.id&&new Date(task.dueAt).getTime()>=monthStart&&new Date(task.dueAt).getTime()<monthEnd);const intervened=new Set(monthTasks.map((task)=>task.assigneeId));const interventionCoverage=issues.length?Math.round(issues.filter((row)=>intervened.has(row.memberId)).length/issues.length*100):100;const taskClosure=monthTasks.length?Math.round(monthTasks.filter((task)=>task.status==='DONE').length/monthTasks.length*100):100;const managementScore=Math.round((goalCoverage+interventionCoverage+taskClosure)/3);return {teamId:team.id,teamName:team.name,managerId:manager?.id??null,managerName:manager?.name??'暂未设置',benchmarks,memberCount:operators.length,newcomerCount:rows.filter((row)=>row.daysInRole<=30).length,reachedCount:rows.filter((row)=>row.status==='AVERAGE_REACHED').length,atRiskCount:issues.length,management:{score:managementScore,goalCoverage,interventionCoverage,taskClosure},members:rows};
    },2);
    const canSnapshot=persist&&teams.length>0&&date===shanghaiDate()&&month===date.slice(0,7)&&teams.every((team)=>team.members.every((member)=>member.syncStatus==='SUCCESS'));
    if(canSnapshot){const snapshots=teams.flatMap((team)=>[{id:`${date}:${team.teamId}:TEAM`,date,kind:'TEAM',teamId:team.teamId,memberId:null,validLeads:0,dispatchCustomers:0,gmv:0,benchmarkValidLeads:team.benchmarks.validLeads,benchmarkDispatchCustomers:team.benchmarks.dispatchCustomers,benchmarkGmv:team.benchmarks.gmv,averageScore:0,status:team.management.score>=80?'HEALTHY':'ATTENTION',learningRate:0,openTasks:0,managementScore:team.management.score,goalCoverage:team.management.goalCoverage,interventionCoverage:team.management.interventionCoverage,taskClosure:team.management.taskClosure,syncStatus:'SUCCESS'},...team.members.map((member)=>({id:`${date}:${team.teamId}:${member.memberId}`,date,kind:'MEMBER',teamId:team.teamId,memberId:member.memberId,validLeads:member.values.validLeads,dispatchCustomers:member.values.dispatchCustomers,gmv:member.values.gmv,benchmarkValidLeads:team.benchmarks.validLeads,benchmarkDispatchCustomers:team.benchmarks.dispatchCustomers,benchmarkGmv:team.benchmarks.gmv,averageScore:member.averageScore,status:member.status,learningRate:member.learningRate,openTasks:member.openTasks,managementScore:null,goalCoverage:null,interventionCoverage:null,taskClosure:null,syncStatus:'SUCCESS'}))]);await store.upsertEffectivenessSnapshots(snapshots);}
    const memberIds=teams.flatMap((team)=>team.members.map((member)=>member.memberId));const joinedDates=teams.flatMap((team)=>team.members.map((member)=>member.joinedAt.slice(0,10)));const history=await store.effectivenessHistory({teamIds:teams.map((team)=>team.teamId),memberIds,startDate:joinedDates.sort()[0]??shiftDate(date,-29),endDate:date});
    const consecutiveBelow=(items:any[])=>{let count=0,expected=date;for(const item of [...items].sort((a,b)=>b.date.localeCompare(a.date))){if(item.date!==expected||item.status!=='BELOW_AVERAGE')break;count++;expected=shiftDate(expected,-1);}return count;};
    for(const team of teams){const teamHistory=history.filter((item)=>item.kind==='TEAM'&&item.teamId===team.teamId);Object.assign(team,{trend:teamHistory.filter((item)=>item.date>=shiftDate(date,-29)).map((item)=>({date:item.date,managementScore:item.managementScore??0,goalCoverage:item.goalCoverage??0,interventionCoverage:item.interventionCoverage??0,taskClosure:item.taskClosure??0}))});for(const member of team.members){const memberHistory=history.filter((item)=>item.kind==='MEMBER'&&item.memberId===member.memberId);const firstReached=memberHistory.find((item)=>item.status==='AVERAGE_REACHED');Object.assign(member,{firstReachedAt:firstReached?.date??null,daysToAverage:firstReached?Math.max(1,Math.floor((new Date(`${firstReached.date}T23:59:59+08:00`).getTime()-new Date(member.joinedAt).getTime())/86_400_000)+1):null,consecutiveBelowDays:consecutiveBelow(memberHistory),trend:memberHistory.filter((item)=>item.date>=shiftDate(date,-29)).map((item)=>({date:item.date,averageScore:item.averageScore,status:item.status,validLeads:item.validLeads,dispatchCustomers:item.dispatchCustomers,gmv:item.gmv}))});}}
    teams.sort((a,b)=>b.management.score-a.management.score||b.reachedCount-a.reachedCount);if(actor.role==='OPERATOR')for(const team of teams)team.members=team.members.filter((member)=>member.memberId===actor.id);const result={month,date,snapshotSaved:canSnapshot&&readyTeams.length===plannedTeams.length,...(persist&&readyTeams.length!==plannedTeams.length?{snapshotPartialSaved:canSnapshot,incompleteTeamCount:plannedTeams.length-readyTeams.length}:{}),teams};if(!persist&&!directCrmQueries())this.effectivenessCache.set(cacheKey,{value:result,expiresAt:Date.now()+86_400_000});return result;
  }

  @Post('internal/effectiveness-snapshot') async effectivenessSnapshot(@Headers('x-internal-token') token?:string) {if(!token||token!==process.env.SESSION_SECRET)return {error:'FORBIDDEN'};const admin=store.members.find((member)=>member.active&&member.role==='SUPER_ADMIN');if(!admin)return {error:'SUPER_ADMIN_REQUIRED'};return withCrmPriority('background',()=>this.calculateEffectiveness(admin.id,shanghaiMonth(),shanghaiDate(),true));}
}
