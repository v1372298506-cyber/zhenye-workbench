import { shanghaiDate, shiftDate } from "../report-period";
import { Body, Controller, Get, Headers, Param, Patch, Post, Query } from "@nestjs/common";
import { DailyAccount } from "../data";
import { CrmGatewayClient } from "../crm-gateway";
import { reportWriteError } from "../report-date-policy";
import { brandForMember } from "../crm-brand-scope";
import { isGlobalAdmin } from "../access-scope";
import { canAccessMemberScope, currentUser, isBrandScopedAdmin } from "../auth/request-access";
import { store } from "../platform/workbench-state";
import { audit } from "../platform/request-actions";

@Controller('api')
export class DailyReportsController {
  constructor(private readonly crm: CrmGatewayClient) {}

  @Get('operating-accounts') async listOperatingAccounts(@Headers('x-demo-user') id?:string,@Query('userId') requestedUserId?:string) {
    const actor=currentUser(id);const userId=requestedUserId??actor.id;const target=store.members.find((member)=>member.id===userId);
    if(!target)return {error:'MEMBER_NOT_FOUND'};
    if(actor.role==='OPERATOR'&&target.id!==actor.id)return {error:'FORBIDDEN'};
    if(actor.role==='MANAGER'&&target.teamId!==actor.teamId)return {error:'OUTSIDE_TEAM'};
    if(isBrandScopedAdmin(actor)&&!canAccessMemberScope(actor,target))return {error:'OUTSIDE_SCOPE'};
    let accounts=await store.operatingAccounts([userId]);
    if(!accounts.length){
      const latest=[...store.dailyReports].filter((report)=>report.userId===userId&&report.accountDetails?.length).sort((a,b)=>b.date.localeCompare(a.date))[0];
      if(latest?.accountDetails?.length){
        return latest.accountDetails.map(account=>({userId,account:account.account,profileUrl:account.profileUrl,platform:account.platform,status:account.status??'NORMAL',privateMessages:0,contentCount:null}));
      }
    }
    return accounts.map((account)=>({...account,privateMessages:0,contentCount:null}));
  }

  @Get('daily-reports') async listDailyReports(@Headers('x-demo-user') id?:string,@Query('date') date=shanghaiDate()) {
    const actor=currentUser(id); const scoped=store.dailyReports.filter((report)=>(date==='all'||report.date===date)&&(isGlobalAdmin(actor)||isBrandScopedAdmin(actor)&&canAccessMemberScope(actor,store.members.find((member)=>member.id===report.userId))||report.userId===actor.id||(actor.role==='MANAGER'&&store.members.find((member)=>member.id===report.userId)?.teamId===actor.teamId))).sort((a,b)=>b.date.localeCompare(a.date)||b.updatedAt.localeCompare(a.updatedAt)).slice(0,date==='all'?120:100);
    const queried=date==='all'?[]:await this.crm.customerSummaries(scoped.map(report=>{const member=store.members.find(item=>item.id===report.userId);return {date:report.date,brand:brandForMember(store.teams,member),crmEmployeeIds:member?.crmEmployeeId?[member.crmEmployeeId]:[],bindingRequired:true};}));
    const enriched=scoped.map((report,index)=>{const member=store.members.find((item)=>item.id===report.userId);if(date==='all')return {...report,memberName:member?.name??'已删除成员'};const crmBound=!!member?.crmEmployeeId;const crm=queried[index];const crmReadable=crmBound&&crm.syncStatus==='SUCCESS'&&!crm.warning;const leads=crmReadable?Number(crm.values.total_customers??0):null;return {...report,memberName:member?.name??'已删除成员',crmBound,crmWarning:crm.warning??(crmBound?null:'待绑定 CRM 员工 ID'),crmLeads:leads,qualityRate:leads!==null&&report.privateMessages?Math.round(leads/report.privateMessages*10000)/100:null};});
    return date==='all'?enriched:enriched.sort((a,b)=>a.status.localeCompare(b.status)||a.memberName.localeCompare(b.memberName));
  }

