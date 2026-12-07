import { Body, Controller, Delete, Get, Headers, Param, Patch, Post } from "@nestjs/common";
import { canAccessTeamScope, canManage, currentUser, isBrandScopedAdmin } from "../auth/request-access";
import { store } from "../platform/workbench-state";
import { audit } from "../platform/request-actions";

@Controller('api')
export class LearningController {
  @Get('battle-steps') battleSteps(@Headers('x-demo-user') id?:string) {
    const user=currentUser(id);return store.battleSteps.filter((step)=>step.enabled&&(!step.teamIds.length||!!user.teamId&&(step.teamIds as string[]).includes(user.teamId))).sort((a,b)=>a.sort-b.sort);
  }

  @Get('admin/battle-steps') adminBattleSteps(@Headers('x-demo-user') id?:string) { return currentUser(id).role==='SUPER_ADMIN'?[...store.battleSteps].sort((a,b)=>a.sort-b.sort):{error:'FORBIDDEN'}; }

  @Post('admin/battle-steps') async createBattleStep(@Headers('x-demo-user') id:string|undefined,@Body() body:any) {
    if(currentUser(id).role!=='SUPER_ADMIN')return {error:'FORBIDDEN'};
    const step={id:`battle-${Date.now()}`,title:String(body.title??'').trim(),description:String(body.description??'').trim(),completionType:String(body.completionType??'METRIC'),metricCode:body.metricCode??null,threshold:Number(body.threshold??1),actionType:String(body.actionType??'NONE'),appId:body.appId??null,teamIds:body.teamIds??[],sort:Number(body.sort??store.battleSteps.length+1),enabled:body.enabled!==false};
    if(!step.title)return {error:'TITLE_REQUIRED'};store.battleSteps.push(step);await store.save();await audit(id,'BATTLE_STEP_CREATE','BATTLE_STEP',step.id,{title:step.title});return step;
  }

  @Patch('admin/battle-steps/:id') async updateBattleStep(@Headers('x-demo-user') id:string|undefined,@Param('id') stepId:string,@Body() body:any) {
    if(currentUser(id).role!=='SUPER_ADMIN')return {error:'FORBIDDEN'};const step=store.battleSteps.find((item)=>item.id===stepId);if(!step)return {error:'NOT_FOUND'};Object.assign(step,{...body,id:step.id,threshold:body.threshold===undefined?step.threshold:Number(body.threshold),sort:body.sort===undefined?step.sort:Number(body.sort)});await store.save();await audit(id,'BATTLE_STEP_UPDATE','BATTLE_STEP',step.id,{title:step.title});return step;
  }

  @Delete('admin/battle-steps/:id') async deleteBattleStep(@Headers('x-demo-user') id:string|undefined,@Param('id') stepId:string) {
    if(currentUser(id).role!=='SUPER_ADMIN')return {error:'FORBIDDEN'};const index=store.battleSteps.findIndex((item)=>item.id===stepId);if(index<0)return {error:'NOT_FOUND'};const [step]=store.battleSteps.splice(index,1);await store.save();await audit(id,'BATTLE_STEP_DELETE','BATTLE_STEP',step.id,{title:step.title});return {success:true};
  }

  @Get('learning/modules') learningModules(@Headers('x-demo-user') id?:string) {
    const user=currentUser(id);const completed=new Map(store.learningProgress.filter((item)=>item.userId===user.id).map((item)=>[item.moduleId,item.completedAt]));return store.learningSubmissions({userId:user.id}).then((submissions)=>{const submitted=new Map(submissions.map((item)=>[item.moduleId,item]));return store.learningModules.filter((item)=>item.enabled&&(!item.teamIds.length||!!user.teamId&&(item.teamIds as string[]).includes(user.teamId))).sort((a,b)=>a.sort-b.sort).map((item)=>({...item,completedAt:completed.get(item.id)??null,submission:submitted.get(item.id)??null}));});
  }

  @Post('learning/modules/:id/complete') async completeLearning(@Headers('x-demo-user') id:string|undefined,@Param('id') moduleId:string) {
    const user=currentUser(id);const module=store.learningModules.find((item)=>item.id===moduleId&&item.enabled);if(!module)return {error:'NOT_FOUND'};if(module.assessmentType!=='SELF')return {error:'ASSESSMENT_REQUIRED'};if(!store.learningProgress.some((item)=>item.userId===user.id&&item.moduleId===moduleId))store.learningProgress.push({id:`learning-progress-${Date.now()}`,userId:user.id,moduleId,completedAt:new Date().toISOString()});await store.save();await audit(id,'LEARNING_COMPLETE','LEARNING_MODULE',moduleId);return {success:true};
  }

