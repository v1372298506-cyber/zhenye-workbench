import { shanghaiMonth } from "../report-period";
import { Body, Controller, Delete, Get, Headers, Param, Patch, Post } from "@nestjs/common";
import { CrmGatewayClient } from "../crm-gateway";
import { brandForMember } from "../crm-brand-scope";
import { isGlobalAdmin } from "../access-scope";
import { accountUser, canAccessMemberScope, canAccessTeamScope, canManage, currentUser, isBrandScopedAdmin } from "../auth/request-access";
import { store } from "../platform/workbench-state";
import { audit } from "../platform/request-actions";

@Controller('api')
export class TasksController {
  constructor(private readonly crm: CrmGatewayClient) {}

  @Get('tasks') listTasks(@Headers('x-demo-user') id?: string) {
    const user = currentUser(id);
    if (isGlobalAdmin(user)) return store.tasks;
    if (isBrandScopedAdmin(user)) return store.tasks.filter((task)=>canAccessTeamScope(user,task.teamId));
    if (user.role === 'MANAGER') return store.tasks.filter((task) => task.teamId === user.teamId || task.assigneeId === user.id);
    return store.tasks.filter((task) => task.assigneeId === user.id);
  }

  @Post('tasks') async createTask(@Headers('x-demo-user') id: string | undefined, @Body() body: any) {
    const user = currentUser(id);
    if (!canManage(user.role)) return { error: 'FORBIDDEN' };
    const assignee = accountUser(body.assigneeId);
    if (user.role === 'MANAGER' && assignee.teamId !== user.teamId) return { error: 'OUTSIDE_TEAM' };
    if(isBrandScopedAdmin(user)&&!canAccessMemberScope(user,assignee))return {error:'OUTSIDE_SCOPE'};
    const followUpId=body.followUpId?String(body.followUpId):undefined;if(followUpId){const followUp=(await store.managementFollowUps({teamId:assignee.teamId??undefined})).find((item)=>item.id===followUpId&&item.memberId===assignee.id&&item.status!=='GREEN');if(!followUp)return {error:'INVALID_FOLLOW_UP'};}
    const diagnosisType=body.diagnosisType?String(body.diagnosisType):undefined;const metricByIssue:Record<string,string>={'获客量不足':'total_customers','有效率偏低':'valid_leads','派单率偏低':'dispatch_customers'};const baselineMetric=diagnosisType?metricByIssue[diagnosisType]:undefined;const baselineSummary=baselineMetric?await this.crm.summary({month:shanghaiMonth(),brand:brandForMember(store.teams,assignee),crmEmployeeIds:assignee.crmEmployeeId?[assignee.crmEmployeeId]:[],bindingRequired:true},1):undefined;
    const task = { id: `t${Date.now()}`, title: body.title, description: body.description ?? '', assigneeId: assignee.id, creatorId: user.id, teamId: assignee.teamId, dueAt: body.dueAt, requiresApproval: !!body.requiresApproval, status: 'TODO' as const,followUpId,diagnosisType,baselineMetric,baselineValue:baselineMetric?Number(baselineSummary?.values[baselineMetric]??0):undefined,baselineAt:baselineMetric?new Date().toISOString():undefined };
    store.tasks.push(task); await store.save(); await audit(id,'TASK_CREATE','TASK',task.id,{title:task.title,assigneeId:task.assigneeId,requiresApproval:task.requiresApproval});
    return task;
  }

  @Patch('tasks/:id') async updateTask(@Headers('x-demo-user') id:string|undefined,@Param('id') taskId:string,@Body() body:any) {const actor=currentUser(id);const task=store.tasks.find((item)=>item.id===taskId);if(!task)return {error:'NOT_FOUND'};if(actor.role==='OPERATOR'||(actor.role==='MANAGER'&&task.teamId!==actor.teamId)||isBrandScopedAdmin(actor)&&!canAccessTeamScope(actor,task.teamId))return {error:'FORBIDDEN'};if(task.status==='DONE')return {error:'TASK_ALREADY_DONE'};const assignee=body.assigneeId?store.members.find((member)=>member.id===String(body.assigneeId)):undefined;if(assignee&&actor.role==='MANAGER'&&assignee.teamId!==actor.teamId)return {error:'OUTSIDE_TEAM'};if(assignee&&isBrandScopedAdmin(actor)&&!canAccessMemberScope(actor,assignee))return {error:'OUTSIDE_SCOPE'};Object.assign(task,{title:body.title??task.title,description:body.description??task.description,assigneeId:assignee?.id??task.assigneeId,teamId:assignee?.teamId??task.teamId,dueAt:body.dueAt??task.dueAt,requiresApproval:body.requiresApproval??task.requiresApproval});await store.save();await audit(id,'TASK_UPDATE','TASK',taskId,{title:task.title});return task;}

  @Delete('tasks/:id') async deleteTask(@Headers('x-demo-user') id:string|undefined,@Param('id') taskId:string) {const actor=currentUser(id);const index=store.tasks.findIndex((item)=>item.id===taskId);if(index<0)return {error:'NOT_FOUND'};const task=store.tasks[index];if(actor.role==='OPERATOR'||(actor.role==='MANAGER'&&task.teamId!==actor.teamId)||isBrandScopedAdmin(actor)&&!canAccessTeamScope(actor,task.teamId))return {error:'FORBIDDEN'};store.tasks.splice(index,1);await store.save();await audit(id,'TASK_DELETE','TASK',taskId,{title:task.title});return {success:true};}

  @Patch('tasks/:id/submit') async submit(@Param('id') taskId: string, @Headers('x-demo-user') id?: string) {
    const user = currentUser(id); const task = store.tasks.find((t) => t.id === taskId);
    if (!task || task.assigneeId !== user.id) return { error: 'FORBIDDEN' };
    task.status = task.requiresApproval ? 'SUBMITTED' : 'DONE'; task.submittedAt = new Date().toISOString();
    if (!task.requiresApproval) task.completedAt = task.submittedAt;
    await store.save(); await audit(id,'TASK_SUBMIT','TASK',task.id,{status:task.status});
    return task;
  }

  @Patch('tasks/:id/approve') async approve(@Param('id') taskId: string, @Headers('x-demo-user') id?: string) {
    const user = currentUser(id); const task = store.tasks.find((t) => t.id === taskId);
    if (!task || !canManage(user.role) || (user.role === 'MANAGER' && task.teamId !== user.teamId) || isBrandScopedAdmin(user)&&!canAccessTeamScope(user,task.teamId)) return { error: 'FORBIDDEN' };
    task.status = 'DONE'; task.completedAt = new Date().toISOString(); await store.save(); await audit(id,'TASK_APPROVE','TASK',task.id,{assigneeId:task.assigneeId}); return task;
  }

  @Patch('tasks/:id/reject') async reject(@Param('id') taskId:string,@Headers('x-demo-user') id?:string) {const actor=currentUser(id);const task=store.tasks.find((item)=>item.id===taskId);if(!task||!canManage(actor.role)||(actor.role==='MANAGER'&&task.teamId!==actor.teamId)||isBrandScopedAdmin(actor)&&!canAccessTeamScope(actor,task.teamId))return {error:'FORBIDDEN'};if(task.status!=='SUBMITTED')return {error:'NOT_SUBMITTED'};task.status='REJECTED';await store.save();await audit(id,'TASK_REJECT','TASK',task.id,{assigneeId:task.assigneeId});return task;}
}