  @Post('daily-reports') async saveDailyReport(@Headers('x-demo-user') id:string|undefined,@Body() body:any) {
    const actor=currentUser(id); if(actor.role!=='OPERATOR'||!actor.teamId)return {error:'FORBIDDEN'}; const today=shanghaiDate(),defaultDate=shiftDate(today,-1),date=String(body.date??defaultDate);const existing=store.dailyReports.find((report)=>report.date===date&&report.userId===actor.id);const dateError=reportWriteError(today,date,existing?.status);if(dateError)return {error:dateError};
    const platformOptions=new Set(['抖音','小红书','闲鱼','视频号','其他']);
    const rawAccounts=Array.isArray(body.accounts)?body.accounts:[];
    let accountDetails:DailyAccount[]|undefined;
    if(rawAccounts.length){
      const normalized=rawAccounts.map((item:any)=>({id:String(item.id??''),account:String(item.account??'').trim(),profileUrl:String(item.profileUrl??'').trim(),platform:String(item.platform??'').trim(),status:item.status==='ABNORMAL'?'ABNORMAL' as const:'NORMAL' as const,privateMessages:Math.max(0,Number(item.privateMessages??0)),contentCount:item.contentCount===null||item.contentCount===undefined||item.contentCount===''?null:Math.max(0,Number(item.contentCount))}));
      if(normalized.some((item:any)=>!item.account||!item.profileUrl||!platformOptions.has(item.platform)||!Number.isFinite(item.privateMessages)||item.privateMessages<0||item.contentCount!==null&&!Number.isFinite(item.contentCount)))return {error:'INVALID_DAILY_REPORT_ACCOUNTS'};
      const saved=await store.saveOperatingAccounts(actor.id,normalized.map((item:any)=>({id:item.id||undefined,account:item.account,profileUrl:item.profileUrl,platform:item.platform,status:item.status})));
      accountDetails=saved.map((account,index)=>({id:account.id,account:account.account,profileUrl:account.profileUrl,platform:account.platform,status:account.status==='ABNORMAL'?'ABNORMAL':'NORMAL',privateMessages:normalized[index].privateMessages,contentCount:normalized[index].contentCount}));
    }
    const accountCount=accountDetails?accountDetails.length:Math.max(0,Number(body.accountCount));
    const activeAccounts=accountDetails?accountDetails.filter((item)=>item.status==='NORMAL').length:Math.max(0,Number(body.activeAccounts));
    const privateMessages=accountDetails?accountDetails.reduce((sum,item)=>sum+item.privateMessages,0):Math.max(0,Number(body.privateMessages));
    if(![accountCount,activeAccounts,privateMessages].every(Number.isFinite)||activeAccounts>accountCount)return {error:'INVALID_DAILY_REPORT'};
    const now=new Date().toISOString(); const report:any={id:existing?.id??`report-${date}-${actor.id}`,date,userId:actor.id,accountCount,activeAccounts,privateMessages,accountDetails:accountDetails??existing?.accountDetails??[],evidenceUrl:body.evidenceUrl?String(body.evidenceUrl):null,evidenceNote:body.evidenceNote?String(body.evidenceNote):null,status:'PENDING',reviewerId:null,reviewNote:null,reviewedAt:null,createdAt:existing?.createdAt??now,updatedAt:now}; const saved=await store.upsertDailyReport(report); await audit(id,'DAILY_REPORT_SAVE','DAILY_REPORT',saved.id,{date,accountCount,privateMessages,accountDetails:accountDetails?.length??0,resubmitted:date!==defaultDate}); return saved;
  }

  @Patch('daily-reports/:id/review') async reviewDailyReport(@Headers('x-demo-user') id:string|undefined,@Param('id') reportId:string,@Body() body:any) {
    const actor=currentUser(id); if(actor.role==='OPERATOR')return {error:'FORBIDDEN'}; const report=store.dailyReports.find((item)=>item.id===reportId); if(!report)return {error:'NOT_FOUND'}; const member=store.members.find((item)=>item.id===report.userId); if(actor.role==='MANAGER'&&member?.teamId!==actor.teamId)return {error:'OUTSIDE_TEAM'}; if(isBrandScopedAdmin(actor)&&!canAccessMemberScope(actor,member))return {error:'OUTSIDE_SCOPE'}; const status=body.status==='APPROVED'?'APPROVED':body.status==='NEEDS补充'?'NEEDS补充':null; if(!status)return {error:'INVALID_REVIEW_STATUS'}; const reviewedAt=new Date().toISOString();const saved=await store.updateDailyReport(report.id,{status,reviewerId:actor.id,reviewNote:body.reviewNote?String(body.reviewNote):null,reviewedAt,updatedAt:reviewedAt});await audit(id,'DAILY_REPORT_REVIEW','DAILY_REPORT',saved.id,{status});return saved;
  }
}
