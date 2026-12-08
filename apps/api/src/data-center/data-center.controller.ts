import { dispatchCityCoverage } from "../dispatch-city-coverage";
import { readCustomerQualityComparison, readCustomerQualitySummary } from "../customer-quality";
import { readMemberComparison, readTeamComparison } from "./comparison-query";
import { readWeeklyReport, readWeeklyReportCycle, readWeeklyReportDealBreakdown, readWeeklyReportProjects } from "./weekly-query";
import { readSalesBoard } from "./sales-query";
import { readDataCenterSummary } from "./summary-query";
import { comparisonTeams, validComparisonPeriod } from "../member-comparison";
import { salesPeriod } from "../sales-period";
import { beijingMemberDate, hasMissingDispatchBinding, memberInPeriod, shanghaiDate, shanghaiMonth, shiftDate } from "../report-period";
import { boardMembers } from "../board-scope";
import { Controller, Get, Headers, Query } from "@nestjs/common";
import { CrmGatewayClient, directCrmQueries, type GatewayScope } from "../crm-gateway";
import { withCrmPriority } from "../crm-priority";
import { type StoredMember } from "../store";
import { canViewDepartment, departmentAdminScope } from "../department-access";
import { acquisitionDirectionCycles, acquisitionDirections, groupDeepDiveDispatchProjects, weeklyCrmScope } from "../weekly-report";
import { brandForMember, brandForTeam } from "../crm-brand-scope";
import { adminBrand, isAdmin, isGlobalAdmin } from "../access-scope";
import { historicalDispatchCacheId, historicalDispatchCustomerValue, historicalValueAverage } from "../historical-dispatch-value";
import { store } from "../platform/workbench-state";
import { accountUser, canAccessMemberScope, canAccessTeamScope, canAdminTeam, currentUser, isBrandScopedAdmin, isOperatingDepartment, reportTeamScope } from "../auth/request-access";
import { monthEnd } from "../report-period";

import { mapWithCrmConcurrency } from "../crm-read-plan";

@Controller('api')
export class DataCenterController {
  constructor(private readonly crm: CrmGatewayClient) {}

  private readonly briefingDirectionCache = new Map<string,{expiresAt:number;value:any}>();

  private reportScope(actor: ReturnType<typeof currentUser>, requestedTeamId: string | undefined,
    requestedBrand: NonNullable<GatewayScope['brand']>, departmentId?: string):
    (ReturnType<typeof reportTeamScope> & {brand:NonNullable<GatewayScope['brand']>;departmentId?:string;departmentScoped:boolean})
    | {error:'OUTSIDE_SCOPE'} {
    const base = reportTeamScope(actor, requestedTeamId);
    if (base.department && requestedBrand !== 'ALL' && requestedBrand !== base.department.brand) {
      return {error:'OUTSIDE_SCOPE'} as const;
    }
    const selected = departmentId
      ? (store.departments ?? []).find(item => item.id === departmentId)
      : undefined;
    if (departmentId && (!selected
      || !(isAdmin(actor) || base.department?.departmentIds.has(departmentId))
      || !canViewDepartment(actor, selected, store.teams)
      || (base.fixedBrand && base.fixedBrand !== selected.brand)
      || (requestedBrand !== 'ALL' && requestedBrand !== selected.brand)
      || (requestedTeamId && requestedTeamId !== base.teamId))) {
      return {error:'OUTSIDE_SCOPE'} as const;
    }
    const brand = selected?.brand ?? base.fixedBrand ?? requestedBrand;
    const teams = base.teams.filter(team => (!base.teamId || team.id === base.teamId)
      && (brand === 'ALL' || (team.brand ?? 'ZHENYAN') === brand)
      && (!selected || team.departmentId === selected.id));
    return {...base, brand, teams, departmentId:selected?.id, departmentScoped:!!(selected || base.department)};
  }

  private async historicalMemberDispatchValue(member:any,endDate:string,brand:string) {
    const startDate=beijingMemberDate(member.joinedAt)??'2000-01-01';
    const base={memberId:member.id,startDate,endDate};
    if(endDate<startDate)return {...base,syncStatus:'SUCCESS' as const,warning:null,dispatchCustomerValue:null,cached:true,cachedAt:null};
    if(!member.crmEmployeeId)return {...base,syncStatus:'SUCCESS' as const,warning:'尚未绑定 CRM 员工ID',dispatchCustomerValue:null,cached:false,cachedAt:null};
    if(directCrmQueries())return (await this.liveHistoricalMemberValues([member],endDate))[0];
    try {
      const cacheId=historicalDispatchCacheId({memberId:member.id,crmEmployeeId:member.crmEmployeeId,brand,startDate,endDate});
      const cached=await store.historicalDispatchValueCache(cacheId);
      if(cached)return {...base,syncStatus:'SUCCESS' as const,warning:null,dispatchCustomerValue:cached.dispatchCustomerValue,cached:true,cachedAt:cached.cachedAt.toISOString()};
      const summary=await this.crm.historicalSummary({startDate,endDate,brand:brand as 'ZHENYAN'|'YEMEI',crmEmployeeIds:[member.crmEmployeeId],bindingRequired:true},1);
      if(summary.syncStatus!=='SUCCESS'||summary.warning)return {...base,syncStatus:'STALE' as const,warning:summary.warning??'CRM 历史数据暂时无法读取',dispatchCustomerValue:null,cached:false,cachedAt:null};
      const dispatchCustomers=Math.max(0,Number(summary.values.dispatch_customers??0));
      const dealAmount=Math.max(0,Number(summary.values.gmv??0));
      const dispatchCustomerValue=historicalDispatchCustomerValue(dealAmount,dispatchCustomers);
      const saved=await store.upsertHistoricalDispatchValueCache({id:cacheId,memberId:member.id,crmEmployeeId:member.crmEmployeeId,brand,startDate,endDate,dispatchCustomers,dealAmount,dispatchCustomerValue});
      return {...base,syncStatus:'SUCCESS' as const,warning:null,dispatchCustomerValue,cached:false,cachedAt:saved.cachedAt.toISOString()};
    } catch {
      // One member's history/cache error must not blank out every other row in
      // the team batch.  Return a clear member-level unavailable state instead.
      return {...base,syncStatus:'STALE' as const,warning:'该成员历史数据暂不可用，请稍后刷新',dispatchCustomerValue:null,cached:false,cachedAt:null};
    }
  }

