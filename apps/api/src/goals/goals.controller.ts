import { canReadGoal, canWriteGoal } from "../goal-access";
import { shanghaiDate, shanghaiMonth, shiftDate } from "../report-period";
import { Body, Controller, Delete, Get, Headers, Param, Patch, Post, Query } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { type StoredMember } from "../store";
import { onboardingDispatchTarget, dailyDispatchGoal } from "../onboarding-lead-target";
import { isAdmin, isGlobalAdmin } from "../access-scope";
import { canAccessMemberScope, canAccessTeamScope, canManage, canReadDepartmentMember, currentUser, isBrandScopedAdmin, isOperatingDepartment, isTeamAdmin } from "../auth/request-access";
import { store } from "../platform/workbench-state";
import { audit } from "../platform/request-actions";

@Controller('api')
export class GoalsController {
  @Post('admin/metric-definitions') async createMetric(@Headers('x-demo-user') id: string | undefined, @Body() body: any) {
    if (currentUser(id).role !== 'SUPER_ADMIN') return { error: 'FORBIDDEN' };
    if (store.metrics.some((item) => item.code === body.code)) return { error: 'DUPLICATE_CODE' };
    const metric = { id: `metric-${Date.now()}`, code: String(body.code), name: String(body.name), unit: String(body.unit), crmField: body.crmField ?? null, enabled: body.enabled !== false };
    store.metrics.push(metric); await store.save(); await audit(id,'METRIC_CREATE','METRIC',metric.id,{code:metric.code,name:metric.name}); return metric;
  }

  @Patch('admin/metric-definitions/:id') async updateMetric(@Headers('x-demo-user') id: string | undefined, @Param('id') metricId: string, @Body() body: any) {
    if (currentUser(id).role !== 'SUPER_ADMIN') return { error: 'FORBIDDEN' };
    const metric = store.metrics.find((item) => item.id === metricId); if (!metric) return { error: 'NOT_FOUND' };
    Object.assign(metric, { ...body, id: metric.id, code: metric.code }); await store.save(); await audit(id,'METRIC_UPDATE','METRIC',metric.id,{code:metric.code,name:metric.name,enabled:metric.enabled}); return metric;
  }