  @Post('learning/modules/:id/submit') async submitLearning(@Headers('x-demo-user') id:string|undefined,@Param('id') moduleId:string,@Body() body:any) {const user=currentUser(id);if(user.role==='SUPER_ADMIN'||!user.teamId)return {error:'FORBIDDEN'};const module=store.learningModules.find((item)=>item.id===moduleId&&item.enabled);const answer=String(body.answer??'').trim();if(!module)return {error:'NOT_FOUND'};if(answer.length<10)return {error:'ANSWER_TOO_SHORT'};const result=await store.upsertLearningSubmission({id:`learning:${user.id}:${moduleId}`,userId:user.id,moduleId,teamId:user.teamId,answer});await audit(id,'LEARNING_SUBMIT','LEARNING_SUBMISSION',result.id,{moduleId});return result;}

  @Get('learning/submissions') async learningSubmissions(@Headers('x-demo-user') id?:string) {const actor=currentUser(id);if(actor.role==='OPERATOR')return store.learningSubmissions({userId:actor.id});const items=await store.learningSubmissions({teamId:actor.role==='MANAGER'?actor.teamId??undefined:undefined});return isBrandScopedAdmin(actor)?items.filter((item)=>canAccessTeamScope(actor,item.teamId)):items;}

  @Patch('learning/submissions/:id/review') async reviewLearning(@Headers('x-demo-user') id:string|undefined,@Param('id') submissionId:string,@Body() body:any) {const actor=currentUser(id);if(!canManage(actor.role))return {error:'FORBIDDEN'};const items=await store.learningSubmissions({teamId:actor.role==='MANAGER'?actor.teamId??undefined:undefined});const item=items.find((value)=>value.id===submissionId);if(!item||isBrandScopedAdmin(actor)&&!canAccessTeamScope(actor,item.teamId))return {error:'NOT_FOUND'};const status=body.approved===true?'APPROVED':'REJECTED',feedback=String(body.feedback??'').trim();if(status==='REJECTED'&&!feedback)return {error:'FEEDBACK_REQUIRED'};const result=await store.reviewLearningSubmission(submissionId,{status,reviewerId:actor.id,feedback});if(status==='APPROVED'&&!store.learningProgress.some((value)=>value.userId===item.userId&&value.moduleId===item.moduleId)){store.learningProgress.push({id:`learning-progress-${Date.now()}`,userId:item.userId,moduleId:item.moduleId,completedAt:new Date().toISOString()});await store.save();}await audit(id,'LEARNING_REVIEW','LEARNING_SUBMISSION',submissionId,{status});return result;}

  @Get('admin/learning/modules') adminLearningModules(@Headers('x-demo-user') id?:string) {return currentUser(id).role==='SUPER_ADMIN'?[...store.learningModules].sort((a,b)=>a.sort-b.sort):{error:'FORBIDDEN'};}

  @Post('admin/learning/modules') async createLearningModule(@Headers('x-demo-user') id:string|undefined,@Body() body:any) {
    if(currentUser(id).role!=='SUPER_ADMIN')return {error:'FORBIDDEN'};const item={id:`learn-${Date.now()}`,stage:String(body.stage??'基础学习').trim(),title:String(body.title??'').trim(),description:String(body.description??'').trim(),content:String(body.content??'').trim(),appId:body.appId??null,teamIds:body.teamIds??[],sort:Number(body.sort??store.learningModules.length+1),enabled:body.enabled!==false,assessmentType:String(body.assessmentType??'REVIEW'),passStandard:String(body.passStandard??'').trim()};if(!item.title||!item.passStandard)return {error:'TITLE_AND_STANDARD_REQUIRED'};store.learningModules.push(item);await store.save();await audit(id,'LEARNING_MODULE_CREATE','LEARNING_MODULE',item.id,{title:item.title});return item;
  }

  @Patch('admin/learning/modules/:id') async updateLearningModule(@Headers('x-demo-user') id:string|undefined,@Param('id') moduleId:string,@Body() body:any) {
    if(currentUser(id).role!=='SUPER_ADMIN')return {error:'FORBIDDEN'};const item=store.learningModules.find((module)=>module.id===moduleId);if(!item)return {error:'NOT_FOUND'};Object.assign(item,{...body,id:item.id,sort:body.sort===undefined?item.sort:Number(body.sort)});await store.save();await audit(id,'LEARNING_MODULE_UPDATE','LEARNING_MODULE',item.id,{title:item.title});return item;
  }

  @Delete('admin/learning/modules/:id') async deleteLearningModule(@Headers('x-demo-user') id:string|undefined,@Param('id') moduleId:string) {
    if(currentUser(id).role!=='SUPER_ADMIN')return {error:'FORBIDDEN'};const index=store.learningModules.findIndex((item)=>item.id===moduleId);if(index<0)return {error:'NOT_FOUND'};const [item]=store.learningModules.splice(index,1);for(let i=store.learningProgress.length-1;i>=0;i--)if(store.learningProgress[i].moduleId===moduleId)store.learningProgress.splice(i,1);await store.save();await audit(id,'LEARNING_MODULE_DELETE','LEARNING_MODULE',moduleId,{title:item.title});return {success:true};
  }
}