  private async liveHistoricalMemberValues(members:any[],endDate:string) {
    const queried=members.filter(member=>member.crmEmployeeId&&(beijingMemberDate(member.joinedAt)??'2000-01-01')<=endDate);
    const summaries=await withCrmPriority('reference',()=>this.crm.historicalValueSummaries(queried.map(member=>({
      startDate:beijingMemberDate(member.joinedAt)??'2000-01-01',endDate,brand:brandForMember(store.teams,member),
      crmEmployeeIds:[member.crmEmployeeId],bindingRequired:true,
    }))));
    const byMember=new Map(queried.map((member,index)=>[member.id,summaries[index]]));
    return members.map(member=>{
      const startDate=beijingMemberDate(member.joinedAt)??'2000-01-01',summary=byMember.get(member.id),required=startDate<=endDate;
      const readable=summary?.syncStatus==='SUCCESS'&&!summary.warning;
      const warning=!member.crmEmployeeId?'尚未绑定 CRM 员工ID':required&&!readable?summary?.warning??'开放平台历史数据暂不可用':null;
      return {memberId:member.id,startDate,endDate,syncStatus:warning?'STALE' as const:'SUCCESS' as const,warning,dispatchCustomerValue:readable?historicalDispatchCustomerValue(Math.max(0,Number(summary.values.gmv??0)),Math.max(0,Number(summary.values.dispatch_customers??0))):null,cached:false,cachedAt:null};
    });
  }

  private async historicalMemberAverage(members:any[],endDate:string,prefetched?:any[]) {
    const values=prefetched?prefetched.filter(value=>members.some(member=>member.id===value.memberId)):directCrmQueries()?await this.liveHistoricalMemberValues(members,endDate):await mapWithCrmConcurrency(members,member=>this.historicalMemberDispatchValue(member,endDate,brandForMember(store.teams,member)),2);
    return historicalValueAverage(values,endDate);
  }

  @Get('metrics/historical-dispatch-value') async historicalDispatchValue(@Headers('x-demo-user') id?:string,@Query('month') month=shanghaiMonth(),@Query('reference') reference?:string,@Query('teamId') requestedTeamId?:string,@Query('userId') requestedUserId?:string,@Query('brand') requestedBrand?:string,@Query('departmentId') requestedDepartmentId?:string) {
    const actor=currentUser(id);if(!/^\d{4}-\d{2}$/.test(month))return {error:'INVALID_MONTH'};
    const endDate=shiftDate(`${month}-01`,-1);
    if(reference!==undefined&&reference!=='TEAM'&&reference!=='BRAND')return {error:'INVALID_SCOPE'};
    const {teamId:reportTeamId,teams:reportTeams,personal}=reportTeamScope(actor,requestedTeamId);
    if(requestedTeamId&&!(isOperatingDepartment(actor)?canAdminTeam(actor,requestedTeamId):canAccessTeamScope(actor,requestedTeamId)))return {error:'OUTSIDE_SCOPE'};
    let members=boardMembers(actor,store.members,requestedTeamId).filter(member=>!requestedTeamId||member.teamId===requestedTeamId);
    if(requestedUserId!==undefined||requestedBrand!==undefined||requestedDepartmentId){
      if(reference!==undefined)return {error:'INVALID_SCOPE'};
      if(requestedBrand!==undefined&&!['ALL','ZHENYAN','YEMEI'].includes(requestedBrand))return {error:'INVALID_BRAND'};
      if(requestedBrand&&requestedBrand!=='ALL'&&!isGlobalAdmin(actor)&&!reportTeams.some(team=>(team.brand??'ZHENYAN')===requestedBrand))return {error:'OUTSIDE_SCOPE'};
      const selection=this.reportScope(actor,requestedTeamId,requestedBrand==='ZHENYAN'||requestedBrand==='YEMEI'?requestedBrand:'ALL',requestedDepartmentId);
      if('error' in selection)return selection;
      const teamId=reportTeamId;
      const teamIds=new Set(selection.teams.map(team=>team.id));
      if(teamId&&!teamIds.has(teamId))return {error:'OUTSIDE_SCOPE'};
      const allowed=store.members.filter(member=>member.active&&member.employmentStatus!=='LEFT'&&member.role!=='SUPER_ADMIN'&&teamIds.has(member.teamId??''));
      const userId=personal?actor.id:requestedUserId;
      if(userId&&!allowed.some(member=>member.id===userId))return {error:'OUTSIDE_SCOPE'};
      members=userId?allowed.filter(member=>member.id===userId):allowed;
    }
    if(reference!=='TEAM'&&reference!=='BRAND')return {month,...await withCrmPriority(members.length>1?'reference':'interactive',()=>this.historicalMemberAverage(members,endDate))};
    const teamId=requestedTeamId??actor.teamId;
    const teamMembers=teamId?store.members.filter(member=>member.teamId===teamId&&member.active&&member.employmentStatus!=='LEFT'&&member.role!=='SUPER_ADMIN'):members;
    const brand=brandForMember(store.teams,members[0]??actor);
    const brandTeamIds=new Set(store.teams.filter(item=>(item.brand??'ZHENYAN')===brand).map(item=>item.id));
    const brandMembers=store.members.filter(member=>!!member.teamId&&brandTeamIds.has(member.teamId)&&member.active&&member.employmentStatus!=='LEFT'&&member.role!=='SUPER_ADMIN');
    const selected=reference==='TEAM'?teamMembers:brandMembers;
    return withCrmPriority('reference',async()=>({month,reference,...await this.historicalMemberAverage(selected,endDate)}));
  }