  @Post('admin/goals') async createGoal(@Headers('x-demo-user') id: string | undefined, @Body() body: any) {
    const actor=currentUser(id);
    if (actor.role === 'OPERATOR'&&!actor.departmentAccess) return { error: 'FORBIDDEN' };
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(body.month))) return {error:'INVALID_MONTH'};
    const scope=body.scope === 'TEAM' ? 'TEAM' : 'USER';
    if(scope==='TEAM'&&!isTeamAdmin(actor))return {error:'TEAM_GOAL_ADMIN_REQUIRED',message:'小组月目标由授权范围内的超管设置。'};
    const targetIds:string[]=Array.isArray(body.targetIds) ? body.targetIds.map(String) : [String(scope==='TEAM'?body.teamId:body.userId)].filter(Boolean);
    const metricTargets:Array<{metricCode:string;target:number}>=Array.isArray(body.metricTargets) ? body.metricTargets : [{metricCode:String(body.metricCode),target:Number(body.target)}];
    if (!targetIds.length || !metricTargets.length || metricTargets.some((item)=>!['first_dispatch_customers','gmv'].includes(item.metricCode)||!Number.isFinite(Number(item.target))||Number(item.target)<0||item.metricCode==='first_dispatch_customers'&&!Number.isSafeInteger(Number(item.target)))) return { error:'INVALID_GOAL_BATCH' };
    const allowedIds=new Set(scope==='TEAM'?store.teams.map((team)=>team.id):store.members.filter((member)=>member.active).map((member)=>member.id));
    if (targetIds.some((targetId)=>!allowedIds.has(targetId))) return { error:'INVALID_GOAL_TARGET' };
    if(targetIds.some(targetId=>!canWriteGoal(actor,scope,targetId,store.members,store.teams)))return {error:'OUTSIDE_SCOPE'};
    const results:any[]=[];
    for (const targetId of targetIds) for (const item of metricTargets) {
      const existing=store.goals.find((goal)=>goal.month===String(body.month)&&goal.scope===scope&&goal.metricCode===item.metricCode&&(scope==='TEAM'?goal.teamId===targetId:goal.userId===targetId));
      if (existing) { existing.target=Number(item.target); results.push(existing); continue; }
      const goal:any = { id: `goal-${Date.now()}-${results.length}`, month: String(body.month), scope, teamId: scope === 'TEAM' ? targetId : null, userId: scope === 'USER' ? targetId : null, metricCode: String(item.metricCode), target: Number(item.target) };
      store.goals.push(goal); results.push(goal);
    }
    await store.save(); await audit(id,'GOAL_BATCH_SAVE','GOAL',undefined,{month:String(body.month),scope,count:results.length}); return { created:results.length, goals:results };
  }

  @Patch('admin/goals/:id') async updateGoal(@Headers('x-demo-user') id: string | undefined, @Param('id') goalId: string, @Body() body: any) {
    const actor=currentUser(id);if (!isTeamAdmin(actor)) return { error: 'FORBIDDEN' };
    const goal = store.goals.find((item) => item.id === goalId); if (!goal) return { error: 'NOT_FOUND' };
    if(!canWriteGoal(actor,goal.scope,goal.scope==='TEAM'?goal.teamId:goal.userId,store.members,store.teams))return {error:'OUTSIDE_SCOPE'};
    if((['scope','teamId','userId'] as const).some(key=>body[key]!==undefined&&body[key]!==goal[key]))return {error:'GOAL_OWNER_IMMUTABLE'};
    if(!['first_dispatch_customers','gmv'].includes(goal.metricCode)||body.metricCode!==undefined&&body.metricCode!==goal.metricCode)return {error:'HISTORICAL_GOAL_READ_ONLY'};
    const month=body.month===undefined?goal.month:String(body.month);
    const target=body.target===undefined?goal.target:Number(body.target);
    if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))return {error:'INVALID_MONTH'};
    if(!Number.isFinite(target)||target<0||goal.metricCode==='first_dispatch_customers'&&!Number.isSafeInteger(target))return {error:'INVALID_GOAL_BATCH'};
    Object.assign(goal,{month,target}); await store.save(); await audit(id,'GOAL_UPDATE','GOAL',goal.id,{month,target,metricCode:goal.metricCode}); return goal;
  }

  @Delete('admin/goals/:id') async deleteGoal(@Headers('x-demo-user') id:string|undefined,@Param('id') goalId:string) {
    const actor=currentUser(id);if (!isTeamAdmin(actor)) return { error:'FORBIDDEN' };
    const index=store.goals.findIndex((goal)=>goal.id===goalId); if(index<0)return { error:'NOT_FOUND' };
    const goal=store.goals[index];
    if(!['first_dispatch_customers','gmv'].includes(goal.metricCode))return {error:'HISTORICAL_GOAL_READ_ONLY'};
    if(!canWriteGoal(actor,goal.scope,goal.scope==='TEAM'?goal.teamId:goal.userId,store.members,store.teams))return {error:'OUTSIDE_SCOPE'};
    store.goals.splice(index,1); await store.save(); await audit(id,'GOAL_DELETE','GOAL',goalId,{month:goal.month,metricCode:goal.metricCode,target:goal.target}); return { success:true };
  }

  @Get('metric-definitions') metricDefinitions() { const metrics=store.metrics.filter((m)=>m.enabled);return metrics.some(m=>m.code==='first_dispatch_customers')?metrics:[...metrics,{id:'first-dispatch-goal',code:'first_dispatch_customers',name:'派单客资',unit:'人',crmField:'first_dispatch_customers',enabled:true}]; }

  @Get('goals') listGoals(@Headers('x-demo-user') id?: string, @Query('month') month = shanghaiMonth()) {
    const user = currentUser(id);
    const scopeActor=isOperatingDepartment(user)?user:{...user,departmentAccess:undefined};
    return store.goals.filter((g) => (month === 'all' || g.month === month) && canReadGoal(scopeActor, g, store.members) && (!isBrandScopedAdmin(user)||(g.scope==='TEAM'?canAccessTeamScope(user,g.teamId):canAccessMemberScope(user,store.members.find(member=>member.id===g.userId)))));
  }

  @Get('daily-goals') listDailyGoals(@Headers('x-demo-user') id?:string,@Query('date') date=shanghaiDate()) {
    const user=currentUser(id);const department=isOperatingDepartment(user);
    const visibleMember=(member:StoredMember|undefined)=>!!member&&(department?canReadDepartmentMember(user,member):
      isGlobalAdmin(user)||isBrandScopedAdmin(user)&&canAccessMemberScope(user,member)||member.id===user.id||(user.role==='MANAGER'&&member.teamId===user.teamId));
    const allowed=(goal:any)=>isGlobalAdmin(user)||goal.userId===user.id||visibleMember(store.members.find(member=>member.id===goal.userId));
    if(date==='all')return store.dailyGoals.filter(allowed);
    const members=store.members.filter((member)=>member.active&&member.employmentStatus!=='LEFT'&&member.role!=='SUPER_ADMIN'&&visibleMember(member));
    return members.map((member)=>{const manual=dailyDispatchGoal(store.dailyGoals,member.id,date),onboarding=onboardingDispatchTarget(member.joinedAt,date),manualTarget=Number(manual?.target??0);if(manual&&manualTarget>=onboarding.target)return {...manual,source:'MANUAL',onboardingTarget:onboarding.target,onboardingStage:onboarding.stage,onboardingDay:onboarding.dayNumber};return {id:`onboarding-${date}-${member.id}`,date,userId:member.id,target:onboarding.target,creatorId:'SYSTEM',createdAt:member.joinedAt,metricCode:'first_dispatch_customers',source:'ONBOARDING',onboardingTarget:onboarding.target,onboardingStage:onboarding.stage,onboardingDay:onboarding.dayNumber};});
  }

  @Post('daily-goals/batch') async setDailyGoals(@Headers('x-demo-user') id:string|undefined,@Body() body:any) {
    const actor=currentUser(id);if(!canManage(actor.role)&&!actor.departmentAccess)return {error:'FORBIDDEN'};const requestedDate=String(body.date??'');const startDate=String(body.startDate??requestedDate??shanghaiDate());const endDate=String(body.endDate??startDate);const target=Number(body.target);const targetIds:string[]=Array.isArray(body.targetIds)?body.targetIds.map(String):[];
    const isLongTerm=requestedDate==='LONG_TERM';const dates=isLongTerm?['LONG_TERM']:[] as string[];
    if(!isLongTerm){if(!/^\d{4}-\d{2}-\d{2}$/.test(startDate)||!/^\d{4}-\d{2}-\d{2}$/.test(endDate)||startDate>endDate||shiftDate(startDate,30)<endDate)return {error:'INVALID_DAILY_GOAL_RANGE'};for(let date=startDate;date<=endDate;date=shiftDate(date,1))dates.push(date);}
    if(!Number.isSafeInteger(target)||target<0||!targetIds.length)return {error:'INVALID_DAILY_GOAL'};
    const allowed=store.members.filter((member)=>member.active&&member.role!=='SUPER_ADMIN'&&(actor.departmentAccess?canReadDepartmentMember(actor,member):isGlobalAdmin(actor)||isBrandScopedAdmin(actor)&&canAccessMemberScope(actor,member)||member.teamId===actor.teamId));if(targetIds.some((targetId)=>!allowed.some((member)=>member.id===targetId)))return {error:'OUTSIDE_TEAM'};
    if(!isLongTerm&&dates.some((date)=>targetIds.some((targetId)=>target<onboardingDispatchTarget(allowed.find((member)=>member.id===targetId)!.joinedAt,date).target)))return {error:'BELOW_ONBOARDING_REQUIREMENT'};
    const results:any[]=[];for(const date of dates)for(const targetId of targetIds){const existing=dailyDispatchGoal(store.dailyGoals,targetId,date)?.date===date?dailyDispatchGoal(store.dailyGoals,targetId,date):undefined;if(existing){existing.target=target;existing.creatorId=actor.id;results.push(existing);}else{const goal:any={id:`daily-${Date.now()}-${results.length}`,date,userId:targetId,metricCode:'first_dispatch_customers',target,creatorId:actor.id,createdAt:new Date().toISOString()};store.dailyGoals.push(goal);results.push(goal);}}
    await store.save();await audit(id,'DAILY_GOAL_BATCH_SAVE','DAILY_GOAL',undefined,{startDate:isLongTerm?'LONG_TERM':startDate,endDate:isLongTerm?'LONG_TERM':endDate,target,memberCount:targetIds.length,dateCount:dates.length,count:results.length});return {saved:results.length,dates:dates.length,goals:results};
  }

  @Delete('daily-goals/:id') async deleteDailyGoal(@Headers('x-demo-user') id:string|undefined,@Param('id') goalId:string) {
    const actor=currentUser(id);if(!canManage(actor.role)&&!actor.departmentAccess)return {error:'FORBIDDEN'};const index=store.dailyGoals.findIndex((goal)=>goal.id===goalId);if(index<0)return {error:'NOT_FOUND'};const goal=store.dailyGoals[index];const member=store.members.find((item)=>item.id===goal.userId);if(!actor.departmentAccess&&actor.role==='MANAGER'&&member?.teamId!==actor.teamId)return {error:'OUTSIDE_TEAM'};if(actor.departmentAccess?!canReadDepartmentMember(actor,member):isBrandScopedAdmin(actor)&&!canAccessMemberScope(actor,member))return {error:'OUTSIDE_SCOPE'};store.dailyGoals.splice(index,1);await store.save();await audit(id,'DAILY_GOAL_DELETE','DAILY_GOAL',goalId,{date:goal.date,userId:goal.userId,target:goal.target});return {success:true};
  }

  @Get('admin/brand-goals') brandGoals(@Headers('x-demo-user') id:string|undefined,@Query('month') month=shanghaiMonth(),@Query('brand') brand='ALL') {
    const actor=currentUser(id);if(!isAdmin(actor))return {error:'FORBIDDEN'};const scopedBrand=isBrandScopedAdmin(actor)?(actor.role==='ZHENYAN_ADMIN'?'ZHENYAN':'YEMEI'):brand;if(isBrandScopedAdmin(actor)&&brand!==scopedBrand)return {error:'OUTSIDE_SCOPE'};return store.brandGoals.filter((goal)=>goal.month===month&&goal.brand===scopedBrand);
  }

  @Post('admin/brand-goals/batch') async saveBrandGoals(@Headers('x-demo-user') id:string|undefined,@Body() body:any) {
    const actor=currentUser(id);if(!isAdmin(actor))return {error:'FORBIDDEN'};const month=String(body.month??'');const brand=String(body.brand??'');const goals=Array.isArray(body.goals)?body.goals:[];
    if(isBrandScopedAdmin(actor)&&brand!==(actor.role==='ZHENYAN_ADMIN'?'ZHENYAN':'YEMEI'))return {error:'OUTSIDE_SCOPE'};
    if(!/^\d{4}-\d{2}$/.test(month)||!['ALL','ZHENYAN','YEMEI'].includes(brand)||!goals.length)return {error:'INVALID_BRAND_GOALS'};
    const allowed=new Set(['first_dispatch_customers','gmv']);const normalized=goals.map((goal:any)=>({metricCode:String(goal.metricCode),target:Number(goal.target)}));if(normalized.some((goal:any)=>!allowed.has(goal.metricCode)||!Number.isFinite(goal.target)||goal.target<0))return {error:'INVALID_BRAND_GOALS'};
    const results=[];for(const input of normalized){const existing=store.brandGoals.find((goal)=>goal.month===month&&goal.brand===brand&&goal.metricCode===input.metricCode);if(existing){existing.target=input.target;results.push(existing);}else{const goal={id:randomUUID(),month,brand,metricCode:input.metricCode,target:input.target};store.brandGoals.push(goal);results.push(goal);}}
    await store.save();await audit(id,'BRAND_GOAL_BATCH_SAVE','BRAND_GOAL',undefined,{month,brand,count:results.length});return {saved:results.length,goals:results};
  }
}