  @Get('metrics/historical-dispatch-values') async historicalDispatchValues(@Headers('x-demo-user') id?:string,@Query('month') month=shanghaiMonth(),@Query('memberIds') requestedIds='',@Query('teamId') requestedTeamId?:string,@Query('includeTeamAverage') includeTeamAverage?:string) {
    const actor=currentUser(id);if(!/^\d{4}-\d{2}$/.test(month))return {error:'INVALID_MONTH'};
    if(includeTeamAverage!==undefined&&!['true','false'].includes(includeTeamAverage))return {error:'INVALID_SCOPE'};
    if(requestedTeamId&&!canAccessTeamScope(actor,requestedTeamId))return {error:'OUTSIDE_SCOPE'};
    const allowed=boardMembers(actor,store.members,requestedTeamId);const requested=[...new Set(String(requestedIds).split(',').map(value=>value.trim()).filter(Boolean))];
    const members=requested.length?allowed.filter(member=>requested.includes(member.id)):allowed;
    if(requested.some(memberId=>!members.some(member=>member.id===memberId)))return {error:'OUTSIDE_TEAM'};
    const endDate=shiftDate(`${month}-01`,-1);
    // Direct mode queries one member batch; only explicit rollback mode uses the old monthly cache.
    const averageMembers=allowed.filter(member=>!requestedTeamId||member.teamId===requestedTeamId);
    const queried=includeTeamAverage==='true'?averageMembers:members;
    const readValues=await withCrmPriority(queried.length>1?'reference':'interactive',()=>directCrmQueries()?this.liveHistoricalMemberValues(queried,endDate):mapWithCrmConcurrency(queried,async member=>({...await this.historicalMemberDispatchValue(member,endDate,brandForMember(store.teams,member)),memberId:member.id}),2));
    const selectedIds=new Set(members.map(member=>member.id));
    const values=readValues.filter(value=>selectedIds.has(value.memberId));
    return {month,endDate,values,...(includeTeamAverage==='true'?{teamAverage:historicalValueAverage(readValues,endDate)}:{})};
  }

  @Get('metrics/sales-board') async salesBoard(@Headers('x-demo-user') id:string|undefined,@Query('teamId') requestedTeamId:string,@Query('startDate') startDate:string,@Query('endDate') endDate:string,@Query('brand') brand='ALL',@Query('section') section='overview',@Query('userId') requestedUserId?:string,@Query('departmentId') requestedDepartmentId?:string) {
    const actor=currentUser(id);
    const {teamId,teams,personal}=reportTeamScope(actor,requestedTeamId);
    if(personal&&section==='members')return {error:'FORBIDDEN'};
    if(teamId&&!store.teams.some(team=>team.id===teamId))return {error:'INVALID_TEAM'};
    if(teamId&&!teams.some(team=>team.id===teamId))return {error:'OUTSIDE_SCOPE'};
    if(!['ALL','ZHENYAN','YEMEI'].includes(brand))return {error:'INVALID_BRAND'};
    let period;try{period=salesPeriod(startDate,endDate,shanghaiDate());}catch{return {error:'INVALID_DATE_RANGE'};}
    if(process.env.CRM_GATEWAY_MODE!=='gateway'||!process.env.CRM_GATEWAY_URL||!process.env.CRM_GATEWAY_TOKEN)return {error:'CRM_NOT_CONFIGURED'};
    const selection=this.reportScope(actor,requestedTeamId,brand as NonNullable<GatewayScope['brand']>,requestedDepartmentId);
    if('error' in selection)return selection;
    const {brand:effectiveBrand,teams:scopedTeams,departmentScoped}=selection;
    if(teamId&&!scopedTeams.length)return {error:'OUTSIDE_SCOPE'};
    const teamIds=new Set(scopedTeams.map(team=>team.id));const userId=personal?actor.id:requestedUserId;
    const allowed=store.members.filter(member=>member.role!=='SUPER_ADMIN'&&teamIds.has(member.teamId??'')&&memberInPeriod(member,startDate,endDate));
    if(userId&&!allowed.some(member=>member.id===userId))return {error:'OUTSIDE_SCOPE'};
    if(userId&&section==='members')return {error:'FORBIDDEN'};
    const members=userId?allowed.filter(member=>member.id===userId):allowed;
    const ids=[...new Set(members.flatMap(member=>member.crmEmployeeId?[member.crmEmployeeId]:[]))];
    const bindingRequired=!!(departmentScoped||teamId||userId);
    if(bindingRequired&&!ids.length)return {error:'CRM_BINDING_REQUIRED'};
    return readSalesBoard({brand,effectiveBrand:effectiveBrand as NonNullable<GatewayScope['brand']>,startDate,endDate,
      teamId,section,period,members,scopeIds:bindingRequired?ids:[],bindingRequired},this.crm);
  }

  @Get('metrics/data-center') async dataCenter(@Headers('x-demo-user') id:string|undefined,@Query('brand') requestedBrand='ALL',@Query('startDate') startDate=shanghaiDate(),@Query('endDate') endDate=shanghaiDate(),@Query('teamId') requestedTeamId?:string,@Query('userId') requestedUserId?:string,@Query('summaryOnly') summaryOnly?:string,@Query('rowsOnly') rowsOnly?:string,@Query('summaryProfile') summaryProfile?:string,@Query('departmentId') requestedDepartmentId?:string) {
    const actor=currentUser(id);if(!/^\d{4}-\d{2}-\d{2}$/.test(startDate)||!/^\d{4}-\d{2}-\d{2}$/.test(endDate)||startDate>endDate)return {error:'INVALID_DATE_RANGE'};
    const requested=['ALL','ZHENYAN','YEMEI'].includes(requestedBrand)?requestedBrand as 'ALL'|'ZHENYAN'|'YEMEI':'ALL';
    const selection=this.reportScope(actor,requestedTeamId,requested,requestedDepartmentId);
    if('error' in selection)return selection;
    const {brand,teamId,teams:scopedTeams,personal,departmentId,departmentScoped}=selection;
    const userId=personal?actor.id:requestedUserId;
    if(teamId&&!scopedTeams.length)return {error:'OUTSIDE_SCOPE'};
    const teamIds=new Set(scopedTeams.map((team)=>team.id));const allowedMembers=store.members.filter((member)=>member.role!=='SUPER_ADMIN'&&teamIds.has(member.teamId??'')&&memberInPeriod(member,startDate,endDate));if(userId&&!allowedMembers.some((member)=>member.id===userId))return {error:'OUTSIDE_SCOPE'};
    const selected=userId?allowedMembers.filter((member)=>member.id===userId):(departmentScoped||teamId)?allowedMembers:[];const selectedIds=[...new Set(selected.map((member)=>member.crmEmployeeId).filter((value):value is string=>!!value))];
    const scope={startDate,endDate,brand,crmEmployeeIds:selectedIds,bindingRequired:!!(departmentScoped||teamId||userId)};
    return readDataCenterSummary({scope,brand,startDate,endDate,teamId,userId,departmentId,teams:scopedTeams,
      members:allowedMembers,selected,summaryOnly,rowsOnly,projected:summaryOnly==='true'&&summaryProfile==='report'&&directCrmQueries()},this.crm);
  }

  @Get('metrics/member-comparison') async memberComparison(@Headers('x-demo-user') id:string|undefined,@Query('brand') brand='ALL',@Query('startDate') startDate=shiftDate(shanghaiDate(),-6),@Query('endDate') endDate=shanghaiDate(),@Query('section') section='performance',@Query('memberIds') requestedIds='',@Query('groupBy') groupBy='member',@Query('teamIds') requestedTeamIds='',@Query('departmentId') requestedDepartmentId?:string) {
    // Use the authenticated account, not its temporary entered-team context.
    // The comparison permission is checked against its actual managed departments.
    const actor=accountUser(id);
    if(!['ALL','ZHENYAN','YEMEI'].includes(brand))return {error:'INVALID_BRAND'};
    if(!validComparisonPeriod(startDate,endDate,shanghaiDate()))return {error:'INVALID_DATE_RANGE'};
    if(!['performance','history','projects','cities','deal-breakdown','cycle'].includes(section))return {error:'INVALID_SECTION'};
    if (!['member','team'].includes(groupBy)) return {error:'INVALID_SCOPE'};
    if (section==='cycle'&&groupBy!=='team')return {error:'INVALID_SCOPE'};
    const departments = store.departments ?? [];
    const department=departmentAdminScope(actor,departments,store.teams);
    const admin = isAdmin(actor);
    if (groupBy === 'team' && !admin && !department) return {error:'FORBIDDEN'};
    const visible=comparisonTeams(actor,store.teams,departments);
    if (brand !== 'ALL' && !visible.some(team => (team.brand ?? 'ZHENYAN') === brand)
      && department?.brand!==brand) return {error:'OUTSIDE_SCOPE'};
    const selected=requestedDepartmentId?departments.find(item=>item.id===requestedDepartmentId):undefined;
    if(requestedDepartmentId&&(!selected||!canViewDepartment(actor,selected,store.teams)
      ||(brand!=='ALL'&&brand!==selected.brand)))return {error:'OUTSIDE_SCOPE'};
    const effectiveBrand=selected?.brand??brand;
    const teams=visible.filter(team=>(effectiveBrand==='ALL'||(team.brand??'ZHENYAN')===effectiveBrand)
      &&(!selected||team.departmentId===selected.id));
    const teamIds=new Set(teams.map(team=>team.id));
    const context={
      crm:this.crm,departments,dailyReports:store.dailyReports,
      readHistory:(members:StoredMember[],cutoff:string)=>this.liveHistoricalMemberValues(members,cutoff),
    };
    if (groupBy === 'team') {
      const members=store.members.filter(member=>teamIds.has(member.teamId??''));
      return readTeamComparison({teams,members,startDate,endDate,section,requestedIds:requestedTeamIds},context);
    }
    const members=store.members.filter(member=>member.role!=='SUPER_ADMIN'&&teamIds.has(member.teamId??'')
      &&memberInPeriod(member,startDate,endDate)&&(actor.role!=='OPERATOR'||department||member.id===actor.id));
    return readMemberComparison({teams,members,startDate,endDate,section,requestedIds},context);
  }

  @Get('metrics/weekly-report') async weeklyReport(@Headers('x-demo-user') id:string|undefined,@Query('brand') requestedBrand='ALL',@Query('startDate') startDate=shiftDate(shanghaiDate(),-6),@Query('endDate') endDate=shanghaiDate(),@Query('teamId') requestedTeamId?:string,@Query('section') section='all',@Query('userId') requestedUserId?:string,@Query('includeSummary') includeSummary?:string,@Query('summaryProfile') summaryProfile?:string,@Query('departmentId') requestedDepartmentId?:string) {
    const actor=currentUser(id);
    const validDate=(value:string)=>/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
    if(!validDate(startDate)||!validDate(endDate)||startDate>endDate||endDate>shanghaiDate())return {error:'INVALID_DATE_RANGE'};
    if(section!=='all'&&section!=='week'&&section!=='month')return {error:'INVALID_SECTION'};
    const requested=['ALL','ZHENYAN','YEMEI'].includes(requestedBrand)?requestedBrand as 'ALL'|'ZHENYAN'|'YEMEI':'ALL';
    const selection=this.reportScope(actor,requestedTeamId,requested,requestedDepartmentId);
    if('error' in selection)return selection;
    const {brand,teamId,teams:scopedTeams,personal,departmentId,departmentScoped}=selection;
    if(teamId&&!scopedTeams.length)return {error:'OUTSIDE_SCOPE'};
    const teamIds=new Set(scopedTeams.map((team)=>team.id));const userId=personal?actor.id:requestedUserId;const allowedMembers=store.members.filter((member)=>member.role!=='SUPER_ADMIN'&&teamIds.has(member.teamId??'')&&memberInPeriod(member,startDate,endDate));if(userId&&!allowedMembers.some(member=>member.id===userId))return {error:'OUTSIDE_SCOPE'};
    const periodMembers=userId?allowedMembers.filter(member=>member.id===userId):allowedMembers;const operators=userId?periodMembers:periodMembers.filter((member)=>member.role==='OPERATOR');const crmEmployeeIds=[...new Set(periodMembers.map((member)=>member.crmEmployeeId).filter((value):value is string=>!!value))];
    const scope={brand,...weeklyCrmScope(departmentScoped||teamId||userId,crmEmployeeIds)};
    return readWeeklyReport({brand,scope,startDate,endDate,teamId,userId,departmentId,teamIds,section,includeSummary,operators,
      departmentTargets:!!(departmentId||actor.departmentAccess),projected:summaryProfile==='report'&&directCrmQueries()},store,this.crm);
  }

  @Get('metrics/weekly-report/cycle') async weeklyReportCycle(@Headers('x-demo-user') id:string|undefined,@Query('brand') requestedBrand='ALL',@Query('startDate') startDate=shiftDate(shanghaiDate(),-6),@Query('endDate') endDate=shanghaiDate(),@Query('teamId') requestedTeamId?:string,@Query('userId') requestedUserId?:string,@Query('departmentId') requestedDepartmentId?:string) {
    const selection=this.weeklyOutcomeScope(id,requestedBrand,startDate,endDate,requestedTeamId,requestedUserId,requestedDepartmentId);
    if('error' in selection)return selection;
    return readWeeklyReportCycle(selection,this.crm);
  }

  @Get('metrics/weekly-report/deal-breakdown') async weeklyReportDealBreakdown(@Headers('x-demo-user') id:string|undefined,@Query('brand') requestedBrand='ALL',@Query('startDate') startDate=shiftDate(shanghaiDate(),-6),@Query('endDate') endDate=shanghaiDate(),@Query('teamId') requestedTeamId?:string,@Query('userId') requestedUserId?:string,@Query('departmentId') requestedDepartmentId?:string) {
    const selection=this.weeklyOutcomeScope(id,requestedBrand,startDate,endDate,requestedTeamId,requestedUserId,requestedDepartmentId);
    if('error' in selection)return selection;
    return readWeeklyReportDealBreakdown(selection,this.crm);
  }

  @Get('metrics/customer-quality') async customerQuality(@Headers('x-demo-user') id:string|undefined,
    @Query('brand') brand='ALL',@Query('startDate') startDate=shiftDate(shanghaiDate(),-6),
    @Query('endDate') endDate=shanghaiDate(),@Query('teamId') requestedTeamId?:string,@Query('userId') requestedUserId?:string,
    @Query('section') section='summary',@Query('page') requestedPage='1',@Query('refresh') refresh='false',
    @Query('groupBy') groupBy='',@Query('sortStar') sortStar='',
    @Query('sortBy') sortBy='count',@Query('sortDirection') sortDirection='desc',@Query('full') full='false',@Query('departmentId') requestedDepartmentId?:string) {
    if(!['ALL','ZHENYAN','YEMEI'].includes(brand))return {error:'INVALID_BRAND'};
    if(!['summary','breakdown'].includes(section))return {error:'INVALID_SECTION'};
    if(!['true','false'].includes(full))return {error:'INVALID_SCOPE'};
    const selection=this.weeklyOutcomeScope(id,brand,startDate,endDate,requestedTeamId,requestedUserId,requestedDepartmentId);
    if('error' in selection)return selection;
    const {teamId,teams:scopedTeams,fixedBrand,personal}=selection;
    if((requestedTeamId&&requestedTeamId!==teamId)||(fixedBrand&&brand!=='ALL'&&brand!==fixedBrand))
      return {error:'OUTSIDE_SCOPE'};
    const drillDown=personal||requestedUserId?null:teamId?'member':'team';
    const read=(scopes:GatewayScope[])=>withCrmPriority('reference',()=>this.crm.dispatchQuality(scopes,refresh==='true'));

    if(section==='summary')return readCustomerQualitySummary(selection.scope,selection.hasUnbound,drillDown,scopedTeams,read);
    if(!['','team','member'].includes(groupBy)||!['','1','2','3','4'].includes(sortStar)
      ||!['count','share'].includes(sortBy)||!['asc','desc'].includes(sortDirection))return {error:'INVALID_SCOPE'};
    if(!drillDown||(groupBy==='team'&&drillDown!=='team'))return {error:'OUTSIDE_SCOPE'};
    const page=Number(requestedPage);
    if(!Number.isSafeInteger(page)||page<1||page>10000)return {error:'INVALID_SCOPE'};
    const scopedTeamIds=new Set(scopedTeams.map(team=>team.id));
    const members=store.members.filter(member=>member.teamId&&scopedTeamIds.has(member.teamId)
      &&member.role!=='SUPER_ADMIN'&&memberInPeriod(member,startDate,endDate));
    return readCustomerQualityComparison(scopedTeams,members,{
      kind:groupBy==='member'?'member':drillDown,
      startDate,endDate,page,full:full==='true',
      sort:sortStar?{starIndex:Number(sortStar)-1,byCount:sortBy==='count',direction:sortDirection==='asc'?1:-1}:undefined,
    },read);
  }

  private weeklyOutcomeScope(id:string|undefined,requestedBrand:string,startDate:string,endDate:string,requestedTeamId?:string,requestedUserId?:string,requestedDepartmentId?:string) {
    if(!validComparisonPeriod(startDate,endDate,shanghaiDate()))return {error:'INVALID_DATE_RANGE'} as const;
    const actor=currentUser(id);
    const requested=requestedBrand==='ZHENYAN'||requestedBrand==='YEMEI'?requestedBrand:'ALL';
    const selection=this.reportScope(actor,requestedTeamId,requested,requestedDepartmentId);
    if('error' in selection)return selection;
    const {departmentScoped,teamId,teams:scopedTeams,brand,personal}=selection;
    if(!departmentScoped&&!teamId&&(actor.role==='MANAGER'||actor.role==='OPERATOR'))return {error:'OUTSIDE_SCOPE'} as const;
    const userId=personal?actor.id:requestedUserId;
    if(teamId&&!scopedTeams.length)return {error:'OUTSIDE_SCOPE'} as const;
    const teamIds=new Set(scopedTeams.map(team=>team.id));
    const bindingRequired=!!(departmentScoped||teamId||userId);
    const members=bindingRequired?store.members.filter(member=>member.role!=='SUPER_ADMIN'&&teamIds.has(member.teamId??'')
      &&memberInPeriod(member,startDate,endDate)&&(!userId||member.id===userId)):[];
    if(userId&&!members.length)return {error:'OUTSIDE_SCOPE'} as const;
    const crmEmployeeIds=[...new Set(members.flatMap(member=>member.crmEmployeeId?[member.crmEmployeeId]:[]))];
    return {...selection,scope:{startDate,endDate,brand,crmEmployeeIds,bindingRequired},
      hasUnbound:bindingRequired&&(!crmEmployeeIds.length||members.some(member=>!member.crmEmployeeId))};
  }

  @Get('metrics/weekly-report/projects') async weeklyReportProjects(@Headers('x-demo-user') id:string|undefined,@Query('brand') requestedBrand='ALL',@Query('startDate') startDate=shiftDate(shanghaiDate(),-6),@Query('endDate') endDate=shanghaiDate(),@Query('teamId') requestedTeamId?:string,@Query('includeOutcomes') includeOutcomes='true',@Query('departmentId') requestedDepartmentId?:string,@Query('userId') requestedUserId?:string) {
    const actor=currentUser(id);if(!/^\d{4}-\d{2}-\d{2}$/.test(startDate)||!/^\d{4}-\d{2}-\d{2}$/.test(endDate)||startDate>endDate||endDate>shanghaiDate())return {error:'INVALID_DATE_RANGE'};
    const requested=['ALL','ZHENYAN','YEMEI'].includes(requestedBrand)?requestedBrand as 'ALL'|'ZHENYAN'|'YEMEI':'ALL';
    const selection=this.reportScope(actor,requestedTeamId,requested,requestedDepartmentId);
    if('error' in selection)return selection;
    const {brand,teamId,teams:scopedTeams,personal,departmentScoped}=selection;
    if(teamId&&!scopedTeams.length)return {error:'OUTSIDE_SCOPE'};
    const userId=personal?actor.id:requestedUserId;
    const teamIds=new Set(scopedTeams.map(team=>team.id));
    const periodMembers=store.members.filter(member=>member.role!=='SUPER_ADMIN'&&teamIds.has(member.teamId??'')
      &&memberInPeriod(member,startDate,endDate)&&(!userId||member.id===userId));
    if(userId&&!periodMembers.length)return {error:'OUTSIDE_SCOPE'};
    const operators=userId?periodMembers:periodMembers.filter(member=>member.role==='OPERATOR');
    const crmEmployeeIds=[...new Set(periodMembers.flatMap(member=>member.crmEmployeeId?[member.crmEmployeeId]:[]))];
    const scope={brand,...weeklyCrmScope(departmentScoped||teamId||userId,crmEmployeeIds)};
    const unboundOperatorCount=operators.filter(hasMissingDispatchBinding).length;
    return readWeeklyReportProjects({brand,scope,startDate,endDate,teamId,unboundOperatorCount,includeOutcomes},this.crm);
  }

  @Get('metrics/deep-dive') async deepDive(@Headers('x-demo-user') id?:string,@Query('month') month=shanghaiMonth(),@Query('date') date?:string,@Query('startDate') startDate?:string,@Query('endDate') endDate?:string,@Query('brand') requestedBrand='ZHENYAN') {
    const user=currentUser(id);if(user.role==='OPERATOR')return {error:'FORBIDDEN'};
    const requested=['ALL','ZHENYAN','YEMEI'].includes(requestedBrand)?requestedBrand as 'ALL'|'ZHENYAN'|'YEMEI':'ZHENYAN';const brand=isBrandScopedAdmin(user)?(user.role==='ZHENYAN_ADMIN'?'ZHENYAN':'YEMEI'):requested;if((startDate&&!endDate)||(!startDate&&endDate))return {error:'INVALID_DATE_RANGE'};
    const selected=user.role==='MANAGER'?store.members.filter((member)=>member.active&&member.teamId===user.teamId):isBrandScopedAdmin(user)?store.members.filter((member)=>member.active&&canAccessMemberScope(user,member)):[];
    const crmEmployeeIds=[...new Set(selected.map((member)=>member.crmEmployeeId).filter((value):value is string=>!!value))];
    const result=await this.crm.deepDive({month:date||startDate?undefined:month,date,startDate,endDate,brand,crmEmployeeIds,bindingRequired:user.role==='MANAGER'});
    return {...result,syncStatus:result.warning?'STALE':'SUCCESS',dispatch_projects:groupDeepDiveDispatchProjects(result.dispatch_projects)};
  }

  @Get('metrics/acquisition-direction') async acquisitionDirection(
    @Headers('x-demo-user') id:string|undefined,
    @Query('month') month=shanghaiMonth(),
    @Query('memberId') requestedMemberId?:string,
    @Query('scope') scope?:string,
    @Query('section') section?:string,
    @Query('brand') brand='ALL',
    @Query('teamId') requestedTeamId?:string,
    @Query('startDate') requestedStartDate?:string,
    @Query('endDate') requestedEndDate?:string,
  ) {
    const actor=currentUser(id);
    const today=shanghaiDate(),yesterday=shiftDate(today,-1);
    const customRange=requestedStartDate!==undefined||requestedEndDate!==undefined;
    let startDate:string,endDate:string;
    if(customRange){
      if(!requestedStartDate||!requestedEndDate||!validComparisonPeriod(requestedStartDate,requestedEndDate,yesterday))return {error:'INVALID_DATE_RANGE'};
      startDate=requestedStartDate;
      endDate=requestedEndDate;
    }else{
      if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))return {error:'INVALID_MONTH'};
      startDate=`${month}-01`;
      endDate=month===today.slice(0,7)?yesterday:monthEnd(month);
    }
    const eligibilityEnd=customRange?endDate:monthEnd(month);
    let members:StoredMember[]=[];
    let scopeBrand:GatewayScope['brand'];
    let memberId:string;
    if(scope==='BRAND'){
      const fixedBrand=adminBrand(actor);
      if(!isGlobalAdmin(actor)&&!fixedBrand)return {error:'FORBIDDEN'};
      if(brand!=='ALL'&&brand!=='ZHENYAN'&&brand!=='YEMEI')return {error:'INVALID_BRAND'};
      if(fixedBrand&&brand!=='ALL'&&brand!==fixedBrand)return {error:'OUTSIDE_SCOPE'};
      scopeBrand=fixedBrand??brand;
      memberId=`BRAND:${scopeBrand}`;
    }else if(scope==='DEPARTMENT'||scope==='TEAM'){
      let teamIds:ReadonlySet<string>;
      if(scope==='DEPARTMENT'){
        const department=departmentAdminScope(accountUser(id),store.departments??[],store.teams);
        if(!department)return {error:'FORBIDDEN'};
        if(requestedTeamId&&!department.teamIds.has(requestedTeamId))return {error:'OUTSIDE_SCOPE'};
        teamIds=requestedTeamId?new Set([requestedTeamId]):department.teamIds;
        scopeBrand=department.brand;
        memberId=requestedTeamId?`DEPARTMENT_TEAM:${requestedTeamId}`:`DEPARTMENT:${[...department.departmentIds].sort().join(',')}`;
      }else{
        if(actor.role!=='MANAGER'||!actor.teamId)return {error:'FORBIDDEN'};
        teamIds=new Set([actor.teamId]);
        scopeBrand=brandForTeam(store.teams,actor.teamId);
        memberId=`TEAM:${actor.teamId}`;
      }
      members=store.members.filter(member=>!!member.teamId&&teamIds.has(member.teamId)
        &&member.role!=='SUPER_ADMIN'&&memberInPeriod(member,startDate,endDate));
    }else{
      const member=store.members.find(item=>item.id===(requestedMemberId||actor.id)&&item.role!=='SUPER_ADMIN'&&memberInPeriod(item,startDate,eligibilityEnd));
      if(!member||actor.role==='OPERATOR'&&member.id!==actor.id||actor.role==='MANAGER'&&member.teamId!==actor.teamId||isBrandScopedAdmin(actor)&&!canAccessMemberScope(actor,member))return {error:'FORBIDDEN'};
      members=[member];
      scopeBrand=brandForMember(store.teams,member);
      memberId=member.id;
    }
    const crmEmployeeIds=[...new Set(members.flatMap(member=>member.crmEmployeeId?[member.crmEmployeeId]:[]))];
    const crmScope={startDate,endDate,brand:scopeBrand,crmEmployeeIds,bindingRequired:scope!=='BRAND'};
    const partial=members.some(hasMissingDispatchBinding);
    if(section==='dispatch-city')return this.acquisitionCities(crmScope,partial);
    if(section==='dispatch-cycle')return this.acquisitionCycles(crmScope,partial);

    const base={month:customRange?endDate.slice(0,7):month,asOf:endDate,memberId};
    const unavailable={...base,syncStatus:'STALE',newCustomerDispatchCustomers:null,totalDispatchCustomers:null,directions:[]};
    if(endDate<startDate)return {...base,syncStatus:'SUCCESS',newCustomerDispatchCustomers:0,totalDispatchCustomers:0,directions:[]};
    if(crmScope.bindingRequired&&!crmEmployeeIds.length)return {...unavailable,warning:'当前范围尚未绑定 CRM 员工 ID'};
    const cacheKey=`${memberId}:${startDate}:${endDate}`;
    const cached=this.briefingDirectionCache.get(cacheKey);
    if(!directCrmQueries()&&cached&&cached.expiresAt>Date.now())return cached.value;
    const expiresAt=directCrmQueries()?Date.now():new Date(`${shiftDate(today,1)}T00:05:00+08:00`).getTime();
    const save=(value:any)=>{
      if(!directCrmQueries())this.briefingDirectionCache.set(cacheKey,{expiresAt,value});
      return value;
    };
    try{
      const result=await this.crm.dispatchDistribution(crmScope);
      return save({...base,syncStatus:'SUCCESS',warning:null,newCustomerDispatchCustomers:result.new_customer_dispatch_customers,
        totalDispatchCustomers:result.dispatch_customers,directions:acquisitionDirections(result.dispatch_projects),
        syncedAt:result.syncedAt,cacheValidUntil:new Date(expiresAt).toISOString()});
    }catch(error){
      return save({...unavailable,warning:`获客方向暂时无法读取：${error instanceof Error?error.message:'CRM_ERROR'}`});
    }
  }

  private async acquisitionCycles(scope: GatewayScope & {startDate:string;endDate:string}, partial:boolean) {
    const section='dispatch-cycle';
    if(scope.endDate<scope.startDate)return {section,syncStatus:'SUCCESS',directions:[]};
    if(scope.bindingRequired&&!scope.crmEmployeeIds?.length)return {section,syncStatus:'UNBOUND',directions:[]};
    const projects=await withCrmPriority('reference',()=>this.crm.dispatchProjectCycles(scope));
    if(!projects)return {section,syncStatus:'UNAVAILABLE',directions:[]};
    const directions=acquisitionDirectionCycles(projects);
    return {section,directions,syncStatus:partial||directions.some(direction=>direction.samples===null)?'PARTIAL':'SUCCESS',
      ...(partial?{warning:'成交周期仅覆盖已绑定 CRM 的成员。'}:{})};
  }

  private async acquisitionCities(scope: GatewayScope & {startDate: string; endDate: string}, partial: boolean) {
    const section = 'dispatch-city';
    if (scope.endDate < scope.startDate) {
      return {section, ...dispatchCityCoverage({cities:[], total_dispatch_customers:0}, false)};
    }
    if (scope.bindingRequired&&!scope.crmEmployeeIds?.length) return {error:'CRM_BINDING_REQUIRED'};
    try {
      return {section, asOf:scope.endDate, ...dispatchCityCoverage(await this.crm.dispatchCities(scope), partial)};
    } catch {
      return {error:'CRM_QUERY_FAILED'};
    }
  }
}
