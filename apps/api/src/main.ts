import 'reflect-metadata';
import {rankDispatchProjects} from './dispatch-project-ranking';
import {dispatchCityCoverage} from './dispatch-city-coverage';
import {comparisonTeams,comparisonMetrics,validComparisonPeriod} from './member-comparison';
import {PointsController} from './points/api';
import {PointsShopController} from './points-shop/api';
import { canReadGoal, canWriteGoal } from './goal-access';
import { conversionSample, teamConversion, memberLight, followUpAchieved } from './dashboard-status';
import { salesPeriod } from './sales-period';
import { boardMembers, visibleTeams } from './board-scope';
import { Body, Controller, Delete, Get, Headers, MiddlewareConsumer, Module, NestMiddleware, Param, Patch, Post, Put, Query, Req, RequestMethod, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FileInterceptor } from '@nestjs/platform-express';
import { ValidationPipe } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { createRemoteJWKSet, jwtVerify, SignJWT } from 'jose';
import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, extname, resolve } from 'node:path';
import { diskStorage } from 'multer';
import { company, DailyAccount, Role } from './data';
import { CrmGatewayClient, customerQualityStars, customerQualityTotal, directCrmQueries, type GatewayScope, type MetricSummary } from './crm-gateway';
import {currentQueryDeadline,currentQuerySignal,runQueryRequest} from './query-lifecycle';
import { crmRoutePriority, withCrmPriority } from './crm-priority';
import { personalBenchmark } from './personal-benchmark';
import {readSummaryPlan,readWeeklySections,needsBrandCrm,resolvedManagerRules} from './crm-read-plan';
import {managerRecords} from './manager-records';
import {ManagementRefreshes} from './management-refresh';
import { WorkbenchStore, type StoredDepartment, type StoredLeaveRequest, type StoredMember, type StoredTeam } from './store';
import { belongsToDepartmentBrand, canViewDepartment, departmentAdminScope, departmentContext, leadsDepartment, managedDepartmentTeams, type DepartmentAdminScope } from './department-access';
import { reportWriteError } from './report-date-policy';
import { alertLight,nextTrendState } from './alert-status';
import { managerEffectiveStart, rankingSampleLevel, tenureStage } from './management-metrics';
import { acquisitionDirectionCycles, acquisitionDirections, consistentAverageOrderValue, groupDeepDiveDispatchProjects, groupWeeklyDispatchProjects, prorateReportGoals, reliableSummaryValue, weeklyCrmScope, weeklyRate } from './weekly-report';
import { yesterdayLeadCompletion } from './yesterday-lead-completion';
import { confirmedFirstDispatch, confirmedWarningHistory, dispatchWarningLabels, dispatchWarningsFor, dispatchWarningScope, dispatchWarningWithSchedule, isDispatchWarningMember, monthlyDispatchTargets,
  type DispatchWarningDay, type DispatchWarningKind, type DispatchWarningRow } from './dispatch-warnings';
import { newcomerStatus, onboardingDispatchTarget, dailyDispatchGoal } from './onboarding-lead-target';
import { normalizeUsername } from './username';
import { brandForMember, brandForMembers, brandForTeam } from './crm-brand-scope';
import { adminBrand, canAccessMember, canAccessTeam, isAdmin, isBrandAdmin, isGlobalAdmin, visibleTeamsFor } from './access-scope';
import { hasRequiredHomeModule, normalizedPermissions, updatedMemberPermissions } from './permissions';
import { historicalDispatchCacheId, historicalDispatchCustomerValue, historicalValueAverage } from './historical-dispatch-value';
import { actorBrand, canEditResource, canHardDeleteResource, canManageSharedResource, canReadResource, canReviewResource, choosesBrandScope, publishesDirectly, readableBrandScopes, readableResourceFilter, writableBrandScopes } from './learning-library/visibility';
import { canManageCollection, canReadCollection, collectionAcceptsResource, collectionReadableCounts } from './learning-library/collections';
import { measureQueryStage, requestTimingMiddleware } from './request-timing';
import {factsReady,CRM_DATA_UNAVAILABLE} from './metric-readiness';
import {QueryExceptionFilter} from './query-exception-filter';
import { canTransition, isAuthorEditable, reviewDecisionError, submitTargetStatus } from './learning-library/resource-status';
import { resourceCategories, resourceForms, brandScopeLabels } from './learning-library/types';
import { sensitiveHints, uploadLimits, validateDraft, validateUploadIntent } from './learning-library/upload-policy';
import { filterResources, sortByPublishedDesc } from './learning-library/search';
import { LocalLibraryStorage, verifyLocalToken } from './learning-library/storage';
import { createLibraryStorage } from './learning-library/create-storage';

const store = new WorkbenchStore();
const accountUser = (id?: string) => store.members.find(m=>m.id===id&&m.active)??store.members.find(m=>m.role==='OPERATOR'&&m.active)??store.members[0];
type WorkbenchActor=StoredMember&{departmentAccess?:DepartmentAdminScope};
const currentUser = (id?: string):WorkbenchActor => measureQueryStage('actorLookup',()=>{
  const actor=accountUser(id),scope=departmentContext.getStore();
  const departmentAccess=departmentAdminScope(actor,store.departments??[],store.teams);
  if(scope&&scope.actorId===id)return {...actor,departmentAccess,role:'MANAGER',teamId:scope.teamId,permissions:[]};
  return departmentAccess?{...actor,departmentAccess}:actor;
});
const canManage = (role: Role) => role === 'MANAGER' || isAdmin({role});
const canManagerEditMember = (actor:any, member:any) => actor.role==='MANAGER'&&!!actor.teamId&&member.teamId===actor.teamId&&member.role==='OPERATOR';
const teamsForActor = (actor:any) => visibleTeamsFor(actor,store.teams);
const scopedTeamIds = (actor:any) => new Set(teamsForActor(actor).map(team=>team.id));
const canAccessTeamScope = (actor:any,teamId:string|null|undefined) => measureQueryStage('scopeCheck',()=>canAccessTeam(actor,teamId,store.teams));
const canAccessMemberScope = (actor:any,member:any) => measureQueryStage('scopeCheck',()=>canAccessMember(actor,member,store.teams));
const isBrandScopedAdmin = (actor:any) => isBrandAdmin(actor);
const isTeamAdmin = (actor:WorkbenchActor) => Boolean(actor.departmentAccess)||isAdmin(actor);
const canAdminTeam = (actor:WorkbenchActor,teamId:string|null|undefined) =>
  actor.departmentAccess?!!teamId&&actor.departmentAccess.teamIds.has(teamId):canAccessTeamScope(actor,teamId);
const canReadDepartmentMember = (actor:WorkbenchActor,member:StoredMember|undefined) =>
  !!member&&(member.role==='MANAGER'||member.role==='OPERATOR')&&!!member.teamId&&!!actor.departmentAccess?.teamIds.has(member.teamId);
const canAdminMember = (actor:WorkbenchActor,member:StoredMember|undefined) => actor.departmentAccess
  ?canReadDepartmentMember(actor,member)&&!(store.departments??[]).some(department=>department.headMemberId===member?.id)
  :canAccessMemberScope(actor,member);
const isOperatingDepartment = (actor:WorkbenchActor) => !!actor.departmentAccess&&!departmentContext.getStore()?.teamId;
const reportTeamScope = (actor:WorkbenchActor,requestedTeamId?:string) => {
  const department=isOperatingDepartment(actor)?actor.departmentAccess:undefined;
  const teamId=department?requestedTeamId:actor.role==='MANAGER'||actor.role==='OPERATOR'?actor.teamId:requestedTeamId;
  const teams=department?store.teams.filter(team=>department.teamIds.has(team.id)):teamsForActor(actor);
  const fixedBrand=department?.brand??adminBrand(actor)??((actor.role==='MANAGER'||actor.role==='OPERATOR')?store.teams.find(team=>team.id===actor.teamId)?.brand??'ZHENYAN':undefined);
  return {department,teamId,teams,fixedBrand,personal:actor.role==='OPERATOR'&&!department};
};
const validOrganizationBrand = (brand:unknown):brand is StoredTeam['brand']=>brand==='ZHENYAN'||brand==='YEMEI';
const organizationName = (name:unknown)=>typeof name==='string'?name.trim():'';
const libraryStorage = createLibraryStorage();
const libraryActorOf = (member:any) => ({id:member.id,role:member.role,teamId:member.teamId??null});
/**
 * 无权内容的统一返回。用 NOT_FOUND 而不是 FORBIDDEN，
 * 否则错误码本身就泄露了稿件是否存在。
 */
const LIBRARY_NOT_FOUND = {error:'NOT_FOUND'} as const;
/** 列表与详情共用的对外字段。只暴露业务索引，不含 object key 与正文。 */
const librarySummary = (resource:any,revision:any,favorited:boolean)=>({
  id:resource.id,brandScope:resource.brandScope,status:resource.status,category:resource.category,form:resource.form,
  title:resource.title,summary:resource.summary,tags:resource.tags??[],
  publishedAt:resource.publishedAt?resource.publishedAt.toISOString():null,
  updatedAt:resource.updatedAt.toISOString(),authorId:resource.authorId,
  statisticDate:resource.statisticDate??null,reviewNote:resource.reviewNote??null,
  hasCover:!!revision?.coverKey,favorited,revisionVersion:revision?.version??null,
});
const libraryCollectionSummary = (collection:any,itemCount:number,coverUrl:string|null)=>({
  id:collection.id,brandScope:collection.brandScope,title:collection.title,description:collection.description,
  itemCount,coverUrl,sort:collection.sort,updatedAt:collection.updatedAt.toISOString(),createdAt:collection.createdAt.toISOString(),
});
const libraryScopeLabel = (actor:any, scope:keyof typeof brandScopeLabels) =>
  isGlobalAdmin(actor) ? brandScopeLabels[scope] : scope==='SHARED' ? '共享资料' : '本品牌资料';
/** 请求体数组一律规范为非空 string[]，避免把未知值传到 Prisma 查询。 */
const collectionResourceIds = (value:unknown):string[] => Array.isArray(value)
  ? [...new Set(value.map((item)=>String(item).trim()).filter((item)=>item.length>0))].slice(0,60)
  : [];
const canSignIn = (member:Pick<StoredMember,'active'|'employmentStatus'>) =>
  member.active&&member.employmentStatus!=='LEFT';
const publicMember = (member: any) => ({ id:member.id, name:member.name, username:member.username, crmEmployeeId:member.crmEmployeeId, role:member.role, teamId:member.teamId, active:canSignIn(member), mustChangePassword:member.mustChangePassword, permissions:member.permissions??[], joinedAt:member.joinedAt,joinedAtSource:member.joinedAtSource??'MANUAL',employmentStatus:member.employmentStatus??(member.active===false?'LEFT':'IN_SERVICE'),leftAt:member.leftAt??null,managerAssignedAt:member.managerAssignedAt??null });
const passwordDigest = (password:string, salt:string) => scryptSync(password, salt, 64).toString('hex');
const setPassword = (member:any, password:string, mustChange=false) => { const salt=randomBytes(16).toString('hex'); member.passwordSalt=salt; member.passwordHash=passwordDigest(password,salt); member.mustChangePassword=mustChange; member.tokenVersion=(member.tokenVersion??0)+1; };
const validPassword = (member:any, password:string) => { if (!member.passwordHash || !member.passwordSalt) return false; const actual=Buffer.from(passwordDigest(password,member.passwordSalt),'hex'); const expected=Buffer.from(member.passwordHash,'hex'); return actual.length===expected.length && timingSafeEqual(actual,expected); };
const sessionSecret = () => new TextEncoder().encode(process.env.SESSION_SECRET ?? 'replace-this-session-secret');
const asShanghaiDate = (value:Date) => new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(value);
const shanghaiDate = () => asShanghaiDate(new Date());
const shanghaiMonth = () => shanghaiDate().slice(0,7);
const shiftMonth = (month:string,offset:number) => { const [year,value]=month.split('-').map(Number);const date=new Date(Date.UTC(year,value-1+offset,1));return `${date.getUTCFullYear()}-${String(date.getUTCMonth()+1).padStart(2,'0')}`; };
const shiftDate = (value:string,offset:number) => {const [year,month,day]=value.split('-').map(Number);const date=new Date(Date.UTC(year,month-1,day+offset));return date.toISOString().slice(0,10);};
const dispatchCheckDates=(date:string)=>[0,1,2,3].map(offset=>shiftDate(date,-offset));
const beijingMemberDate = (value?:string|null) => value ? asShanghaiDate(new Date(value)) : null;
const memberInPeriod = (member:any,startDate:string,endDate:string) => {
  const joinedAt=beijingMemberDate(member.joinedAt);
  const leftAt=beijingMemberDate(member.leftAt);
  return !!joinedAt&&joinedAt<=endDate&&(!leftAt||leftAt>=startDate);
};
// Unbound records archived on their manual start date do not contribute to CRM coverage.
const hasMissingDispatchBinding = (member:StoredMember) => !member.crmEmployeeId && !(
  !member.active && member.employmentStatus==='LEFT' && member.joinedAtSource==='MANUAL' &&
  member.leftAt && beijingMemberDate(member.joinedAt)===beijingMemberDate(member.leftAt)
);
const leaveDateError = (leaveDate:string,joinedAt:string) => {
  if(!/^\d{4}-\d{2}-\d{2}$/.test(leaveDate)||!Number.isFinite(Date.parse(leaveDate))||new Date(leaveDate).toISOString().slice(0,10)!==leaveDate)return 'INVALID_LEAVE_DATE';
  const joinedDate=beijingMemberDate(joinedAt);
  if(joinedDate&&leaveDate<joinedDate)return 'LEAVE_BEFORE_JOINED';
};
const markMemberLeft = (member:StoredMember,leaveDate:string) => {
  const previous={active:member.active,employmentStatus:member.employmentStatus,leftAt:member.leftAt,tokenVersion:member.tokenVersion};
  member.active=false;
  member.employmentStatus='LEFT';
  member.leftAt=new Date(leaveDate+'T00:00:00+08:00').toISOString();
  member.tokenVersion=(member.tokenVersion??0)+1;
  return ()=>Object.assign(member,previous);
};
const isCurrentTeamMember = (member:any) => member.active && member.employmentStatus !== 'LEFT';
const mapWithCrmConcurrency = async <T,R>(items:T[],load:(item:T)=>Promise<R>,limit=3):Promise<R[]> => {
  const results:R[]=[];
  for(let index=0;index<items.length;index+=limit) results.push(...await Promise.all(items.slice(index,index+limit).map(load)));
  return results;
};
const monthEnd = (month:string) => shiftDate(`${shiftMonth(month,1)}-01`,-1);
const snapshotCacheMs = (endDate:string) => endDate<shanghaiDate()?Math.max(300_000,new Date(`${shiftDate(shanghaiDate(),1)}T00:05:00+08:00`).getTime()-Date.now()):undefined;
const evidenceDirectory = () => resolve(process.env.EVIDENCE_DIR ?? resolve(dirname(resolve(process.env.DATA_FILE ?? '../../data/workbench.json')), 'evidence'));
const issueToken = (member:any) => new SignJWT({ username:member.username, role:member.role, version:member.tokenVersion??0 }).setProtectedHeader({alg:'HS256'}).setSubject(member.id).setIssuedAt().setExpirationTime('12h').sign(sessionSecret());

export class AuthMiddleware implements NestMiddleware {
  private jwks?: ReturnType<typeof createRemoteJWKSet>;
  private async getJwks(issuer:string) {
    if (this.jwks) return this.jwks;
    const discovery = await fetch(`${issuer.replace(/\/$/, '')}/.well-known/openid-configuration`);
    if (!discovery.ok) throw new Error('OIDC_DISCOVERY_FAILED');
    const metadata = await discovery.json() as { jwks_uri?:string };
    if (!metadata.jwks_uri) throw new Error('OIDC_JWKS_MISSING');
    this.jwks = createRemoteJWKSet(new URL(metadata.jwks_uri));
    return this.jwks;
  }
  private accept(req:Request,res:Response,next:NextFunction,member:ReturnType<typeof accountUser>){
    req.headers['x-demo-user']=member.id;
    const selected=req.headers['x-workbench-department-team'];
    if(selected===undefined)return next();
    const team=typeof selected==='string'&&managedDepartmentTeams(member,store.departments,store.teams).find(item=>item.id===selected);
    if(!team)return res.status(403).json({error:'DEPARTMENT_TEAM_FORBIDDEN'});
    return departmentContext.run({actorId:member.id,teamId:team.id},next);
  }
  async use(req: Request, res: Response, next: NextFunction) {
    const mode = process.env.AUTH_MODE ?? 'local';
    if (req.path.endsWith('/health') || req.path.endsWith('/auth/login') || req.path.endsWith('/internal/effectiveness-snapshot')) return next();
    if (mode === 'local') {
      const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
      if (!token) return res.status(401).json({ error:'UNAUTHENTICATED' });
      try {
        const { payload } = await jwtVerify(token, sessionSecret(), { algorithms:['HS256'] });
        const member = store.members.find((item) => item.id === payload.sub && canSignIn(item));
        if (!member || Number(payload.version) !== (member.tokenVersion??0)) return res.status(401).json({ error:'SESSION_REVOKED' });
        return this.accept(req,res,next,member);
      } catch { return res.status(401).json({ error:'INVALID_TOKEN' }); }
    }
    if (mode !== 'oidc') return res.status(503).json({ error:'AUTH_NOT_CONFIGURED' });
    const issuer = process.env.CASDOOR_ISSUER; const audience = process.env.CASDOOR_AUDIENCE;
    const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
    if (!issuer || !audience || !token) return res.status(401).json({ error:'UNAUTHENTICATED' });
    try {
      const { payload } = await jwtVerify(token, await this.getJwks(issuer), { issuer, audience });
      const username = normalizeUsername(payload.preferred_username ?? payload.name);
      const member = store.members.find((item) => canSignIn(item) && (item.authSubject === payload.sub || (!item.authSubject && normalizeUsername(item.username) === username)));
      if (!member) return res.status(403).json({ error:'ACCOUNT_NOT_BOUND' });
      if (!member.authSubject) { member.authSubject = payload.sub ?? null; await store.save(); }
      return this.accept(req,res,next,member);
    } catch {
      return res.status(401).json({ error:'INVALID_TOKEN' });
    }
  }
}

@Controller('api')
export class ApiController {
  private readonly crm = new CrmGatewayClient();
  private readonly managementRefreshes = new ManagementRefreshes();
  private readonly loginAttempts = new Map<string,{count:number; lockedUntil:number}>();
  private readonly effectivenessCache = new Map<string,{expiresAt:number;value:any}>();
  private dispatchWarningRun?:Promise<void>;
  private readonly yesterdayLeadCompletionCache = new Map<string,{expiresAt:number;vacationKey:string;value:any}>();
  private readonly adminYesterdayBriefingCache = new Map<string,{expiresAt:number;value:any}>();
  private readonly briefingDirectionCache = new Map<string,{expiresAt:number;value:any}>();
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
  private async audit(id:string|undefined,action:string,resource:string,resourceId?:string,details?:Record<string,unknown>){try{await store.audit(currentUser(id),action,resource,resourceId,details);}catch(error){console.error('Audit log write failed',error);}}
  private runtimeFile(path:string){try{return JSON.parse(readFileSync(path,'utf8'));}catch{return null;}}
  private async syncJoinedAt(members:typeof store.members){const bound=members.filter((member)=>member.crmEmployeeId);if(!bound.length)return 0;try{const profiles=await this.crm.employees(bound.map((member)=>member.crmEmployeeId!));const byId=new Map(profiles.map((item)=>[item.crmEmployeeId,item.createdAt]));let changed=0;for(const member of bound){const date=byId.get(member.crmEmployeeId!);if(!date)continue;const joinedAt=new Date(`${date}T00:00:00+08:00`).toISOString();if(member.joinedAt!==joinedAt||member.joinedAtSource!=='CRM'){member.joinedAt=joinedAt;member.joinedAtSource='CRM';changed++;}}if(changed)await store.save();return changed;}catch(error){console.error('CRM employee joined-at sync failed',error);return 0;}}
  @Get('health') health() { return { status: 'ok', time: new Date().toISOString() }; }
  async runAutomaticInspection(){return withCrmPriority('background',async()=>{const sourceDate=shiftDate(shanghaiDate(),-1),existing=await store.inspectionRun(sourceDate);if(existing?.status==='COMPLETED')return existing;await store.startInspection(sourceDate);const admin=store.members.find(member=>member.active&&member.role==='SUPER_ADMIN');let completed=0;try{for(const team of store.teams){await this.calculateManagerDashboard(admin?.id,sourceDate,team.id,true);completed++;}return await store.finishInspection(sourceDate,'COMPLETED',completed);}catch(error){await store.finishInspection(sourceDate,'FAILED',completed,error instanceof Error?error.message:'UNKNOWN_ERROR');throw error;}});}
  @Post('evidence-files')
  @UseInterceptors(FileInterceptor('file',{storage:diskStorage({destination:(_req,_file,done)=>{const dir=evidenceDirectory();mkdirSync(dir,{recursive:true});done(null,dir);},filename:(_req,file,done)=>done(null,`${randomUUID()}${extname(file.originalname).toLowerCase()}`)}),limits:{fileSize:12*1024*1024},fileFilter:(_req,file,done)=>done(null,/^(image\/(jpeg|png|webp)|audio\/(mpeg|mp4|wav|x-m4a)|application\/pdf)$/.test(file.mimetype))}))
  async uploadEvidence(@Headers('x-demo-user') id:string|undefined,@UploadedFile() file:any){const actor=currentUser(id);if(!file)return {error:'INVALID_EVIDENCE_FILE'};const item=await store.createEvidenceFile({id:randomUUID(),ownerId:actor.id,teamId:actor.teamId,originalName:String(file.originalname).slice(0,180),storedName:file.filename,mimeType:file.mimetype,sizeBytes:file.size});await this.audit(id,'EVIDENCE_UPLOAD','EVIDENCE_FILE',item.id,{mimeType:item.mimeType,sizeBytes:item.sizeBytes});return {id:item.id,name:item.originalName,mimeType:item.mimeType,sizeBytes:item.sizeBytes,url:`/evidence-files/${item.id}`};}
  @Get('evidence-files/:fileId') async evidenceFile(@Headers('x-demo-user') id:string|undefined,@Param('fileId') fileId:string,@Res() res:Response){const actor=currentUser(id),item=await store.evidenceFile(fileId);if(!item||actor.role==='OPERATOR'&&item.ownerId!==actor.id||actor.role==='MANAGER'&&item.teamId!==actor.teamId||isBrandScopedAdmin(actor)&&!canAccessTeamScope(actor,item.teamId))return res.status(404).json({error:'NOT_FOUND'});return res.type(item.mimeType).download(resolve(evidenceDirectory(),item.storedName),item.originalName);}
  @Post('auth/login') async login(@Body() body:any,@Headers('x-workbench-device') deviceHeader?:string) {
    const username=normalizeUsername(body.username); const password=String(body.password??''); const deviceId=String(deviceHeader??'unknown-device').slice(0,120);const attemptKey=`${username}:${deviceId}`,attempt=this.loginAttempts.get(attemptKey);
    if (attempt && attempt.lockedUntil>Date.now()) return { error:'ACCOUNT_TEMPORARILY_LOCKED' };
    const member=store.members.find((item)=>normalizeUsername(item.username)===username);
    if (!member || !canSignIn(member) || !validPassword(member,password)) { const count=(attempt?.count??0)+1; this.loginAttempts.set(attemptKey,{count:count>=5?0:count,lockedUntil:count>=5?Date.now()+15*60_000:0}); return { error:'INVALID_CREDENTIALS' }; }
    this.loginAttempts.delete(attemptKey); return { token:await issueToken(member), user:publicMember(member) };
  }
  @Post('auth/change-password') async changePassword(@Headers('x-demo-user') id:string|undefined,@Body() body:any) {
    const member=accountUser(id); const current=String(body.currentPassword??''); const next=String(body.newPassword??'');
    if (!validPassword(member,current)) return { error:'CURRENT_PASSWORD_INCORRECT' };
    if (next.length<8) return { error:'PASSWORD_TOO_SHORT' };
    setPassword(member,next,false); await store.save(); await this.audit(id,'PASSWORD_CHANGE','MEMBER',member.id); return { token:await issueToken(member), user:publicMember(member) };
  }
  @Get('me') me(@Headers('x-demo-user') id?: string) {
    const user=currentUser(id),account=accountUser(id);
    return {...publicMember(user),departmentLead:store.departments?.some(department=>leadsDepartment(account,department,store.teams))??false,
      departmentAdmin:!!user.departmentAccess,departmentBrand:user.departmentAccess?.brand,
      ownManagerTeamId:account.role==='MANAGER'?account.teamId:null,
      departmentTeamId:departmentContext.getStore()?.teamId??null};
  }
  @Get('companies') companies() { return [company]; }
  @Get('teams') listTeams(@Headers('x-demo-user') id?: string) {
    const actor=currentUser(id);
    return isOperatingDepartment(actor)?store.teams.filter(team=>canAdminTeam(actor,team.id)):visibleTeams(actor,store.teams);
  }
  @Get('departments') listDepartments(@Headers('x-demo-user') id?:string) {
    const actor=currentUser(id);
    if(isOperatingDepartment(actor))return store.departments.filter(department=>actor.departmentAccess?.departmentIds.has(department.id));
    const ownDepartment=store.teams.find(team=>team.id===actor.teamId)?.departmentId;
    return store.departments.filter(department=>canViewDepartment(actor,department,store.teams)||department.id===ownDepartment);
  }
  @Get('departments/managed-teams') listManagedDepartmentTeams(@Headers('x-demo-user') id?:string) {
    return managedDepartmentTeams(accountUser(id),store.departments,store.teams);
  }
  @Get('members') listMembers(@Headers('x-demo-user') id?: string) {
    const user = currentUser(id);
    return (isOperatingDepartment(user)?store.members.filter(member=>canReadDepartmentMember(user,member)):
      isGlobalAdmin(user) ? store.members : isBrandScopedAdmin(user) ? store.members.filter((member)=>canAccessMemberScope(user,member)) : store.members.filter((m) => m.teamId === user.teamId)).map(publicMember);
  }
  @Get('admin/leave-requests') listLeaveRequests(@Headers('x-demo-user') id?:string,@Query('status') status?:string) {
    const actor=currentUser(id);if(actor.role==='OPERATOR'&&!actor.departmentAccess)return {error:'FORBIDDEN'};
    const visible=store.leaveRequests.filter(request=>isGlobalAdmin(actor)||canAdminTeam(actor,request.teamId)).filter(request=>!status||request.status===status);
    return visible.map((request)=>{const member=store.members.find(item=>item.id===request.memberId),requester=store.members.find(item=>item.id===request.requestedBy),reviewer=store.members.find(item=>item.id===request.reviewerId);return {...request,memberName:member?.name??'已删除成员',memberUsername:member?.username??'',requesterName:requester?.name??'未知发起人',reviewerName:reviewer?.name??null};});
  }
  @Post('admin/members/:id/leave-requests') async createLeaveRequest(@Headers('x-demo-user') id:string|undefined,@Param('id') memberId:string,@Body() body:any) {
    const actor=currentUser(id);if(!actor.departmentAccess&&(actor.role!=='MANAGER'||!actor.teamId))return {error:'FORBIDDEN'};
    const member=store.members.find(item=>item.id===memberId);if(!member?.teamId||member.role!=='OPERATOR'||!member.active||member.employmentStatus==='LEFT'||
       (actor.departmentAccess?!canAdminMember(actor,member):member.teamId!==actor.teamId))return {error:'OUTSIDE_TEAM'};
    const leaveDate=String(body?.leaveDate??'');
    const dateError=leaveDateError(leaveDate,member.joinedAt);
    if(dateError)return {error:dateError};
    if(store.leaveRequests.some(request=>request.memberId===member.id&&request.status==='PENDING'))return {error:'LEAVE_REQUEST_PENDING'};
    const request={id:randomUUID(),memberId:member.id,teamId:member.teamId,requestedBy:actor.id,leaveDate,status:'PENDING' as const,submittedAt:new Date().toISOString(),reviewerId:null,reviewedAt:null,reviewNote:null};
    store.leaveRequests.push(request);await store.save();await this.audit(id,'LEAVE_REQUEST_CREATE','LEAVE_REQUEST',request.id,{memberId:member.id,teamId:member.teamId,leaveDate});return request;
  }
  @Post('admin/members/:id/confirm-leave') async confirmMemberLeave(
    @Headers('x-demo-user') id:string|undefined,@Param('id') memberId:string,@Body() body:any,
  ) {
    const actor=currentUser(id);
    if(!isGlobalAdmin(actor))return {error:'FORBIDDEN'};
    if(body?.confirmed!==true)return {error:'LEAVE_CONFIRMATION_REQUIRED'};
    const member=store.members.find(item=>item.id===memberId);
    if(!member)return {error:'MEMBER_NOT_FOUND'};
    if(!member.teamId||!canAccessTeamScope(actor,member.teamId)||(member.role!=='OPERATOR'&&member.role!=='MANAGER'))return {error:'INVALID_LEAVE_MEMBER'};
    if(member.employmentStatus==='LEFT')return {error:'MEMBER_ALREADY_LEFT'};
    const leaveDate=String(body.leaveDate??'');
    const dateError=leaveDateError(leaveDate,member.joinedAt);
    if(dateError)return {error:dateError};
    if(leaveDate>shanghaiDate())return {error:'LEAVE_DATE_IN_FUTURE'};

    const pending=store.leaveRequests.find(item=>item.memberId===memberId&&item.status==='PENDING');
    if(pending&&pending.teamId!==member.teamId)return {error:'LEAVE_REQUEST_TEAM_CHANGED'};
    const now=new Date().toISOString();
    const request:StoredLeaveRequest=pending??{
      id:randomUUID(),memberId,teamId:member.teamId,requestedBy:actor.id,leaveDate,submittedAt:now,
      status:'PENDING',reviewerId:null,reviewedAt:null,reviewNote:null,
    };
    const previousRequest=pending?{...pending}:undefined;
    Object.assign(request,{leaveDate,status:'APPROVED',reviewerId:actor.id,reviewedAt:now,reviewNote:'总超管直接确认离职'});
    if(!pending)store.leaveRequests.unshift(request);
    const undoMemberChange=markMemberLeft(member,leaveDate);
    try {
      await store.save({requireRecoveryFile:false});
    } catch(error) {
      undoMemberChange();
      if(previousRequest)Object.assign(request,previousRequest);
      else store.leaveRequests.splice(store.leaveRequests.indexOf(request),1);
      throw error;
    }
    await this.audit(id,'LEAVE_REQUEST_DIRECT_APPROVE','LEAVE_REQUEST',request.id,{
      memberId,teamId:request.teamId,leaveDate,previousRequestedDate:previousRequest?.leaveDate,
    });
    return {...request,member:publicMember(member)};
  }
  @Patch('admin/leave-requests/:id') async reviewLeaveRequest(@Headers('x-demo-user') id:string|undefined,@Param('id') requestId:string,@Body() body:any) {
    const actor=currentUser(id);if(!isTeamAdmin(actor))return {error:'FORBIDDEN'};
    const request=store.leaveRequests.find(item=>item.id===requestId);if(!request)return {error:'NOT_FOUND'};if(request.status!=='PENDING')return {error:'LEAVE_REQUEST_ALREADY_REVIEWED'};
    if(!canAdminTeam(actor,request.teamId))return {error:'OUTSIDE_SCOPE'};
    const decision=String(body.decision??'');if(decision!=='APPROVE'&&decision!=='REJECT')return {error:'INVALID_LEAVE_DECISION'};
    const member=store.members.find(item=>item.id===request.memberId);
    if(actor.departmentAccess&&!canAdminMember(actor,member))return {error:'OUTSIDE_SCOPE'};
    if(decision==='APPROVE'&&(!member||member.teamId!==request.teamId||member.employmentStatus==='LEFT')) {
      return {error:!member?'MEMBER_NOT_FOUND':member.teamId!==request.teamId?'LEAVE_REQUEST_TEAM_CHANGED':'MEMBER_ALREADY_LEFT'};
    }
    const previousRequest={...request};
    request.status=decision==='APPROVE'?'APPROVED':'REJECTED';request.reviewerId=actor.id;request.reviewedAt=new Date().toISOString();request.reviewNote=String(body.reviewNote??'').trim().slice(0,500)||null;
    const undoMemberChange=decision==='APPROVE'&&member?markMemberLeft(member,request.leaveDate):undefined;
    try {
      await store.save({requireRecoveryFile:false});
    } catch(error) {
      Object.assign(request,previousRequest);
      undoMemberChange?.();
      throw error;
    }
    await this.audit(id,decision==='APPROVE'?'LEAVE_REQUEST_APPROVE':'LEAVE_REQUEST_REJECT','LEAVE_REQUEST',request.id,{memberId:request.memberId,teamId:request.teamId,leaveDate:request.leaveDate,reviewNote:request.reviewNote});
    return {...request,member:member?publicMember(member):null};
  }
  @Get('member-vacations') async memberVacations(@Headers('x-demo-user') id:string|undefined,@Query('startDate') startDate=shanghaiDate(),@Query('endDate') endDate=shiftDate(shanghaiDate(),30),@Query('teamId') requestedTeamId?:string) {
    const actor=currentUser(id);if(actor.role==='OPERATOR'&&!actor.departmentAccess)return {error:'FORBIDDEN'};if(!/^\d{4}-\d{2}-\d{2}$/.test(startDate)||!/^\d{4}-\d{2}-\d{2}$/.test(endDate)||startDate>endDate)return {error:'INVALID_DATE_RANGE'};
    const teamId=actor.departmentAccess?(requestedTeamId??departmentContext.getStore()?.teamId):actor.role==='MANAGER'?actor.teamId:requestedTeamId;
    if(teamId&&!canAdminTeam(actor,teamId))return {error:'OUTSIDE_SCOPE'};
    const rows=await store.memberVacations({teamId:teamId??undefined,teamIds:actor.departmentAccess?[...actor.departmentAccess.teamIds]:undefined,startDate,endDate});return rows.map(item=>{const member=store.members.find(value=>value.id===item.memberId);return {...item,memberName:member?.name??'已删除成员',memberUsername:member?.username??'—'};});
  }
  @Post('member-vacations') async createMemberVacation(@Headers('x-demo-user') id:string|undefined,@Body() body:any) {
    const actor=currentUser(id);if(actor.role==='OPERATOR'&&!actor.departmentAccess)return {error:'FORBIDDEN'};const member=store.members.find(item=>item.id===String(body.memberId));const startDate=String(body.startDate??''),endDate=String(body.endDate??'');
    if(!member||member.role!=='OPERATOR'||!member.active||member.employmentStatus==='LEFT'||!/^\d{4}-\d{2}-\d{2}$/.test(startDate)||!/^\d{4}-\d{2}-\d{2}$/.test(endDate)||startDate>endDate)return {error:'INVALID_VACATION'};
    if(!canAdminMember(actor,member))return {error:'OUTSIDE_SCOPE'};
    const item=await store.createMemberVacation({memberId:member.id,teamId:member.teamId!,startDate,endDate,note:String(body.note??'').trim().slice(0,200)||null,createdBy:actor.id});await this.audit(id,'MEMBER_VACATION_CREATE','MEMBER_VACATION',item.id,{memberId:member.id,teamId:member.teamId,startDate,endDate});return {...item,memberName:member.name,memberUsername:member.username};
  }
  @Delete('member-vacations/:id') async deleteMemberVacation(@Headers('x-demo-user') id:string|undefined,@Param('id') vacationId:string) {
    const actor=currentUser(id);if(actor.role==='OPERATOR'&&!actor.departmentAccess)return {error:'FORBIDDEN'};const item=(await store.memberVacations({})).find(value=>value.id===vacationId);if(!item)return {error:'NOT_FOUND'};if(!canAdminTeam(actor,item.teamId))return {error:'OUTSIDE_SCOPE'};await store.deleteMemberVacation(item.id);await this.audit(id,'MEMBER_VACATION_DELETE','MEMBER_VACATION',item.id,{memberId:item.memberId,teamId:item.teamId,startDate:item.startDate,endDate:item.endDate});return {success:true};
  }
  @Get('management-reviews') async managementReviews(@Headers('x-demo-user') id?:string,@Query('date') date=shanghaiDate()) {
    const actor=currentUser(id);if(actor.role==='OPERATOR')return {error:'FORBIDDEN'};if(!/^\d{4}-\d{2}-\d{2}$/.test(date))return {error:'INVALID_DATE'};
    return store.managementReviews({date,teamId:actor.role==='MANAGER'?actor.teamId??undefined:undefined,managerId:actor.role==='MANAGER'?actor.id:undefined});
  }
  @Get('management-alert-rules') async managementAlertRules(@Headers('x-demo-user') id?:string) {
    const actor=currentUser(id);if(actor.role==='OPERATOR')return {error:'FORBIDDEN'};
    return store.managementAlertRules();
  }
  @Patch('management-alert-rules/:dimension') async saveManagementAlertRule(@Headers('x-demo-user') id:string|undefined,@Param('dimension') dimension:string,@Body() body:any) {
    const actor=currentUser(id);if(actor.role!=='SUPER_ADMIN')return {error:'FORBIDDEN'};
    if(!['ACCOUNT_COUNT','PRIVATE_MESSAGES','SPEECH_QUALITY'].includes(dimension))return {error:'INVALID_DIMENSION'};
    const benchmarkType=String(body.benchmarkType??'TEAM_AVERAGE');if(!['TEAM_AVERAGE','BRAND_AVERAGE','FIXED'].includes(benchmarkType))return {error:'INVALID_BENCHMARK'};
    const fixedValue=body.fixedValue===null||body.fixedValue===undefined?null:Number(body.fixedValue),yellowRatio=Number(body.yellowRatio),redRatio=Number(body.redRatio),minimumSample=Number(body.minimumSample??0);
    if(!Number.isFinite(yellowRatio)||!Number.isFinite(redRatio)||yellowRatio<=0||redRatio<0||redRatio>=yellowRatio||yellowRatio>2||!Number.isFinite(minimumSample)||minimumSample<0||(benchmarkType==='FIXED'&&(!Number.isFinite(fixedValue)||Number(fixedValue)<=0)))return {error:'INVALID_RULE'};
    const scopeType=String(body.scopeType??'GLOBAL'),requestedScopeId=String(body.scopeId??'GLOBAL');if(!['GLOBAL','BRAND','TEAM'].includes(scopeType))return {error:'INVALID_SCOPE'};const scopeId=scopeType==='GLOBAL'?'GLOBAL':requestedScopeId;if(scopeType==='BRAND'&&!['ZHENYAN','YEMEI'].includes(scopeId)||scopeType==='TEAM'&&!store.teams.some(team=>team.id===scopeId))return {error:'INVALID_SCOPE'};
    const result=await store.upsertManagementAlertRule({id:`alert-rule-${scopeId.toLowerCase()}-${dimension.toLowerCase()}`,dimension,scopeType,scopeId,benchmarkType,fixedValue,redRatio,yellowRatio,minimumSample,enabled:body.enabled!==false,updatedBy:actor.id});await this.audit(id,'MANAGEMENT_ALERT_RULE_UPDATE','MANAGEMENT_ALERT_RULE',result.id,{dimension,scopeType,scopeId,benchmarkType,version:result.version});return result;
  }
  @Patch('management-alert-states/:stateId/action') async managementAlertAction(@Headers('x-demo-user') id:string|undefined,@Param('stateId') stateId:string,@Body() body:any){const actor=currentUser(id);if(actor.role==='OPERATOR')return {error:'FORBIDDEN'};const teamIds=actor.role==='MANAGER'?(actor.teamId?[actor.teamId]:[]):teamsForActor(actor).map(team=>team.id);const state=(await Promise.all(teamIds.map(teamId=>store.managementAlertStates(teamId)))).flat().find(item=>item.id===stateId);if(!state)return {error:'NOT_FOUND'};const disposition=String(body.disposition);if(!['ACTIVE','IGNORED','SNOOZED'].includes(disposition))return {error:'INVALID_DISPOSITION'};const reason=String(body.reason??'').trim();if(disposition!=='ACTIVE'&&!reason)return {error:'REASON_REQUIRED'};const snoozedUntil=disposition==='SNOOZED'?String(body.snoozedUntil??''):'';if(disposition==='SNOOZED'&&!/^\d{4}-\d{2}-\d{2}$/.test(snoozedUntil))return {error:'INVALID_DATE'};const result=await store.handleManagementAlertState(state.id,{disposition,snoozedUntil:snoozedUntil||null,actionReason:reason||'恢复处理',actionBy:actor.id});await this.audit(id,'MANAGEMENT_ALERT_ACTION','MANAGEMENT_ALERT_STATE',state.id,{disposition,snoozedUntil,reason});return result;}
  @Post('management-reviews') async saveManagementReview(@Headers('x-demo-user') id:string|undefined,@Body() body:any) {
    const actor=currentUser(id);if(actor.role!=='MANAGER'||!actor.teamId)return {error:'FORBIDDEN'};const date=String(body.date??shanghaiDate());
    const issueSummary=String(body.issueSummary??'').trim(),actions=String(body.actions??'').trim(),tomorrowPlan=String(body.tomorrowPlan??'').trim();const followUpMemberIds:string[]=[...new Set<string>((Array.isArray(body.followUpMemberIds)?body.followUpMemberIds:[]).map((value:unknown)=>String(value)))];
    if(date!==shanghaiDate())return {error:'ONLY_TODAY_ALLOWED'};if(!issueSummary||!actions||!tomorrowPlan)return {error:'REVIEW_FIELDS_REQUIRED'};
    const teamMemberIds=new Set(store.members.filter((member)=>member.active&&member.teamId===actor.teamId&&member.role!=='SUPER_ADMIN').map((member)=>member.id));if(followUpMemberIds.some((memberId)=>!teamMemberIds.has(memberId)))return {error:'OUTSIDE_TEAM'};
    const review=await store.upsertManagementReview({id:`${date}:${actor.id}:${actor.teamId}`,date,managerId:actor.id,teamId:actor.teamId,issueSummary,actions,followUpMemberIds,tomorrowPlan,submittedAt:new Date()});await this.audit(id,'MANAGEMENT_REVIEW_SAVE','MANAGEMENT_REVIEW',review.id,{date,teamId:actor.teamId,followUpCount:followUpMemberIds.length});return review;
  }
  @Get('apps') listApps(@Headers('x-demo-user') id?: string) {
    const user = currentUser(id);
    return store.apps.filter((app) => app.enabled && (app.roles.includes(user.role) || isBrandScopedAdmin(user) && app.roles.includes('SUPER_ADMIN')) && (!app.teamIds.length || (!!user.teamId && (app.teamIds as string[]).includes(user.teamId)))).sort((a,b) => a.sort-b.sort);
  }
  @Get('battle-steps') battleSteps(@Headers('x-demo-user') id?:string) {
    const user=currentUser(id);return store.battleSteps.filter((step)=>step.enabled&&(!step.teamIds.length||!!user.teamId&&(step.teamIds as string[]).includes(user.teamId))).sort((a,b)=>a.sort-b.sort);
  }
  @Get('admin/battle-steps') adminBattleSteps(@Headers('x-demo-user') id?:string) { return currentUser(id).role==='SUPER_ADMIN'?[...store.battleSteps].sort((a,b)=>a.sort-b.sort):{error:'FORBIDDEN'}; }
  @Post('admin/battle-steps') async createBattleStep(@Headers('x-demo-user') id:string|undefined,@Body() body:any) {
    if(currentUser(id).role!=='SUPER_ADMIN')return {error:'FORBIDDEN'};
    const step={id:`battle-${Date.now()}`,title:String(body.title??'').trim(),description:String(body.description??'').trim(),completionType:String(body.completionType??'METRIC'),metricCode:body.metricCode??null,threshold:Number(body.threshold??1),actionType:String(body.actionType??'NONE'),appId:body.appId??null,teamIds:body.teamIds??[],sort:Number(body.sort??store.battleSteps.length+1),enabled:body.enabled!==false};
    if(!step.title)return {error:'TITLE_REQUIRED'};store.battleSteps.push(step);await store.save();await this.audit(id,'BATTLE_STEP_CREATE','BATTLE_STEP',step.id,{title:step.title});return step;
  }
  @Patch('admin/battle-steps/:id') async updateBattleStep(@Headers('x-demo-user') id:string|undefined,@Param('id') stepId:string,@Body() body:any) {
    if(currentUser(id).role!=='SUPER_ADMIN')return {error:'FORBIDDEN'};const step=store.battleSteps.find((item)=>item.id===stepId);if(!step)return {error:'NOT_FOUND'};Object.assign(step,{...body,id:step.id,threshold:body.threshold===undefined?step.threshold:Number(body.threshold),sort:body.sort===undefined?step.sort:Number(body.sort)});await store.save();await this.audit(id,'BATTLE_STEP_UPDATE','BATTLE_STEP',step.id,{title:step.title});return step;
  }
  @Delete('admin/battle-steps/:id') async deleteBattleStep(@Headers('x-demo-user') id:string|undefined,@Param('id') stepId:string) {
    if(currentUser(id).role!=='SUPER_ADMIN')return {error:'FORBIDDEN'};const index=store.battleSteps.findIndex((item)=>item.id===stepId);if(index<0)return {error:'NOT_FOUND'};const [step]=store.battleSteps.splice(index,1);await store.save();await this.audit(id,'BATTLE_STEP_DELETE','BATTLE_STEP',step.id,{title:step.title});return {success:true};
  }
  @Get('learning/modules') learningModules(@Headers('x-demo-user') id?:string) {
    const user=currentUser(id);const completed=new Map(store.learningProgress.filter((item)=>item.userId===user.id).map((item)=>[item.moduleId,item.completedAt]));return store.learningSubmissions({userId:user.id}).then((submissions)=>{const submitted=new Map(submissions.map((item)=>[item.moduleId,item]));return store.learningModules.filter((item)=>item.enabled&&(!item.teamIds.length||!!user.teamId&&(item.teamIds as string[]).includes(user.teamId))).sort((a,b)=>a.sort-b.sort).map((item)=>({...item,completedAt:completed.get(item.id)??null,submission:submitted.get(item.id)??null}));});
  }
  @Post('learning/modules/:id/complete') async completeLearning(@Headers('x-demo-user') id:string|undefined,@Param('id') moduleId:string) {
    const user=currentUser(id);const module=store.learningModules.find((item)=>item.id===moduleId&&item.enabled);if(!module)return {error:'NOT_FOUND'};if(module.assessmentType!=='SELF')return {error:'ASSESSMENT_REQUIRED'};if(!store.learningProgress.some((item)=>item.userId===user.id&&item.moduleId===moduleId))store.learningProgress.push({id:`learning-progress-${Date.now()}`,userId:user.id,moduleId,completedAt:new Date().toISOString()});await store.save();await this.audit(id,'LEARNING_COMPLETE','LEARNING_MODULE',moduleId);return {success:true};
  }
  @Post('learning/modules/:id/submit') async submitLearning(@Headers('x-demo-user') id:string|undefined,@Param('id') moduleId:string,@Body() body:any) {const user=currentUser(id);if(user.role==='SUPER_ADMIN'||!user.teamId)return {error:'FORBIDDEN'};const module=store.learningModules.find((item)=>item.id===moduleId&&item.enabled);const answer=String(body.answer??'').trim();if(!module)return {error:'NOT_FOUND'};if(answer.length<10)return {error:'ANSWER_TOO_SHORT'};const result=await store.upsertLearningSubmission({id:`learning:${user.id}:${moduleId}`,userId:user.id,moduleId,teamId:user.teamId,answer});await this.audit(id,'LEARNING_SUBMIT','LEARNING_SUBMISSION',result.id,{moduleId});return result;}
  @Get('learning/submissions') async learningSubmissions(@Headers('x-demo-user') id?:string) {const actor=currentUser(id);if(actor.role==='OPERATOR')return store.learningSubmissions({userId:actor.id});const items=await store.learningSubmissions({teamId:actor.role==='MANAGER'?actor.teamId??undefined:undefined});return isBrandScopedAdmin(actor)?items.filter((item)=>canAccessTeamScope(actor,item.teamId)):items;}
  @Patch('learning/submissions/:id/review') async reviewLearning(@Headers('x-demo-user') id:string|undefined,@Param('id') submissionId:string,@Body() body:any) {const actor=currentUser(id);if(!canManage(actor.role))return {error:'FORBIDDEN'};const items=await store.learningSubmissions({teamId:actor.role==='MANAGER'?actor.teamId??undefined:undefined});const item=items.find((value)=>value.id===submissionId);if(!item||isBrandScopedAdmin(actor)&&!canAccessTeamScope(actor,item.teamId))return {error:'NOT_FOUND'};const status=body.approved===true?'APPROVED':'REJECTED',feedback=String(body.feedback??'').trim();if(status==='REJECTED'&&!feedback)return {error:'FEEDBACK_REQUIRED'};const result=await store.reviewLearningSubmission(submissionId,{status,reviewerId:actor.id,feedback});if(status==='APPROVED'&&!store.learningProgress.some((value)=>value.userId===item.userId&&value.moduleId===item.moduleId)){store.learningProgress.push({id:`learning-progress-${Date.now()}`,userId:item.userId,moduleId:item.moduleId,completedAt:new Date().toISOString()});await store.save();}await this.audit(id,'LEARNING_REVIEW','LEARNING_SUBMISSION',submissionId,{status});return result;}
  @Get('admin/learning/modules') adminLearningModules(@Headers('x-demo-user') id?:string) {return currentUser(id).role==='SUPER_ADMIN'?[...store.learningModules].sort((a,b)=>a.sort-b.sort):{error:'FORBIDDEN'};}
  @Post('admin/learning/modules') async createLearningModule(@Headers('x-demo-user') id:string|undefined,@Body() body:any) {
    if(currentUser(id).role!=='SUPER_ADMIN')return {error:'FORBIDDEN'};const item={id:`learn-${Date.now()}`,stage:String(body.stage??'基础学习').trim(),title:String(body.title??'').trim(),description:String(body.description??'').trim(),content:String(body.content??'').trim(),appId:body.appId??null,teamIds:body.teamIds??[],sort:Number(body.sort??store.learningModules.length+1),enabled:body.enabled!==false,assessmentType:String(body.assessmentType??'REVIEW'),passStandard:String(body.passStandard??'').trim()};if(!item.title||!item.passStandard)return {error:'TITLE_AND_STANDARD_REQUIRED'};store.learningModules.push(item);await store.save();await this.audit(id,'LEARNING_MODULE_CREATE','LEARNING_MODULE',item.id,{title:item.title});return item;
  }
  @Patch('admin/learning/modules/:id') async updateLearningModule(@Headers('x-demo-user') id:string|undefined,@Param('id') moduleId:string,@Body() body:any) {
    if(currentUser(id).role!=='SUPER_ADMIN')return {error:'FORBIDDEN'};const item=store.learningModules.find((module)=>module.id===moduleId);if(!item)return {error:'NOT_FOUND'};Object.assign(item,{...body,id:item.id,sort:body.sort===undefined?item.sort:Number(body.sort)});await store.save();await this.audit(id,'LEARNING_MODULE_UPDATE','LEARNING_MODULE',item.id,{title:item.title});return item;
  }
  @Delete('admin/learning/modules/:id') async deleteLearningModule(@Headers('x-demo-user') id:string|undefined,@Param('id') moduleId:string) {
    if(currentUser(id).role!=='SUPER_ADMIN')return {error:'FORBIDDEN'};const index=store.learningModules.findIndex((item)=>item.id===moduleId);if(index<0)return {error:'NOT_FOUND'};const [item]=store.learningModules.splice(index,1);for(let i=store.learningProgress.length-1;i>=0;i--)if(store.learningProgress[i].moduleId===moduleId)store.learningProgress.splice(i,1);await store.save();await this.audit(id,'LEARNING_MODULE_DELETE','LEARNING_MODULE',moduleId,{title:item.title});return {success:true};
  }
  // ---------- 学习库 ----------
  // 每一步都独立校验品牌与状态：列表、搜索、详情、收藏、审核、上传授权、媒体读取地址。
  // 仅在前端隐藏选项不算隔离，因此这里不依赖页面传来的品牌或权限参数。
  @Get('learning-library/options') libraryOptions(@Headers('x-demo-user') id?:string) {
    const actor=currentUser(id),me=libraryActorOf(actor);
    const writable=writableBrandScopes(me,store.teams);
    return {categories:resourceCategories,forms:resourceForms,
      scopes:readableBrandScopes(me,store.teams).map((code)=>({code,label:libraryScopeLabel(actor,code)})),
      // writableScope 是单值时代的兼容字段：只有一个可投范围时给出它，多选时交给 writableScopes。
      writableScope:writable.length===1?writable[0]:null,
      writableScopes:writable.map((code)=>({code,label:libraryScopeLabel(actor,code)})),
      choosesBrandScope:choosesBrandScope(me),
      publishesDirectly:publishesDirectly(me),
      limits:uploadLimits,canReview:isAdmin(actor),canManageCollections:isAdmin(actor)};
  }
  @Get('learning-library/collections') async libraryCollectionList(@Headers('x-demo-user') id:string|undefined) {
    const actor=currentUser(id),me=libraryActorOf(actor);
    const rows=await store.libraryCollections({brandScope:{in:readableBrandScopes(me,store.teams)}},{orderBy:[{sort:'asc'},{updatedAt:'desc'}],take:100});
    const entries=await store.libraryCollectionItemsForCollections(rows.map((collection)=>collection.id));
    const resourceIds=[...new Set(entries.map((entry)=>entry.resourceId))];
    const resources=resourceIds.length?await store.libraryResources({id:{in:resourceIds}}):[];
    const counts=collectionReadableCounts(rows.map((collection)=>collection.id),entries,resources,(resource)=>canReadResource(me,store.teams,resource));
    const items=await Promise.all(rows.map(async(collection)=>{
      return libraryCollectionSummary(collection,counts.get(collection.id)??0,collection.coverKey?await libraryStorage.createReadUrl(collection.coverKey):null);
    }));
    return {items};
  }
  @Get('learning-library/resources') async libraryResourceList(@Headers('x-demo-user') id:string|undefined,@Query() query:any) {
    const actor=currentUser(id),me=libraryActorOf(actor);
    const requestedCategories=new Set(Array.isArray(query?.category)?query.category:query?.category?[query.category]:[]);
    const categories=resourceCategories.filter(item=>requestedCategories.has(item.code)).map(item=>item.code);
    if(categories.length!==requestedCategories.size)return {items:[],total:0};
    const visible=readableResourceFilter(me,store.teams);
    const [rows,favorites]=await Promise.all([
      store.libraryResources({...visible,...(categories.length?{category:{in:categories}}:{})},{orderBy:{updatedAt:'desc'},take:300}),
      store.libraryFavorites(actor.id)]);
    const revisions=await store.libraryRevisionsByIds(rows.map((row)=>row.publishedRevisionId).filter((value):value is string=>!!value));
    const revisionById=new Map(revisions.map((revision)=>[revision.id,revision]));
    const favoriteIds=new Set(favorites.map((item)=>item.resourceId));
    const collectionId=String(query?.collectionId??'').trim();
    let collectionOrder=new Map<string,number>();
    if(collectionId){
      const collection=await store.libraryCollection(collectionId);
      if(!collection||!canReadCollection(me,store.teams,collection.brandScope))return {items:[],total:0};
      collectionOrder=new Map((await store.libraryCollectionItems(collectionId)).map((item)=>[item.resourceId,item.position]));
    }
    const shaped=rows.filter((row)=>!collectionId||collectionOrder.has(row.id)).map((row)=>librarySummary(row,revisionById.get(row.publishedRevisionId??'')??null,favoriteIds.has(row.id)));
    const filtered=filterResources(shaped as any,{query:query?.q,form:query?.form||null,brandScope:query?.scope||null});
    const items=collectionId?[...filtered].sort((left:any,right:any)=>(collectionOrder.get(left.id)??0)-(collectionOrder.get(right.id)??0)):sortByPublishedDesc(filtered as any);
    return {items,total:items.length};
  }
  @Post('admin/learning-library/collections') async libraryCreateCollection(@Headers('x-demo-user') id:string|undefined,@Body() body:any) {
    const actor=currentUser(id),me=libraryActorOf(actor),scope=String(body.brandScope??'') as any;
    if(!canManageCollection(me,scope))return LIBRARY_NOT_FOUND;
    const title=String(body.title??'').trim().slice(0,80),description=String(body.description??'').trim().slice(0,300);
    if(!title)return {error:'COLLECTION_TITLE_REQUIRED'};
    const resourceIds=collectionResourceIds(body.resourceIds);
    const resources=await Promise.all(resourceIds.map((resourceId)=>store.libraryResource(resourceId)));
    if(resources.some((resource)=>!resource||resource.status==='ARCHIVED'||!resource.publishedRevisionId||!collectionAcceptsResource(scope,resource.brandScope)))return {error:'INVALID_COLLECTION_RESOURCE'};
    const coverResourceId=String(body.coverResourceId??'').trim();
    let coverKey:string|null=null;
    if(coverResourceId){
      const cover=resources.find((resource)=>resource?.id===coverResourceId);
      const revision=cover?.publishedRevisionId?await store.libraryRevision(cover.publishedRevisionId):null;
      if(!cover||!revision?.coverKey)return {error:'INVALID_COLLECTION_COVER'};
      coverKey=revision.coverKey;
    }
    const collection=await store.createLibraryCollection({id:randomUUID(),brandScope:scope,title,description,coverKey,createdBy:actor.id,sort:Number.isFinite(Number(body.sort))?Number(body.sort):0,resourceIds});
    await this.audit(id,'LIBRARY_COLLECTION_CREATE','LEARNING_COLLECTION',collection.id,{brandScope:scope,resourceCount:resourceIds.length});
    return libraryCollectionSummary(collection,resourceIds.length,coverKey?await libraryStorage.createReadUrl(coverKey):null);
  }
  @Patch('admin/learning-library/collections/:id') async libraryUpdateCollection(@Headers('x-demo-user') id:string|undefined,@Param('id') collectionId:string,@Body() body:any) {
    const actor=currentUser(id),me=libraryActorOf(actor),collection=await store.libraryCollection(collectionId);
    if(!collection||!canManageCollection(me,collection.brandScope))return LIBRARY_NOT_FOUND;
    const title=body.title===undefined?undefined:String(body.title).trim().slice(0,80),description=body.description===undefined?undefined:String(body.description).trim().slice(0,300);
    if(title!==undefined&&!title)return {error:'COLLECTION_TITLE_REQUIRED'};
    const resourceIds=body.resourceIds===undefined?undefined:collectionResourceIds(body.resourceIds);
    const activeIds=resourceIds??(await store.libraryCollectionItems(collectionId)).map((item)=>item.resourceId);
    const resources=await Promise.all(activeIds.map((resourceId)=>store.libraryResource(resourceId)));
    if(resources.some((resource)=>!resource||resource.status==='ARCHIVED'||!resource.publishedRevisionId||!collectionAcceptsResource(collection.brandScope,resource.brandScope)))return {error:'INVALID_COLLECTION_RESOURCE'};
    let coverKey:undefined|string|null=undefined;
    if(body.coverResourceId!==undefined){
      const coverResourceId=String(body.coverResourceId??'').trim();
      if(!coverResourceId)coverKey=null;
      else {
        const cover=resources.find((resource)=>resource?.id===coverResourceId);
        const revision=cover?.publishedRevisionId?await store.libraryRevision(cover.publishedRevisionId):null;
        if(!cover||!revision?.coverKey)return {error:'INVALID_COLLECTION_COVER'};
        coverKey=revision.coverKey;
      }
    }
    const updated=await store.updateLibraryCollection(collectionId,{title,description,coverKey,resourceIds,sort:body.sort===undefined?undefined:Number(body.sort)});
    const count=activeIds.length;
    await this.audit(id,'LIBRARY_COLLECTION_UPDATE','LEARNING_COLLECTION',collectionId,{resourceCount:count});
    return libraryCollectionSummary(updated,count,updated.coverKey?await libraryStorage.createReadUrl(updated.coverKey):null);
  }
  @Delete('admin/learning-library/collections/:id') async libraryDeleteCollection(@Headers('x-demo-user') id:string|undefined,@Param('id') collectionId:string) {
    const actor=currentUser(id),me=libraryActorOf(actor),collection=await store.libraryCollection(collectionId);
    if(!collection||!canManageCollection(me,collection.brandScope))return LIBRARY_NOT_FOUND;
    await store.deleteLibraryCollection(collectionId);
    await this.audit(id,'LIBRARY_COLLECTION_DELETE','LEARNING_COLLECTION',collectionId,{title:collection.title});
    return {success:true};
  }
  @Get('learning-library/my-submissions') async libraryMySubmissions(@Headers('x-demo-user') id:string|undefined) {
    const actor=currentUser(id);
    const rows=await store.libraryResources({authorId:actor.id},{orderBy:{updatedAt:'desc'},take:200});
    const revisions=await store.libraryRevisionsByIds(rows.map((row)=>row.publishedRevisionId).filter((value):value is string=>!!value));
    const revisionById=new Map(revisions.map((revision)=>[revision.id,revision]));
    const favoriteIds=new Set((await store.libraryFavorites(actor.id)).map((item)=>item.resourceId));
    return {items:sortByPublishedDesc(rows.map((row)=>librarySummary(row,revisionById.get(row.publishedRevisionId??'')??null,favoriteIds.has(row.id))) as any)};
  }
  @Get('learning-library/resources/:id') async libraryResourceDetail(@Headers('x-demo-user') id:string|undefined,@Param('id') resourceId:string) {
    const actor=currentUser(id),me=libraryActorOf(actor);
    const resource=await store.libraryResource(resourceId);
    if(!resource||!canReadResource(me,store.teams,resource))return LIBRARY_NOT_FOUND;
    const revisions=await store.libraryRevisions(resourceId);
    const published=revisions.find((revision)=>revision.id===resource.publishedRevisionId)??null;
    const working=revisions.find((revision)=>isAuthorEditable(revision.status)||revision.status==='PENDING_REVIEW')??null;
    const viewerIsAuthor=resource.authorId===actor.id,viewerCanReview=canReviewResource(me,store.teams,resource);
    // 作者与审核者看到正在编辑/待审的版本，其他读者只看到已发布版本。
    const viewing=(viewerIsAuthor||viewerCanReview)&&working?working:published;
    const readUrl=(key:string|null|undefined)=>key?libraryStorage.createReadUrl(key):Promise.resolve(null);
    const favoriteIds=new Set((await store.libraryFavorites(actor.id)).map((item)=>item.resourceId));
    return {...librarySummary(resource,published??viewing,favoriteIds.has(resource.id)),
      bodyUrl:await readUrl(viewing?.bodyKey),coverUrl:await readUrl(viewing?.coverKey),
      media:await Promise.all((viewing?.mediaKeys??[]).map(async(key,index)=>({index,url:await readUrl(key),mimeType:viewing?.mediaMimeTypes?.[index]??null}))),
      // 作者本人或总超管可改：稿件处于可编辑状态，或已发布稿件可以开新版本改。
      isAuthor:viewerIsAuthor,
      canEdit:canEditResource(me,store.teams,resource)&&(isAuthorEditable(working?.status??resource.status)||(resource.status==='PUBLISHED'&&!!published)),
      canHardDelete:canHardDeleteResource(me),
      canReview:viewerCanReview&&resource.status==='PENDING_REVIEW',
      canArchive:(viewerIsAuthor||viewerCanReview)&&resource.status!=='ARCHIVED',
      // 跨范围共享仅总超管处理，品牌账号不会看到其他品牌存在的线索。
      canProposeShared:canManageSharedResource(me),
      canPromoteShared:canManageSharedResource(me),
      sensitiveHints:sensitiveHints([viewing?.title,viewing?.summary,...(viewing?.tags??[])].join(' '))};
  }
  @Post('learning-library/resources') async libraryCreateResource(@Headers('x-demo-user') id:string|undefined,@Body() body:any) {
    const actor=currentUser(id),me=libraryActorOf(actor);
    const writable=writableBrandScopes(me,store.teams);
    if(!writable.length)return {error:'NO_BRAND_SCOPE'};
    const category=String(body.category??''),form=String(body.form??'');
    if(!resourceCategories.some((item)=>item.code===category))return {error:'INVALID_CATEGORY'};
    if(!resourceForms.some((item)=>item.code===form))return {error:'INVALID_FORM'};
    // 只有总超管能自行指定发布范围；其余账号即使传了 brandScope 也一律覆盖成自己品牌。
    const requested=String(body.brandScope??'');
    const scope=choosesBrandScope(me)&&requested?requested:writable[0];
    if(!writable.some((code)=>code===scope))return {error:'INVALID_BRAND_SCOPE'};
    const resourceId=randomUUID(),revisionId=randomUUID();
    const resource=await store.createLibraryResource({id:resourceId,authorId:actor.id,teamId:actor.teamId??null,brandScope:scope,category,form,status:'DRAFT',title:String(body.title??'').trim().slice(0,200),summary:String(body.summary??'').trim().slice(0,500),tags:Array.isArray(body.tags)?body.tags.map(String).slice(0,20):[],statisticDate:body.statisticDate?String(body.statisticDate):null});
    await store.createLibraryRevision({id:revisionId,resourceId,version:1,status:'DRAFT',title:resource.title,summary:resource.summary,tags:resource.tags});
    await store.libraryAudit({id:randomUUID(),resourceId,revisionId,actorId:actor.id,actorName:actor.name,action:'LIBRARY_RESOURCE_CREATE',toStatus:'DRAFT'});
    await this.audit(id,'LIBRARY_RESOURCE_CREATE','LEARNING_RESOURCE',resourceId,{brandScope:scope});
    return {...resource,revisionId};
  }
  @Patch('learning-library/resources/:id') async libraryUpdateResource(@Headers('x-demo-user') id:string|undefined,@Param('id') resourceId:string,@Body() body:any) {
    const actor=currentUser(id),me=libraryActorOf(actor);
    const resource=await store.libraryResource(resourceId);
    // 无权一律 NOT_FOUND，不区分「不存在」与「无权」。总超管可代管他人稿件。
    if(!resource||!canEditResource(me,store.teams,resource))return LIBRARY_NOT_FOUND;
    const revisions=await store.libraryRevisions(resourceId);
    const working=revisions.find((revision)=>isAuthorEditable(revision.status));
    if(!working)return {error:'RESOURCE_NOT_EDITABLE'};
    const tags=Array.isArray(body.tags)?body.tags.map(String).slice(0,20):working.tags;
    const title=body.title===undefined?working.title:String(body.title).trim().slice(0,200);
    const summary=body.summary===undefined?working.summary:String(body.summary).trim().slice(0,500);
    // 显式清空统计日期时写入 null；String(null) 会得到字符串 "null" 并被存进库。
    const statisticDate=body.statisticDate===undefined?working.statisticDate:(body.statisticDate?String(body.statisticDate):null);
    await store.updateLibraryRevision(working.id,{title,summary,tags,statisticDate});
    const updated=await store.updateLibraryResource(resourceId,{title,summary,tags,statisticDate});
    await store.libraryAudit({id:randomUUID(),resourceId,revisionId:working.id,actorId:actor.id,actorName:actor.name,action:'LIBRARY_RESOURCE_UPDATE'});
    return updated;
  }
  /**
   * 为已发布稿件开一个新版本。
   * 新版本以当前已发布版本为底稿，读者在此期间继续看到旧版本；
   * 只有审核通过后 publishedRevisionId 才指向新版本。
   */
  @Post('learning-library/resources/:id/revisions') async libraryNewRevision(@Headers('x-demo-user') id:string|undefined,@Param('id') resourceId:string) {
    const actor=currentUser(id),me=libraryActorOf(actor);
    const resource=await store.libraryResource(resourceId);
    if(!resource||!canEditResource(me,store.teams,resource))return LIBRARY_NOT_FOUND;
    if(resource.status==='ARCHIVED')return {error:'RESOURCE_ARCHIVED'};
    const revisions=await store.libraryRevisions(resourceId);
    // 已经在改的版本直接返回，避免重复点击产生一堆空草稿。
    const working=revisions.find((revision)=>isAuthorEditable(revision.status));
    if(working)return working;
    if(resource.status!=='PUBLISHED')return {error:'RESOURCE_NOT_EDITABLE'};
    const source=revisions.find((revision)=>revision.id===resource.publishedRevisionId);
    if(!source)return {error:'RESOURCE_NOT_EDITABLE'};
    const revisionId=randomUUID(),version=await store.nextLibraryRevisionVersion(resourceId);
    const revision=await store.createLibraryRevision({id:revisionId,resourceId,version,status:'DRAFT',
      title:source.title,summary:source.summary,tags:source.tags,bodyKey:source.bodyKey,coverKey:source.coverKey,
      mediaKeys:source.mediaKeys,mediaMimeTypes:source.mediaMimeTypes,statisticDate:source.statisticDate});
    await store.libraryAudit({id:randomUUID(),resourceId,revisionId,actorId:actor.id,actorName:actor.name,action:'LIBRARY_REVISION_CREATE',fromStatus:'PUBLISHED',toStatus:'DRAFT',note:`版本 ${version}`});
    await this.audit(id,'LIBRARY_REVISION_CREATE','LEARNING_RESOURCE',resourceId,{version});
    return revision;
  }
  @Post('learning-library/resources/:id/uploads') async libraryUploadTicket(@Headers('x-demo-user') id:string|undefined,@Param('id') resourceId:string,@Body() body:any) {
    const actor=currentUser(id);
    const resource=await store.libraryResource(resourceId);
    if(!resource||resource.authorId!==actor.id)return LIBRARY_NOT_FOUND;
    const working=(await store.libraryRevisions(resourceId)).find((revision)=>isAuthorEditable(revision.status));
    if(!working)return {error:'RESOURCE_NOT_EDITABLE'};
    const kind=String(body.kind??''),mimeType=String(body.mimeType??'');
    const intent={form:resource.form,kind,mimeType,sizeBytes:Number(body.sizeBytes??0),durationMs:body.durationMs??null,
      existingImages:working.mediaKeys.filter((key)=>!key.endsWith('.mp4')).length,
      existingVideos:working.mediaKeys.filter((key)=>key.endsWith('.mp4')).length};
    const error=validateUploadIntent(intent as any);
    if(error)return {error};
    const ticket=await libraryStorage.createUploadTicket({brandScope:resource.brandScope,resourceId,revisionId:working.id,kind:kind as any,mimeType,sizeBytes:intent.sizeBytes});
    await store.libraryAudit({id:randomUUID(),resourceId,revisionId:working.id,actorId:actor.id,actorName:actor.name,action:'LIBRARY_UPLOAD_TICKET',note:kind});
    return ticket;
  }
  @Post('learning-library/resources/:id/uploads/complete') async libraryUploadComplete(@Headers('x-demo-user') id:string|undefined,@Param('id') resourceId:string,@Body() body:any) {
    const actor=currentUser(id);
    const resource=await store.libraryResource(resourceId);
    if(!resource||resource.authorId!==actor.id)return LIBRARY_NOT_FOUND;
    const working=(await store.libraryRevisions(resourceId)).find((revision)=>isAuthorEditable(revision.status));
    if(!working)return {error:'RESOURCE_NOT_EDITABLE'};
    const objectKey=String(body.objectKey??''),kind=String(body.kind??'');
    const info=await libraryStorage.verifyObject(objectKey);
    // 对象不存在、体积与类型不符都算上传未完成，不能凭前端回执就认定成功。
    if(!info.exists)return {error:'OBJECT_NOT_FOUND'};
    // 按类型各自的上限复核。只用一个总上限会让图片和正文都被放到视频的量级。
    const sizeLimit=kind==='VIDEO'?uploadLimits.maxVideoBytes:kind==='BODY'?uploadLimits.maxTextChars*4:uploadLimits.maxImageBytes;
    if(info.sizeBytes>sizeLimit)return {error:kind==='VIDEO'?'VIDEO_TOO_LARGE':kind==='BODY'?'BODY_TOO_LARGE':'IMAGE_TOO_LARGE'};
    if(kind==='COVER')await store.updateLibraryRevision(working.id,{coverKey:objectKey});
    else if(kind==='BODY')await store.updateLibraryRevision(working.id,{bodyKey:objectKey});
    else if(kind==='IMAGE'||kind==='VIDEO'){
      const mediaKeys=[...working.mediaKeys,objectKey],mediaMimeTypes=[...working.mediaMimeTypes,info.mimeType??'application/octet-stream'];
      await store.updateLibraryRevision(working.id,{mediaKeys,mediaMimeTypes});
    } else return {error:'INVALID_UPLOAD_KIND'};
    await store.libraryAudit({id:randomUUID(),resourceId,revisionId:working.id,actorId:actor.id,actorName:actor.name,action:'LIBRARY_UPLOAD_COMPLETE',note:kind});
    return {success:true,objectKey,sizeBytes:info.sizeBytes,mimeType:info.mimeType};
  }
  @Post('learning-library/resources/:id/submit') async librarySubmit(@Headers('x-demo-user') id:string|undefined,@Param('id') resourceId:string) {
    const actor=currentUser(id),me=libraryActorOf(actor);
    const resource=await store.libraryResource(resourceId);
    if(!resource||!canEditResource(me,store.teams,resource))return LIBRARY_NOT_FOUND;
    const working=(await store.libraryRevisions(resourceId)).find((revision)=>isAuthorEditable(revision.status));
    if(!working)return {error:'RESOURCE_NOT_EDITABLE'};
    const error=validateDraft({category:resource.category,form:resource.form,title:working.title,summary:working.summary,tags:working.tags??[],
      body:working.bodyKey??'',imageCount:working.mediaKeys.filter((key)=>!key.endsWith('.mp4')).length,
      videoCount:working.mediaKeys.filter((key)=>key.endsWith('.mp4')).length,statisticDate:working.statisticDate});
    if(error)return {error};
    // 总超管是终审人，自己审自己没有意义，其投稿直接发布；其余角色一律进入待审队列。
    const target=submitTargetStatus(publishesDirectly(me));
    if(target==='PUBLISHED'){
      await store.updateLibraryRevision(working.id,{status:'PUBLISHED',submittedAt:new Date(),reviewerId:actor.id,reviewNote:null,reviewedAt:new Date()});
      const published=await store.updateLibraryResource(resourceId,{status:'PUBLISHED',publishedRevisionId:working.id,reviewerId:actor.id,reviewNote:null,publishedAt:resource.publishedAt??new Date()});
      await store.libraryAudit({id:randomUUID(),resourceId,revisionId:working.id,actorId:actor.id,actorName:actor.name,action:'LIBRARY_PUBLISH',fromStatus:working.status,toStatus:'PUBLISHED',note:'总超管直接发布'});
      await this.audit(id,'LIBRARY_PUBLISH','LEARNING_RESOURCE',resourceId,{direct:true});
      return published;
    }
    if(!canTransition(working.status, 'PENDING_REVIEW'))return {error:'INVALID_STATUS_TRANSITION'};
    await store.updateLibraryRevision(working.id,{status:'PENDING_REVIEW',submittedAt:new Date(),reviewerId:null,reviewNote:null,reviewedAt:null});
    const updated=await store.updateLibraryResource(resourceId,{status:'PENDING_REVIEW',reviewNote:null});
    await store.libraryAudit({id:randomUUID(),resourceId,revisionId:working.id,actorId:actor.id,actorName:actor.name,action:'LIBRARY_SUBMIT',fromStatus:working.status,toStatus:'PENDING_REVIEW'});
    await this.audit(id,'LIBRARY_SUBMIT','LEARNING_RESOURCE',resourceId);
    return updated;
  }
  @Post('learning-library/resources/:id/favorite') async libraryFavorite(@Headers('x-demo-user') id:string|undefined,@Param('id') resourceId:string) {
    const actor=currentUser(id);
    const resource=await store.libraryResource(resourceId);
    // 收藏也必须先过可见性，否则收藏接口会变成探测稿件是否存在的旁路。
    if(!resource||!canReadResource(libraryActorOf(actor),store.teams,resource))return LIBRARY_NOT_FOUND;
    await store.setLibraryFavorite(resourceId,actor.id,true);
    return {favorited:true};
  }
  @Delete('learning-library/resources/:id/favorite') async libraryUnfavorite(@Headers('x-demo-user') id:string|undefined,@Param('id') resourceId:string) {
    const actor=currentUser(id);
    const resource=await store.libraryResource(resourceId);
    if(!resource||!canReadResource(libraryActorOf(actor),store.teams,resource))return LIBRARY_NOT_FOUND;
    await store.setLibraryFavorite(resourceId,actor.id,false);
    return {favorited:false};
  }
  @Post('learning-library/resources/:id/archive') async libraryArchive(@Headers('x-demo-user') id:string|undefined,@Param('id') resourceId:string,@Body() body:any) {
    const actor=currentUser(id),me=libraryActorOf(actor);
    const resource=await store.libraryResource(resourceId);
    if(!resource)return LIBRARY_NOT_FOUND;
    const allowed=resource.authorId===actor.id||canReviewResource(me,store.teams,resource);
    if(!allowed)return LIBRARY_NOT_FOUND;
    if(!canTransition(resource.status,'ARCHIVED'))return {error:'INVALID_STATUS_TRANSITION'};
    const updated=await store.updateLibraryResource(resourceId,{status:'ARCHIVED',archivedAt:new Date()});
    await store.libraryAudit({id:randomUUID(),resourceId,actorId:actor.id,actorName:actor.name,action:'LIBRARY_ARCHIVE',fromStatus:resource.status,toStatus:'ARCHIVED',note:String(body.reason??'').slice(0,200)||null});
    await this.audit(id,'LIBRARY_ARCHIVE','LEARNING_RESOURCE',resourceId);
    return updated;
  }
  /**
   * 彻底删除稿件，仅总超管可用。
   * 这是「已发布内容只归档不删除」的一个明确例外：稿件、版本、收藏与存储对象一并清除。
   * 删除动作本身仍写入审计，保证事后可追溯，不留下无据可查的空白。
   */
  @Delete('admin/learning-library/resources/:id') async libraryHardDelete(@Headers('x-demo-user') id:string|undefined,@Param('id') resourceId:string,@Body() body:any) {
    const actor=currentUser(id),me=libraryActorOf(actor);
    if(!canHardDeleteResource(me))return LIBRARY_NOT_FOUND;
    const resource=await store.libraryResource(resourceId);
    if(!resource)return LIBRARY_NOT_FOUND;
    const expectedTitle=resource.title.trim()||'未命名资料';
    if(body?.confirm!==true||String(body?.confirmTitle??'').trim()!==expectedTitle)return {error:'DELETE_CONFIRM_REQUIRED'};
    const revisions=await store.libraryRevisions(resourceId);
    const keys=revisions.flatMap((revision)=>[revision.bodyKey,revision.coverKey,...revision.mediaKeys]).filter((key):key is string=>!!key);
    // 存储对象清理尽力而为：对象缺失不应阻断数据库记录的删除。
    for(const key of keys)await libraryStorage.deleteObject(key).catch(()=>undefined);
    await store.deleteLibraryResource(resourceId);
    await store.libraryAudit({id:randomUUID(),resourceId,actorId:actor.id,actorName:actor.name,action:'LIBRARY_HARD_DELETE',fromStatus:resource.status,note:`删除稿件「${resource.title}」及 ${revisions.length} 个版本、${keys.length} 个存储对象`});
    await this.audit(id,'LIBRARY_HARD_DELETE','LEARNING_RESOURCE',resourceId,{title:resource.title,revisions:revisions.length,objects:keys.length});
    return {success:true,deletedRevisions:revisions.length,deletedObjects:keys.length};
  }
  @Get('admin/learning-library/review-queue') async libraryReviewQueue(@Headers('x-demo-user') id:string|undefined) {
    const actor=currentUser(id),me=libraryActorOf(actor);
    if(!isAdmin(actor))return {error:'FORBIDDEN'};
    const rows=await store.libraryResources(readableResourceFilter(me,store.teams) as any,{orderBy:{updatedAt:'desc'},take:300});
    const revisions=await store.libraryRevisionsByIds(rows.map((row)=>row.publishedRevisionId).filter((value):value is string=>!!value));
    const revisionById=new Map(revisions.map((revision)=>[revision.id,revision]));
    const queues:{PENDING_REVIEW:any[];CHANGES_REQUESTED:any[];PUBLISHED:any[];ARCHIVED:any[]}={PENDING_REVIEW:[],CHANGES_REQUESTED:[],PUBLISHED:[],ARCHIVED:[]};
    for(const row of rows){
      const bucket=queues[row.status as keyof typeof queues];
      if(!bucket)continue;
      // 只能由本人审核的稿件才进入队列，避免看到无权处理的条目。
      if(row.status==='PENDING_REVIEW'&&!canReviewResource(me,store.teams,row))continue;
      bucket.push({...librarySummary(row,revisionById.get(row.publishedRevisionId??'')??null,false),authorId:row.authorId,teamId:row.teamId});
    }
    return queues;
  }
  @Patch('admin/learning-library/resources/:id/review') async libraryReview(@Headers('x-demo-user') id:string|undefined,@Param('id') resourceId:string,@Body() body:any) {
    const actor=currentUser(id),me=libraryActorOf(actor);
    const resource=await store.libraryResource(resourceId);
    if(!resource)return LIBRARY_NOT_FOUND;
    if(!canReviewResource(me,store.teams,resource))return LIBRARY_NOT_FOUND;
    if(resource.status!=='PENDING_REVIEW')return {error:'INVALID_STATUS_TRANSITION'};
    const approved=body.approved===true,reason=String(body.feedback??'').trim();
    const decisionError=reviewDecisionError(approved,reason);
    if(decisionError)return {error:decisionError};
    const revisions=await store.libraryRevisions(resourceId);
    const pending=revisions.find((revision)=>revision.status==='PENDING_REVIEW');
    if(!pending)return {error:'INVALID_STATUS_TRANSITION'};
    // 转为两品牌通用只能由总超管终审，品牌超管不能自行把本品牌稿件放开给另一个品牌。
    const requestedScope=body.brandScope?String(body.brandScope):null;
    if(requestedScope&&requestedScope!==resource.brandScope){
      if(requestedScope!=='SHARED')return {error:'INVALID_BRAND_SCOPE'};
      if(!canManageSharedResource(me))return {error:'SHARED_REQUIRES_GLOBAL_ADMIN'};
    }
    const brandScope=requestedScope&&requestedScope!==resource.brandScope?requestedScope:resource.brandScope;
    if(approved){
      await store.updateLibraryRevision(pending.id,{status:'PUBLISHED',reviewerId:actor.id,reviewNote:reason||null,reviewedAt:new Date()});
      const updated=await store.updateLibraryResource(resourceId,{status:'PUBLISHED',brandScope:brandScope as any,publishedRevisionId:pending.id,reviewerId:actor.id,reviewNote:reason||null,publishedAt:resource.publishedAt??new Date()});
      await store.libraryAudit({id:randomUUID(),resourceId,revisionId:pending.id,actorId:actor.id,actorName:actor.name,action:'LIBRARY_PUBLISH',fromStatus:'PENDING_REVIEW',toStatus:'PUBLISHED',note:reason||null});
      await this.audit(id,'LIBRARY_PUBLISH','LEARNING_RESOURCE',resourceId,{brandScope});
      return updated;
    }
    await store.updateLibraryRevision(pending.id,{status:'CHANGES_REQUESTED',reviewerId:actor.id,reviewNote:reason,reviewedAt:new Date()});
    const updated=await store.updateLibraryResource(resourceId,{status:'CHANGES_REQUESTED',reviewerId:actor.id,reviewNote:reason});
    await store.libraryAudit({id:randomUUID(),resourceId,revisionId:pending.id,actorId:actor.id,actorName:actor.name,action:'LIBRARY_REQUEST_CHANGES',fromStatus:'PENDING_REVIEW',toStatus:'CHANGES_REQUESTED',note:reason});
    await this.audit(id,'LIBRARY_REQUEST_CHANGES','LEARNING_RESOURCE',resourceId);
    return updated;
  }
  @Post('admin/learning-library/resources/:id/propose-shared') async libraryProposeShared(@Headers('x-demo-user') id:string|undefined,@Param('id') resourceId:string,@Body() body:any) {
    const actor=currentUser(id),me=libraryActorOf(actor);
    const resource=await store.libraryResource(resourceId);
    if(!resource)return LIBRARY_NOT_FOUND;
    // 共享范围只允许总超管操作，避免品牌管理员越出自己的资料范围。
    if(!canManageSharedResource(me))return LIBRARY_NOT_FOUND;
    await store.libraryAudit({id:randomUUID(),resourceId,actorId:actor.id,actorName:actor.name,action:'LIBRARY_SHARED_PROPOSED',note:String(body.reason??'').slice(0,200)||null});
    await this.audit(id,'LIBRARY_SHARED_PROPOSED','LEARNING_RESOURCE',resourceId);
    return {proposed:true};
  }
  @Put('learning-library/local-objects') async libraryLocalUpload(@Query('key') key:string,@Query('expires') expires:string,@Query('token') token:string,@Req() req:any,@Res() res:Response) {
    if(!(libraryStorage instanceof LocalLibraryStorage))return res.status(404).json({error:'NOT_FOUND'});
    if(!key||!verifyLocalToken(key,Number(expires),token))return res.status(403).json({error:'INVALID_UPLOAD_TICKET'});
    const chunks:Buffer[]=[];
    for await (const chunk of req)chunks.push(Buffer.from(chunk));
    libraryStorage.writeObject(key,Buffer.concat(chunks));
    return res.json({success:true,sizeBytes:Buffer.concat(chunks).length});
  }
  @Get('learning-library/local-objects') async libraryLocalRead(@Query('key') key:string,@Query('expires') expires:string,@Query('token') token:string,@Res() res:Response) {
    if(!(libraryStorage instanceof LocalLibraryStorage))return res.status(404).json({error:'NOT_FOUND'});
    if(!key||!verifyLocalToken(key,Number(expires),token))return res.status(403).json({error:'INVALID_READ_TICKET'});
    const info=await libraryStorage.verifyObject(key);
    if(!info.exists)return res.status(404).json({error:'NOT_FOUND'});
    return res.type(info.mimeType??'application/octet-stream').send(libraryStorage.readObject(key));
  }
  @Get('admin/apps') adminApps(@Headers('x-demo-user') id?: string) {
    return currentUser(id).role === 'SUPER_ADMIN' ? [...store.apps].sort((a,b) => a.sort-b.sort) : { error: 'FORBIDDEN' };
  }
  @Get('admin/operations') async operations(@Headers('x-demo-user') id?:string) {
    if(currentUser(id).role!=='SUPER_ADMIN')return {error:'FORBIDDEN'};
    const [database,crm,auditLogs]=await Promise.all([store.databaseHealth(),this.crm.health(),store.recentAudit(100)]);
    return {checkedAt:new Date().toISOString(),services:{api:{status:'HEALTHY'},database,crm},backup:this.runtimeFile(process.env.BACKUP_STATUS_FILE??'/app/backups/latest.json'),monitor:this.runtimeFile(process.env.MONITOR_STATUS_FILE??'/app/backups/monitor-latest.json'),auditLogs};
  }
  @Post('admin/apps') async createApp(@Headers('x-demo-user') id: string | undefined, @Body() body: any) {
    if (currentUser(id).role !== 'SUPER_ADMIN') return { error: 'FORBIDDEN' };
    const app = { id: `app-${Date.now()}`, name: body.name, description: body.description ?? '', icon: body.icon ?? 'AppstoreOutlined', url: body.url, openMode: body.openMode === 'NEW_TAB' ? 'NEW_TAB' as const : 'EMBED' as const, roles: body.roles?.length ? body.roles : ['OPERATOR','MANAGER','SUPER_ADMIN'], teamIds: body.teamIds ?? [], sort: Number(body.sort ?? store.apps.length + 1), enabled: body.enabled !== false };
    store.apps.push(app); await store.save(); await this.audit(id,'APP_CREATE','APP',app.id,{name:app.name}); return app;
  }
  @Patch('admin/apps/:id') async updateApp(@Headers('x-demo-user') userId: string | undefined, @Param('id') appId: string, @Body() body: any) {
    if (currentUser(userId).role !== 'SUPER_ADMIN') return { error: 'FORBIDDEN' };
    const app = store.apps.find((item) => item.id === appId); if (!app) return { error: 'NOT_FOUND' };
    Object.assign(app, { ...body, id: app.id, sort: body.sort === undefined ? app.sort : Number(body.sort) }); await store.save(); await this.audit(userId,'APP_UPDATE','APP',app.id,{name:app.name,enabled:app.enabled}); return app;
  }
  @Delete('admin/apps/:id') async deleteApp(@Headers('x-demo-user') id:string|undefined,@Param('id') appId:string) {if(currentUser(id).role!=='SUPER_ADMIN')return {error:'FORBIDDEN'};const index=store.apps.findIndex((app)=>app.id===appId);if(index<0)return {error:'NOT_FOUND'};const [app]=store.apps.splice(index,1);await store.save();await this.audit(id,'APP_DELETE','APP',appId,{name:app.name});return {success:true};}
  private async saveDepartment(actor:ReturnType<typeof currentUser>,body:Record<string,unknown>,department?:StoredDepartment) {
    const ownBrand=adminBrand(actor);
    const brand=department?.brand??body.brand??ownBrand;
    if(!validOrganizationBrand(brand))return {error:'INVALID_BRAND'};
    if((ownBrand&&ownBrand!==brand)||(body.brand!==undefined&&body.brand!==brand))return {error:'OUTSIDE_SCOPE'};
    const name=body.name===undefined?department?.name??'':organizationName(body.name);
    if(!name||name.length>80)return {error:'INVALID_DEPARTMENT_NAME'};
    if(store.departments.some(item=>item.id!==department?.id&&item.brand===brand&&item.name===name))return {error:'DUPLICATE_DEPARTMENT_NAME'};
    const headMemberId=body.headMemberId===undefined?department?.headMemberId??null:body.headMemberId;
    if(headMemberId!==null&&typeof headMemberId!=='string')return {error:'INVALID_DEPARTMENT_HEAD'};
    if(body.headMemberId!==undefined&&headMemberId!==null){
      const head=store.members.find(member=>member.id===headMemberId);
      if(!head||!belongsToDepartmentBrand(head,{brand},store.teams))return {error:'INVALID_DEPARTMENT_HEAD'};
    }
    const teamIds=body.teamIds;
    if(teamIds!==undefined&&(!Array.isArray(teamIds)||teamIds.some(id=>typeof id!=='string'||!store.teams.some(team=>team.id===id&&team.brand===brand))))return {error:'INVALID_DEPARTMENT_TEAMS'};

    const saved={id:department?.id??randomUUID(),name,brand,headMemberId};
    if(department)Object.assign(department,saved);
    else store.departments.push(saved);
    if(Array.isArray(teamIds)){
      const selected=new Set(teamIds);
      for(const team of store.teams){
        if(selected.has(team.id))team.departmentId=saved.id;
        else if(team.departmentId===saved.id)team.departmentId=null;
      }
    }
    await store.save();
    await this.audit(actor.id,department?'DEPARTMENT_UPDATE':'DEPARTMENT_CREATE','DEPARTMENT',saved.id,{name,brand,headMemberId,teamIds});
    return saved;
  }
  @Post('admin/departments') async createDepartment(@Headers('x-demo-user') id:string|undefined,@Body() body:Record<string,unknown>) {
    const actor=currentUser(id);
    if(!isAdmin(actor))return {error:'FORBIDDEN'};
    return this.saveDepartment(actor,body);
  }
  @Patch('admin/departments/:id') async updateDepartment(@Headers('x-demo-user') id:string|undefined,@Param('id') departmentId:string,@Body() body:Record<string,unknown>) {
    const actor=currentUser(id);
    if(!isAdmin(actor))return {error:'FORBIDDEN'};
    const department=store.departments.find(item=>item.id===departmentId);
    if(!department||!canViewDepartment(actor,department,store.teams))return {error:'NOT_FOUND'};
    return this.saveDepartment(actor,body,department);
  }
  @Post('admin/teams') async createTeam(@Headers('x-demo-user') id: string | undefined, @Body() body: any) {
    const actor=currentUser(id);if (!isTeamAdmin(actor)) return { error: 'FORBIDDEN' };
    const ownBrand=actor.departmentAccess?.brand??adminBrand(actor),brand=body.brand??ownBrand??'ZHENYAN';
    if(!validOrganizationBrand(brand))return {error:'INVALID_BRAND'};
    if(ownBrand&&brand!==ownBrand)return {error:'OUTSIDE_SCOPE'};
    const name=organizationName(body.name);
    if(!name||name.length>80)return {error:'INVALID_TEAM_NAME'};
    const departmentId=body.departmentId??null;
    if(actor.departmentAccess&&!actor.departmentAccess.departmentIds.has(departmentId))return {error:'OUTSIDE_SCOPE'};
    if(departmentId!==null&&!store.departments.some(item=>item.id===departmentId&&item.brand===brand))return {error:'INVALID_TEAM_DEPARTMENT'};
    const team:StoredTeam={id:`team-${randomUUID()}`,companyId:company.id,name,brand,departmentId};
    store.teams.push(team);
    await store.save(); await this.audit(id,'TEAM_CREATE','TEAM',team.id,{name,brand,departmentId}); return team;
  }
  @Patch('admin/teams/:id') async updateTeam(@Headers('x-demo-user') id: string | undefined, @Param('id') teamId: string, @Body() body: any) {
    const actor=currentUser(id);if (!isTeamAdmin(actor)) return { error: 'FORBIDDEN' };
    const team = store.teams.find((item) => item.id === teamId); if (!team) return { error: 'NOT_FOUND' };
    if(!canAdminTeam(actor,teamId))return {error:'OUTSIDE_SCOPE'};
    if((isBrandScopedAdmin(actor)||actor.departmentAccess)&&body.brand!==undefined)return {error:'BRAND_CHANGE_FORBIDDEN'};
    const name=body.name===undefined?team.name:organizationName(body.name);
    if(!name||name.length>80)return {error:'INVALID_TEAM_NAME'};
    const brand=body.brand===undefined?team.brand:body.brand;
    if(!validOrganizationBrand(brand))return {error:'INVALID_BRAND'};
    const departmentId=body.departmentId===undefined?(brand===team.brand?team.departmentId??null:null):body.departmentId;
    if(actor.departmentAccess&&(!departmentId||!actor.departmentAccess.departmentIds.has(departmentId)))return {error:'OUTSIDE_SCOPE'};
    if(departmentId!==null&&!store.departments.some(item=>item.id===departmentId&&item.brand===brand))return {error:'INVALID_TEAM_DEPARTMENT'};
    Object.assign(team,{name,brand,departmentId});
    await store.save(); await this.audit(id,'TEAM_UPDATE','TEAM',team.id,{name,brand,departmentId}); return team;
  }
  @Delete('admin/teams/:id') async deleteTeam(@Headers('x-demo-user') id:string|undefined,@Param('id') teamId:string) {
    const actor=currentUser(id);if(!isTeamAdmin(actor))return {error:'FORBIDDEN'};if(!canAdminTeam(actor,teamId))return {error:'OUTSIDE_SCOPE'};
    if(store.members.some((member)=>member.teamId===teamId))return {error:'TEAM_NOT_EMPTY'};
    const index=store.teams.findIndex((team)=>team.id===teamId);if(index<0)return {error:'NOT_FOUND'};
    const teamName=store.teams[index].name;store.teams.splice(index,1); for(let i=store.goals.length-1;i>=0;i--)if(store.goals[i].teamId===teamId)store.goals.splice(i,1); await store.save();await this.audit(id,'TEAM_DELETE','TEAM',teamId,{name:teamName});return {success:true};
  }
  @Post('admin/members') async createMember(@Headers('x-demo-user') id: string | undefined, @Body() body: any) {
    const actor=currentUser(id);const manager=actor.role==='MANAGER'&&!actor.departmentAccess;
    if(!isTeamAdmin(actor)&&!manager)return {error:'FORBIDDEN'};if(manager&&!actor.teamId)return {error:'MANAGER_TEAM_REQUIRED'};
    const username = normalizeUsername(body.username);
    if (!username || store.members.some((item) => normalizeUsername(item.username) === username)) return { error: 'INVALID_OR_DUPLICATE_USERNAME' };
    const initialPassword=String(body.initialPassword??''); if (initialPassword.length<8) return { error:'PASSWORD_TOO_SHORT' };
    const crmEmployeeId=body.crmEmployeeId ? String(body.crmEmployeeId).trim() : null;
    const role=(manager?'OPERATOR':body.role??'OPERATOR') as Role; const teamId=manager?actor.teamId:body.teamId??null;
    if((isBrandScopedAdmin(actor)||actor.departmentAccess)&&(!['OPERATOR','MANAGER'].includes(role)||!canAdminTeam(actor,teamId)))return {error:'OUTSIDE_SCOPE'};
    if(role==='MANAGER'&&!teamId)return {error:'MANAGER_TEAM_REQUIRED'};
    if(role==='MANAGER'&&store.members.some((item)=>item.active&&item.role==='MANAGER'&&item.teamId===teamId))return {error:'TEAM_MANAGER_EXISTS'};
    const previousBinding=crmEmployeeId ? store.members.find((item)=>item.crmEmployeeId===crmEmployeeId) : undefined;
    if(actor.departmentAccess&&previousBinding&&!canAdminMember(actor,previousBinding))return {error:'DUPLICATE_CRM_EMPLOYEE_ID'};
    if (previousBinding?.active) return { error:'DUPLICATE_CRM_EMPLOYEE_ID', memberName:previousBinding.name };
    if (previousBinding) previousBinding.crmEmployeeId=null;
    const joinedAt=/^\d{4}-\d{2}-\d{2}$/.test(String(body.joinedAt??''))?new Date(`${body.joinedAt}T00:00:00+08:00`).toISOString():new Date().toISOString();
    const employmentStatus:'IN_SERVICE'|'LEFT'=body.employmentStatus==='LEFT'?'LEFT':'IN_SERVICE';
    const member = { id: `member-${Date.now()}`, name: String(body.name ?? '').trim(), username, authSubject: null, crmEmployeeId, role, teamId, active: employmentStatus==='IN_SERVICE'&&body.active !== false, passwordHash:null, passwordSalt:null, mustChangePassword:false, tokenVersion:0,permissions:normalizedPermissions(role,body.permissions),joinedAt,joinedAtSource:'MANUAL',employmentStatus,leftAt:employmentStatus==='LEFT'?new Date().toISOString():null,managerAssignedAt:role==='MANAGER'?new Date().toISOString():null };
    setPassword(member,initialPassword,false); store.members.push(member);await store.save();if(crmEmployeeId)await this.syncJoinedAt([member]); await this.audit(id,'MEMBER_CREATE','MEMBER',member.id,{name:member.name,role:member.role,teamId:member.teamId,joinedAtSource:member.joinedAtSource}); return publicMember(member);
  }
  @Patch('admin/members/:id') async updateMember(@Headers('x-demo-user') id: string | undefined, @Param('id') memberId: string, @Body() body: any) {
    const actor=currentUser(id);
    const member = store.members.find((item) => item.id === memberId); if (!member) return { error: 'NOT_FOUND' };
    if(actor.role==='MANAGER'&&!actor.departmentAccess){
      if(!canManagerEditMember(actor,member))return {error:'FORBIDDEN'};
      if(Object.keys(body).some((key)=>!['name','username','crmEmployeeId'].includes(key)))return {error:'MANAGER_MEMBER_FIELD_FORBIDDEN'};
      const username=body.username===undefined?member.username:normalizeUsername(body.username);
      const crmEmployeeId=body.crmEmployeeId===undefined?member.crmEmployeeId:(body.crmEmployeeId?String(body.crmEmployeeId).trim():null);
      if(!String(body.name??member.name).trim()||!username||store.members.some((item)=>item.id!==memberId&&normalizeUsername(item.username)===username))return {error:'INVALID_OR_DUPLICATE_USERNAME'};
      if(crmEmployeeId&&store.members.some((item)=>item.id!==memberId&&item.active&&item.crmEmployeeId===crmEmployeeId))return {error:'DUPLICATE_CRM_EMPLOYEE_ID'};
      const securityChanged=username!==member.username;
      Object.assign(member,{name:body.name===undefined?member.name:String(body.name).trim(),username,crmEmployeeId});
      if(securityChanged)member.tokenVersion++;
      await store.save();if(crmEmployeeId)await this.syncJoinedAt([member]);await this.audit(id,'MEMBER_PROFILE_UPDATE','MEMBER',member.id,{name:member.name,username:member.username,crmEmployeeId:member.crmEmployeeId,editorRole:'MANAGER'});return publicMember(member);
    }
    if (!isTeamAdmin(actor)) return { error: 'FORBIDDEN' };
    if(actor.departmentAccess&&(!canAdminMember(actor,member)||body.role!==undefined&&!['OPERATOR','MANAGER'].includes(body.role)||body.teamId!==undefined&&!canAdminTeam(actor,body.teamId)))return {error:'OUTSIDE_SCOPE'};
    if(isBrandScopedAdmin(actor)&&(!canAccessMemberScope(actor,member)||body.role==='SUPER_ADMIN'||body.role==='ZHENYAN_ADMIN'||body.role==='YEMEI_ADMIN'||body.teamId!==undefined&&!canAccessTeamScope(actor,body.teamId)))return {error:'OUTSIDE_SCOPE'};
    if(member.role==='SUPER_ADMIN'&&(body.role&&body.role!=='SUPER_ADMIN'))return {error:'CANNOT_CHANGE_SUPER_ADMIN'};
    const username=body.username===undefined?member.username:normalizeUsername(body.username);
    const crmEmployeeId=body.crmEmployeeId===undefined?member.crmEmployeeId:(body.crmEmployeeId?String(body.crmEmployeeId).trim():null);
    const role=(body.role??member.role) as Role; const teamId=body.teamId===undefined?member.teamId:body.teamId;
    if(!username||store.members.some((item)=>item.id!==memberId&&normalizeUsername(item.username)===username))return {error:'INVALID_OR_DUPLICATE_USERNAME'};
    if(actor.departmentAccess&&crmEmployeeId&&crmEmployeeId!==member.crmEmployeeId&&
       store.members.some(item=>item.id!==memberId&&item.crmEmployeeId===crmEmployeeId&&!canAdminMember(actor,item)))return {error:'DUPLICATE_CRM_EMPLOYEE_ID'};
    if(crmEmployeeId&&store.members.some((item)=>item.id!==memberId&&item.active&&item.crmEmployeeId===crmEmployeeId))return {error:'DUPLICATE_CRM_EMPLOYEE_ID'};
    if(role==='MANAGER'&&!teamId)return {error:'MANAGER_TEAM_REQUIRED'};
    if(role==='MANAGER'&&store.members.some((item)=>item.id!==memberId&&item.active&&item.role==='MANAGER'&&item.teamId===teamId))return {error:'TEAM_MANAGER_EXISTS'};
    if(body.employmentStatus==='LEFT'&&member.employmentStatus!=='LEFT')return {error:'LEAVE_APPROVAL_REQUIRED'};
    const employmentStatus:'IN_SERVICE'|'LEFT'=body.employmentStatus===undefined?member.employmentStatus:body.employmentStatus==='LEFT'?'LEFT':'IN_SERVICE';
    const employmentChanged=employmentStatus!==member.employmentStatus;const nextActive=employmentStatus==='LEFT'?false:body.active===undefined?(employmentChanged?true:member.active):body.active;
    const securityChanged=username!==member.username||role!==member.role||teamId!==member.teamId||nextActive!==member.active||employmentChanged;
    const joinedAt=body.joinedAt===undefined?member.joinedAt:/^\d{4}-\d{2}-\d{2}$/.test(String(body.joinedAt))?new Date(`${body.joinedAt}T00:00:00+08:00`).toISOString():member.joinedAt;
    const manualJoinedAtChanged=body.joinedAt!==undefined;const managerChanged=role==='MANAGER'&&(member.role!=='MANAGER'||teamId!==member.teamId);Object.assign(member,{name:body.name===undefined?member.name:String(body.name).trim(),username,crmEmployeeId,role,teamId,active:nextActive,permissions:['MANAGER','OPERATOR'].includes(role)?(body.permissions===undefined?member.permissions:updatedMemberPermissions(role,body.permissions,role===member.role?member.permissions:[])):[],joinedAt,joinedAtSource:manualJoinedAtChanged?'MANUAL':member.joinedAtSource,employmentStatus,leftAt:employmentStatus==='LEFT'?(member.leftAt??new Date().toISOString()):null,managerAssignedAt:role==='MANAGER'?(managerChanged?new Date().toISOString():member.managerAssignedAt??new Date().toISOString()):null,id:member.id});
    if(securityChanged)member.tokenVersion++;await store.save();if(crmEmployeeId)await this.syncJoinedAt([member]); await this.audit(id,'MEMBER_UPDATE','MEMBER',member.id,{name:member.name,role:member.role,teamId:member.teamId,active:member.active,employmentStatus:member.employmentStatus,leftAt:member.leftAt,joinedAtSource:member.joinedAtSource}); return publicMember(member);
  }
  @Post('admin/members/batch-permissions') async batchUpdateMemberPermissions(@Headers('x-demo-user') id:string|undefined,@Body() body:any) {
    const actor=currentUser(id);if(!isTeamAdmin(actor))return {error:'FORBIDDEN'};
    const role=String(body.role??'') as Role;
    if(role!=='MANAGER'&&role!=='OPERATOR')return {error:'INVALID_ROLE'};
    const memberIds=Array.isArray(body.memberIds)?[...new Set(body.memberIds.map(String))]:[];
    if(!memberIds.length)return {error:'MEMBERS_REQUIRED'};
    const members=store.members.filter(member=>memberIds.includes(member.id));
    if(members.length!==memberIds.length||members.some(member=>member.role!==role||!canAdminMember(actor,member)))return {error:'INVALID_BATCH_MEMBERS'};
    const permissions=normalizedPermissions(role,body.permissions);
    if(!hasRequiredHomeModule(role,permissions))return {error:'HOME_MODULE_REQUIRED'};
    for(const member of members)member.permissions=permissions;
    await store.save();
    await this.audit(id,'MEMBER_BATCH_PERMISSION_UPDATE','MEMBER_BATCH',role,{role,memberIds,permissions});
    return {updated:members.length,role,permissions};
  }
  @Delete('admin/members/:id') async deleteMember(@Headers('x-demo-user') id:string|undefined,@Param('id') memberId:string) {
    const actor=currentUser(id);if(!isTeamAdmin(actor))return {error:'FORBIDDEN'};if(memberId===actor.id)return {error:'CANNOT_DELETE_SELF'};
    const index=store.members.findIndex((member)=>member.id===memberId);if(index<0)return {error:'NOT_FOUND'};if(store.members[index].role==='SUPER_ADMIN')return {error:'CANNOT_DELETE_SUPER_ADMIN'};
    if(!canAdminMember(actor,store.members[index]))return {error:'OUTSIDE_SCOPE'};
    if(store.members[index].employmentStatus==='LEFT'||store.leaveRequests.some(request=>request.memberId===memberId&&request.status!=='REJECTED'))return {error:'LEAVE_HISTORY_REQUIRED'};
    if(actor.departmentAccess&&store.tasks.some(task=>(task.assigneeId===memberId||task.creatorId===memberId)&&!canAdminTeam(actor,task.teamId)))return {error:'OUTSIDE_SCOPE'};
    const memberName=store.members[index].name;store.members.splice(index,1);for(let i=store.goals.length-1;i>=0;i--)if(store.goals[i].userId===memberId)store.goals.splice(i,1);for(let i=store.tasks.length-1;i>=0;i--)if(store.tasks[i].assigneeId===memberId||store.tasks[i].creatorId===memberId)store.tasks.splice(i,1);await store.save();await this.audit(id,'MEMBER_DELETE','MEMBER',memberId,{name:memberName});return {success:true};
  }
  @Post('admin/members/:id/reset-password') async resetPassword(@Headers('x-demo-user') id:string|undefined,@Param('id') memberId:string,@Body() body:any) {
    const actor=currentUser(id);const member=store.members.find((item)=>item.id===memberId); const password=String(body.initialPassword??'');
    if (!member) return { error:'NOT_FOUND' };if(!isTeamAdmin(actor)&&!canManagerEditMember(actor,member))return {error:'FORBIDDEN'};if((isBrandScopedAdmin(actor)||actor.departmentAccess)&&!canAdminMember(actor,member))return {error:'OUTSIDE_SCOPE'}; if (password.length<8) return { error:'PASSWORD_TOO_SHORT' }; setPassword(member,password,false); await store.save(); await this.audit(id,'MEMBER_PASSWORD_RESET','MEMBER',member.id,{name:member.name,editorRole:actor.role}); return { success:true };
  }
  @Post('admin/metric-definitions') async createMetric(@Headers('x-demo-user') id: string | undefined, @Body() body: any) {
    if (currentUser(id).role !== 'SUPER_ADMIN') return { error: 'FORBIDDEN' };
    if (store.metrics.some((item) => item.code === body.code)) return { error: 'DUPLICATE_CODE' };
    const metric = { id: `metric-${Date.now()}`, code: String(body.code), name: String(body.name), unit: String(body.unit), crmField: body.crmField ?? null, enabled: body.enabled !== false };
    store.metrics.push(metric); await store.save(); await this.audit(id,'METRIC_CREATE','METRIC',metric.id,{code:metric.code,name:metric.name}); return metric;
  }
  @Patch('admin/metric-definitions/:id') async updateMetric(@Headers('x-demo-user') id: string | undefined, @Param('id') metricId: string, @Body() body: any) {
    if (currentUser(id).role !== 'SUPER_ADMIN') return { error: 'FORBIDDEN' };
    const metric = store.metrics.find((item) => item.id === metricId); if (!metric) return { error: 'NOT_FOUND' };
    Object.assign(metric, { ...body, id: metric.id, code: metric.code }); await store.save(); await this.audit(id,'METRIC_UPDATE','METRIC',metric.id,{code:metric.code,name:metric.name,enabled:metric.enabled}); return metric;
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
    await store.save(); await this.audit(id,'GOAL_BATCH_SAVE','GOAL',undefined,{month:String(body.month),scope,count:results.length}); return { created:results.length, goals:results };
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
    Object.assign(goal,{month,target}); await store.save(); await this.audit(id,'GOAL_UPDATE','GOAL',goal.id,{month,target,metricCode:goal.metricCode}); return goal;
  }
  @Delete('admin/goals/:id') async deleteGoal(@Headers('x-demo-user') id:string|undefined,@Param('id') goalId:string) {
    const actor=currentUser(id);if (!isTeamAdmin(actor)) return { error:'FORBIDDEN' };
    const index=store.goals.findIndex((goal)=>goal.id===goalId); if(index<0)return { error:'NOT_FOUND' };
    const goal=store.goals[index];
    if(!['first_dispatch_customers','gmv'].includes(goal.metricCode))return {error:'HISTORICAL_GOAL_READ_ONLY'};
    if(!canWriteGoal(actor,goal.scope,goal.scope==='TEAM'?goal.teamId:goal.userId,store.members,store.teams))return {error:'OUTSIDE_SCOPE'};
    store.goals.splice(index,1); await store.save(); await this.audit(id,'GOAL_DELETE','GOAL',goalId,{month:goal.month,metricCode:goal.metricCode,target:goal.target}); return { success:true };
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
    const now=new Date().toISOString(); const report:any={id:existing?.id??`report-${date}-${actor.id}`,date,userId:actor.id,accountCount,activeAccounts,privateMessages,accountDetails:accountDetails??existing?.accountDetails??[],evidenceUrl:body.evidenceUrl?String(body.evidenceUrl):null,evidenceNote:body.evidenceNote?String(body.evidenceNote):null,status:'PENDING',reviewerId:null,reviewNote:null,reviewedAt:null,createdAt:existing?.createdAt??now,updatedAt:now}; const saved=await store.upsertDailyReport(report); await this.audit(id,'DAILY_REPORT_SAVE','DAILY_REPORT',saved.id,{date,accountCount,privateMessages,accountDetails:accountDetails?.length??0,resubmitted:date!==defaultDate}); return saved;
  }
  @Patch('daily-reports/:id/review') async reviewDailyReport(@Headers('x-demo-user') id:string|undefined,@Param('id') reportId:string,@Body() body:any) {
    const actor=currentUser(id); if(actor.role==='OPERATOR')return {error:'FORBIDDEN'}; const report=store.dailyReports.find((item)=>item.id===reportId); if(!report)return {error:'NOT_FOUND'}; const member=store.members.find((item)=>item.id===report.userId); if(actor.role==='MANAGER'&&member?.teamId!==actor.teamId)return {error:'OUTSIDE_TEAM'}; if(isBrandScopedAdmin(actor)&&!canAccessMemberScope(actor,member))return {error:'OUTSIDE_SCOPE'}; const status=body.status==='APPROVED'?'APPROVED':body.status==='NEEDS补充'?'NEEDS补充':null; if(!status)return {error:'INVALID_REVIEW_STATUS'}; const reviewedAt=new Date().toISOString();const saved=await store.updateDailyReport(report.id,{status,reviewerId:actor.id,reviewNote:body.reviewNote?String(body.reviewNote):null,reviewedAt,updatedAt:reviewedAt});await this.audit(id,'DAILY_REPORT_REVIEW','DAILY_REPORT',saved.id,{status});return saved;
  }
  @Post('daily-goals/batch') async setDailyGoals(@Headers('x-demo-user') id:string|undefined,@Body() body:any) {
    const actor=currentUser(id);if(!canManage(actor.role)&&!actor.departmentAccess)return {error:'FORBIDDEN'};const requestedDate=String(body.date??'');const startDate=String(body.startDate??requestedDate??shanghaiDate());const endDate=String(body.endDate??startDate);const target=Number(body.target);const targetIds:string[]=Array.isArray(body.targetIds)?body.targetIds.map(String):[];
    const isLongTerm=requestedDate==='LONG_TERM';const dates=isLongTerm?['LONG_TERM']:[] as string[];
    if(!isLongTerm){if(!/^\d{4}-\d{2}-\d{2}$/.test(startDate)||!/^\d{4}-\d{2}-\d{2}$/.test(endDate)||startDate>endDate||shiftDate(startDate,30)<endDate)return {error:'INVALID_DAILY_GOAL_RANGE'};for(let date=startDate;date<=endDate;date=shiftDate(date,1))dates.push(date);}
    if(!Number.isSafeInteger(target)||target<0||!targetIds.length)return {error:'INVALID_DAILY_GOAL'};
    const allowed=store.members.filter((member)=>member.active&&member.role!=='SUPER_ADMIN'&&(actor.departmentAccess?canReadDepartmentMember(actor,member):isGlobalAdmin(actor)||isBrandScopedAdmin(actor)&&canAccessMemberScope(actor,member)||member.teamId===actor.teamId));if(targetIds.some((targetId)=>!allowed.some((member)=>member.id===targetId)))return {error:'OUTSIDE_TEAM'};
    if(!isLongTerm&&dates.some((date)=>targetIds.some((targetId)=>target<onboardingDispatchTarget(allowed.find((member)=>member.id===targetId)!.joinedAt,date).target)))return {error:'BELOW_ONBOARDING_REQUIREMENT'};
    const results:any[]=[];for(const date of dates)for(const targetId of targetIds){const existing=dailyDispatchGoal(store.dailyGoals,targetId,date)?.date===date?dailyDispatchGoal(store.dailyGoals,targetId,date):undefined;if(existing){existing.target=target;existing.creatorId=actor.id;results.push(existing);}else{const goal:any={id:`daily-${Date.now()}-${results.length}`,date,userId:targetId,metricCode:'first_dispatch_customers',target,creatorId:actor.id,createdAt:new Date().toISOString()};store.dailyGoals.push(goal);results.push(goal);}}
    await store.save();await this.audit(id,'DAILY_GOAL_BATCH_SAVE','DAILY_GOAL',undefined,{startDate:isLongTerm?'LONG_TERM':startDate,endDate:isLongTerm?'LONG_TERM':endDate,target,memberCount:targetIds.length,dateCount:dates.length,count:results.length});return {saved:results.length,dates:dates.length,goals:results};
  }
  @Delete('daily-goals/:id') async deleteDailyGoal(@Headers('x-demo-user') id:string|undefined,@Param('id') goalId:string) {
    const actor=currentUser(id);if(!canManage(actor.role)&&!actor.departmentAccess)return {error:'FORBIDDEN'};const index=store.dailyGoals.findIndex((goal)=>goal.id===goalId);if(index<0)return {error:'NOT_FOUND'};const goal=store.dailyGoals[index];const member=store.members.find((item)=>item.id===goal.userId);if(!actor.departmentAccess&&actor.role==='MANAGER'&&member?.teamId!==actor.teamId)return {error:'OUTSIDE_TEAM'};if(actor.departmentAccess?!canReadDepartmentMember(actor,member):isBrandScopedAdmin(actor)&&!canAccessMemberScope(actor,member))return {error:'OUTSIDE_SCOPE'};store.dailyGoals.splice(index,1);await store.save();await this.audit(id,'DAILY_GOAL_DELETE','DAILY_GOAL',goalId,{date:goal.date,userId:goal.userId,target:goal.target});return {success:true};
  }
  @Get('metrics/daily-guidance') async dailyGuidance(@Headers('x-demo-user') id?:string) {
    const actor=currentUser(id);if(actor.role!=='OPERATOR')return {error:'FORBIDDEN'};
    const date=shanghaiDate(),month=date.slice(0,7),onboarding=onboardingDispatchTarget(actor.joinedAt,date),manualDaily=dailyDispatchGoal(store.dailyGoals,actor.id,date),manualDailyTarget=Math.max(0,Number(manualDaily?.target??0)),requiredToday=Math.max(onboarding.target,manualDailyTarget),crmEmployeeIds=actor.crmEmployeeId?[actor.crmEmployeeId]:[],brand=brandForMember(store.teams,actor);
    const todayResult=(await this.crm.facts('dispatch_goal',[{date,brand,crmEmployeeIds,bindingRequired:true}],1))[0];
    if(!factsReady([todayResult],['first_dispatch_customers']))return CRM_DATA_UNAVAILABLE;
    const todayActual=Math.max(0,Number(todayResult.values.first_dispatch_customers));
    return {date,month,todayActual,suggestedToday:requiredToday,remainingToday:Math.max(0,requiredToday-todayActual),requiredToday,onboarding,manualDailyTarget,basis:'MANAGER_SET_TARGET',syncStatus:todayResult.syncStatus==='SUCCESS'&& !todayResult.warning?'SUCCESS':'UNAVAILABLE'};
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
    const scope={ month, brand:brandForMembers(store.teams,selected), crmEmployeeIds, bindingRequired: user.role !== 'SUPER_ADMIN' || !!userId || !!teamId };
    if(includeRate==='false')return (await this.crm.facts('summary_core',[scope],seed))[0];
    return this.crm.summary(scope,seed);
  }
  @Get('metrics/historical-dispatch-value') async historicalDispatchValue(@Headers('x-demo-user') id?:string,@Query('month') month=shanghaiMonth(),@Query('reference') reference?:string,@Query('teamId') requestedTeamId?:string,@Query('userId') requestedUserId?:string,@Query('brand') requestedBrand?:string) {
    const actor=currentUser(id);if(!/^\d{4}-\d{2}$/.test(month))return {error:'INVALID_MONTH'};
    const endDate=shiftDate(`${month}-01`,-1);
    if(reference!==undefined&&reference!=='TEAM'&&reference!=='BRAND')return {error:'INVALID_SCOPE'};
    const {teamId:reportTeamId,teams:reportTeams,personal}=reportTeamScope(actor,requestedTeamId);
    if(requestedTeamId&&!(isOperatingDepartment(actor)?canAdminTeam(actor,requestedTeamId):canAccessTeamScope(actor,requestedTeamId)))return {error:'OUTSIDE_SCOPE'};
    let members=boardMembers(actor,store.members,requestedTeamId).filter(member=>!requestedTeamId||member.teamId===requestedTeamId);
    if(requestedUserId!==undefined||requestedBrand!==undefined){
      if(reference!==undefined)return {error:'INVALID_SCOPE'};
      if(requestedBrand!==undefined&&!['ALL','ZHENYAN','YEMEI'].includes(requestedBrand))return {error:'INVALID_BRAND'};
      if(requestedBrand&&requestedBrand!=='ALL'&&!isGlobalAdmin(actor)&&!reportTeams.some(team=>(team.brand??'ZHENYAN')===requestedBrand))return {error:'OUTSIDE_SCOPE'};
      const teamId=reportTeamId;
      const teamIds=new Set(reportTeams.filter(team=>(!teamId||team.id===teamId)&&(!requestedBrand||requestedBrand==='ALL'||(team.brand??'ZHENYAN')===requestedBrand)).map(team=>team.id));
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
  @Get('metrics/brand-summary') async brandSummary(@Headers('x-demo-user') id:string|undefined,@Query('brand') requestedBrand='ALL',@Query('startDate') requestedStart?:string,@Query('endDate') requestedEnd?:string) {
    const actor=currentUser(id);if(!isAdmin(actor))return {error:'FORBIDDEN'};
    const requested=['ALL','ZHENYAN','YEMEI'].includes(requestedBrand)?requestedBrand as 'ALL'|'ZHENYAN'|'YEMEI':'ALL';
    const brand=isBrandScopedAdmin(actor)?(actor.role==='ZHENYAN_ADMIN'?'ZHENYAN':'YEMEI'):requested;
    const today=shanghaiDate();const month=today.slice(0,7);const startDate=/^\d{4}-\d{2}-\d{2}$/.test(requestedStart??'')?String(requestedStart):`${month}-01`;const endDate=/^\d{4}-\d{2}-\d{2}$/.test(requestedEnd??'')?String(requestedEnd):today;
    if(startDate>endDate)return {error:'INVALID_DATE_RANGE'};
    const [rangeSummary,todaySummary]=await readSummaryPlan(this.crm,[{scope:{startDate,endDate,brand},seed:8},{scope:{date:today,brand},seed:8}]);
    const goals=store.brandGoals.filter((goal)=>goal.month===startDate.slice(0,7)&&goal.brand===brand);
    const completion=Object.fromEntries(goals.map((goal)=>[goal.metricCode,goal.target?Math.round(Number(rangeSummary.values[goal.metricCode]??0)/goal.target*10_000)/100:0]));
    return {brand,startDate,endDate,month:rangeSummary,today:todaySummary,goals,completion};
  }
  @Get('metrics/sales-board') async salesBoard(@Headers('x-demo-user') id:string|undefined,@Query('teamId') requestedTeamId:string,@Query('startDate') startDate:string,@Query('endDate') endDate:string,@Query('brand') brand='ALL',@Query('section') section='overview',@Query('userId') requestedUserId?:string) {
    const actor=currentUser(id);
    const {department,teamId,teams,fixedBrand,personal}=reportTeamScope(actor,requestedTeamId);
    if(personal&&section==='members')return {error:'FORBIDDEN'};
    if(teamId&&!store.teams.some(team=>team.id===teamId))return {error:'INVALID_TEAM'};
    if(teamId&&!teams.some(team=>team.id===teamId))return {error:'OUTSIDE_SCOPE'};
    if(!['ALL','ZHENYAN','YEMEI'].includes(brand))return {error:'INVALID_BRAND'};
    let period;try{period=salesPeriod(startDate,endDate,shanghaiDate());}catch{return {error:'INVALID_DATE_RANGE'};}
    if(process.env.CRM_GATEWAY_MODE!=='gateway'||!process.env.CRM_GATEWAY_URL||!process.env.CRM_GATEWAY_TOKEN)return {error:'CRM_NOT_CONFIGURED'};
    if(department&&brand!=='ALL'&&brand!==department.brand)return {error:'OUTSIDE_SCOPE'};
    const effectiveBrand=fixedBrand??brand;
    const scopedTeams=teams.filter(team=>(!teamId||team.id===teamId)&&(effectiveBrand==='ALL'||(team.brand??'ZHENYAN')===effectiveBrand));
    if(teamId&&!scopedTeams.length)return {error:'OUTSIDE_SCOPE'};
    const teamIds=new Set(scopedTeams.map(team=>team.id));const userId=personal?actor.id:requestedUserId;
    const allowed=store.members.filter(member=>member.role!=='SUPER_ADMIN'&&teamIds.has(member.teamId??'')&&memberInPeriod(member,startDate,endDate));
    if(userId&&!allowed.some(member=>member.id===userId))return {error:'OUTSIDE_SCOPE'};
    if(userId&&section==='members')return {error:'FORBIDDEN'};
    const members=userId?allowed.filter(member=>member.id===userId):allowed;
    const ids=[...new Set(members.flatMap(member=>member.crmEmployeeId?[member.crmEmployeeId]:[]))];
    const bindingRequired=!!(department||teamId||userId);
    if(bindingRequired&&!ids.length)return {error:'CRM_BINDING_REQUIRED'};
    const scope={brand:effectiveBrand as 'ALL'|'ZHENYAN'|'YEMEI',bindingRequired};
    const scopeIds=bindingRequired?ids:[];
    try {
      if(section==='dispatch-city'){
        const raw=await this.crm.dispatchCities({...scope,startDate,endDate,crmEmployeeIds:scopeIds});
        const partial=scope.bindingRequired&&members.some(hasMissingDispatchBinding);
        return {section,teamId,brand:effectiveBrand,...period,asOf:endDate,...dispatchCityCoverage(raw,partial),updatedAt:new Date().toISOString()};
      }
      if(section==='dispatch-top'){
        const rows=await this.crm.dispatchProjectCounts({...scope,startDate,endDate,crmEmployeeIds:scopeIds});
        const projects=rankDispatchProjects(rows);
        const partial=bindingRequired&&members.some(hasMissingDispatchBinding);
        return {section,teamId,brand:effectiveBrand,...period,projects,syncStatus:'SUCCESS',warning:partial?'部分成员未绑定 CRM，榜单仅覆盖已绑定成员。':undefined,updatedAt:new Date().toISOString()};
      }
      if(section==='summary'){
        const [value]=await this.crm.facts('sales_core',[{...scope,startDate,endDate,crmEmployeeIds:scopeIds}],4);
        if(!factsReady([value],['deal_customers','gmv','deal_orders']))return {error:'CRM_QUERY_FAILED'};
        const gmv=value.values.gmv,orders=value.values.deal_orders;
        return {section:'summary',teamId,brand,...period,summary:{gmv,deal_orders:orders,deal_customers:value.values.deal_customers,average_order_value:consistentAverageOrderValue(gmv,orders)},syncStatus:value.syncStatus,syncedAt:value.syncedAt,warning:value.warning,updatedAt:new Date().toISOString()};
      }
      if(section==='current'||section==='previous'){
        const start=section==='current'?startDate:period.previousStart,end=section==='current'?endDate:period.previousEnd;
        const raw=await this.crm.salesAnalysis({...scope,startDate:start,endDate:end,crmEmployeeIds:scopeIds});
        if(raw.warning)return {error:'CRM_QUERY_FAILED'};
        const value={...raw,dispatch_projects:groupDeepDiveDispatchProjects(raw.dispatch_projects)};
        return {section,teamId,brand,...period,[section]:value,syncStatus:'SUCCESS',syncedAt:raw.syncedAt,cacheValidUntil:raw.cacheValidUntil,cacheTtlSeconds:raw.cacheTtlSeconds,updatedAt:new Date().toISOString()};
      }
      if(section!=='members'){
        // The two periods are independent local-mirror reads. Run them
        // together so the sales board waits for the slower query once instead
        // of adding both long query times serially.
        const [currentRaw,previousRaw]=await Promise.all([
          this.crm.salesAnalysis({...scope,startDate,endDate,crmEmployeeIds:scopeIds}),
          this.crm.salesAnalysis({...scope,startDate:period.previousStart,endDate:period.previousEnd,crmEmployeeIds:scopeIds}),
        ]);
        if(currentRaw.warning||previousRaw.warning)return {error:'CRM_QUERY_FAILED'};
        const current={...currentRaw,dispatch_projects:groupDeepDiveDispatchProjects(currentRaw.dispatch_projects)};
        const previous={...previousRaw,dispatch_projects:groupDeepDiveDispatchProjects(previousRaw.dispatch_projects)};
        return {teamId,brand,...period,current,previous,syncStatus:'SUCCESS',syncedAt:currentRaw.syncedAt,cacheValidUntil:currentRaw.cacheValidUntil,cacheTtlSeconds:currentRaw.cacheTtlSeconds,updatedAt:new Date().toISOString()};
      }
      // Still lazy, but all member/current/previous scopes share one batch.
      const queried=await this.crm.facts('sales_core',members.flatMap(member=>[{...scope,startDate,endDate,crmEmployeeIds:member.crmEmployeeId?[member.crmEmployeeId]:[],bindingRequired:true},{...scope,startDate:period.previousStart,endDate:period.previousEnd,crmEmployeeIds:member.crmEmployeeId?[member.crmEmployeeId]:[],bindingRequired:true}]));
      const contributions=members.map((member,index)=>{
        if(!member.crmEmployeeId)return {id:member.id,name:member.name,role:member.role,status:'UNBOUND',current:null,previous:null};
        const now=queried[index*2],before=queried[index*2+1];
        const nowReady=factsReady([now],['gmv','deal_orders','deal_customers']),beforeReady=factsReady([before],['gmv','deal_orders','deal_customers']);
        return {id:member.id,name:member.name,role:member.role,status:nowReady?'SUCCESS':'UNAVAILABLE',previousStatus:beforeReady?'SUCCESS':'UNAVAILABLE',current:nowReady?now.values:null,previous:beforeReady?before.values:null};
      });
      return {members:contributions};
    }catch{return {error:'CRM_QUERY_FAILED'};}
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
    const summaries=rateOnly?await withCrmPriority('reference',()=>this.crm.facts('member_progress_rate',scopes,4))
      :includeRate==='false'?await this.crm.facts('member_progress_core',scopes,4):await this.crm.memberProgressSummaries(scopes,4);
    const rows=members.map((member,index)=>{
      const result=summaries[index];
      return {memberId:member.id,values:result.values,syncStatus:result.syncStatus,syncedAt:result.syncedAt,warning:result.warning,bound:!!member.crmEmployeeId};
    });
    return {teamId:teamId??'',startDate,endDate,rows,...(rateOnly?{section:'rate'}:{})};
  }
  @Get('metrics/personal-dashboard') async personalDashboard(@Headers('x-demo-user') id:string|undefined,@Query('date') requestedDate?:string){
    const actor=currentUser(id);if(actor.role!=='OPERATOR')return {error:'FORBIDDEN'};
    const date=requestedDate??shiftDate(shanghaiDate(),-1);
    try{salesPeriod(date,date,shanghaiDate());}catch{return {error:'INVALID_DATE'};}
    const accounts=await store.operatingAccounts([actor.id]);
    const report=store.dailyReports.find(item=>item.userId===actor.id&&item.date===date);
    const brand=brandForMember(store.teams,actor);
    const summary=await this.crm.summary({date,brand,crmEmployeeIds:actor.crmEmployeeId?[actor.crmEmployeeId]:[],bindingRequired:true},1,snapshotCacheMs(date));
    const reliable=!!actor.crmEmployeeId&&summary.syncStatus==='SUCCESS'&&!summary.warning;
    // Old open browser tabs still read these shapes. Preserve only explicit
    // unknown placeholders; never fetch references or invent zero benchmarks.
    const pendingBenchmark={memberCount:null,accountAverage:null,privateMessageAverage:null,customerAverage:null,conversionRate:null};
    const messages=report?.privateMessages??null,goal=dailyDispatchGoal(store.dailyGoals,actor.id,date),dailyLeadTarget=Math.max(onboardingDispatchTarget(actor.joinedAt,date).target,Number(goal?.target??0));
    return {date,accountCount:accounts.filter(a=>a.status==='NORMAL'&&['抖音','小红书'].includes(a.platform)).length,
      privateMessages:messages,totalCustomers:reliable?Number(summary.values.total_customers??0):null,validLeads:reliable?Number(summary.values.valid_leads??0):null,dispatchCustomers:reliable?Number(summary.values.dispatch_customers??0):null,firstDispatchCustomers:reliable?summary.values.first_dispatch_customers??null:null,dailyLeadTarget,
      conversionRate:reliable&&messages?Math.round(Number(summary.values.total_customers??0)/messages*10000)/100:null,
      reportUpdatedAt:report?.updatedAt??null,reportStatus:report?.status??null,syncStatus:summary.syncStatus,syncedAt:summary.syncedAt,cacheValidUntil:summary.cacheValidUntil,cacheTtlSeconds:summary.cacheTtlSeconds,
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
  @Get('metrics/data-center') async dataCenter(@Headers('x-demo-user') id:string|undefined,@Query('brand') requestedBrand='ALL',@Query('startDate') startDate=shanghaiDate(),@Query('endDate') endDate=shanghaiDate(),@Query('teamId') requestedTeamId?:string,@Query('userId') requestedUserId?:string,@Query('summaryOnly') summaryOnly?:string,@Query('rowsOnly') rowsOnly?:string) {
    const actor=currentUser(id);if(!/^\d{4}-\d{2}-\d{2}$/.test(startDate)||!/^\d{4}-\d{2}-\d{2}$/.test(endDate)||startDate>endDate)return {error:'INVALID_DATE_RANGE'};
    const requested=['ALL','ZHENYAN','YEMEI'].includes(requestedBrand)?requestedBrand as 'ALL'|'ZHENYAN'|'YEMEI':'ALL';
    const {department,teamId,teams,fixedBrand,personal}=reportTeamScope(actor,requestedTeamId);
    if(department&&requested!=='ALL'&&requested!==department.brand)return {error:'OUTSIDE_SCOPE'};
    const brand=fixedBrand??requested;
    const userId=personal?actor.id:requestedUserId;
    const scopedTeams=teams.filter((team)=>(!teamId||team.id===teamId)&&(brand==='ALL'||(team.brand??'ZHENYAN')===brand));if(teamId&&!scopedTeams.length)return {error:'OUTSIDE_SCOPE'};
    const teamIds=new Set(scopedTeams.map((team)=>team.id));const allowedMembers=store.members.filter((member)=>member.role!=='SUPER_ADMIN'&&teamIds.has(member.teamId??'')&&memberInPeriod(member,startDate,endDate));if(userId&&!allowedMembers.some((member)=>member.id===userId))return {error:'OUTSIDE_SCOPE'};
    const selected=userId?allowedMembers.filter((member)=>member.id===userId):(department||teamId)?allowedMembers:[];const selectedIds=[...new Set(selected.map((member)=>member.crmEmployeeId).filter((value):value is string=>!!value))];
    const scope={startDate,endDate,brand,crmEmployeeIds:selectedIds,bindingRequired:!!(department||teamId||userId)};
    const loadRows=async()=>{
      const entities=userId?selected:teamId?allowedMembers:scopedTeams;
      const rowMembers=entities.map((entity:any)=>teamId||userId?[entity]:store.members.filter(member=>member.role!=='SUPER_ADMIN'&&member.teamId===entity.id&&memberInPeriod(member,startDate,endDate)));
      const results=await this.crm.summaries(rowMembers.map(members=>({startDate,endDate,brand,crmEmployeeIds:[...new Set(members.flatMap(member=>member.crmEmployeeId?[member.crmEmployeeId]:[]))],bindingRequired:true})),4);
      return entities.map((entity:any,index)=>{const item=results[index];return {id:entity.id,name:entity.name,kind:teamId||userId?'MEMBER':'TEAM',memberCount:rowMembers[index].length,syncStatus:item.syncStatus,warning:item.warning,syncedAt:item.syncedAt,...item.values};});
    };
    if(rowsOnly==='true'){
      const rows=await loadRows();
      return {rows};
    }
    const summary=await this.crm.summary(scope,8);
    if(summaryOnly==='true')return {brand,startDate,endDate,teamId:teamId??null,userId:userId??null,summary,rows:[]};
    const rows=await loadRows();
    return {brand,startDate,endDate,teamId:teamId??null,userId:userId??null,summary,rows};
  }
  private async comparisonProjectRankings<Row extends {scope:GatewayScope}>(targets:Row[]) {
    const bound=targets.filter(({scope})=>!!scope.crmEmployeeIds?.length);
    const results=await withCrmPriority('reference',()=>this.crm.dispatchProjectCountsBatch(bound.map(({scope})=>scope)));
    const byTarget=new Map(bound.map((target,index)=>[target,results[index]]));
    return targets.map(target=>{
      const rows=byTarget.get(target);
      if(!target.scope.crmEmployeeIds?.length)return {...target,projects:null,status:'UNBOUND' as const};
      if(rows){
        try{return {...target,projects:rankDispatchProjects(rows),status:'SUCCESS' as const};}
        catch{/* An invalid total leaves just this row unavailable. */}
      }
      return {...target,projects:null,status:'UNAVAILABLE' as const};
    });
  }

  private async comparisonCityCoverage<Row extends {scope:GatewayScope; partial?:boolean}>(targets:Row[]) {
    const bound=targets.filter(({scope})=>!!scope.crmEmployeeIds?.length);
    const results=await withCrmPriority('reference',()=>this.crm.dispatchCitiesBatch(bound.map(({scope})=>scope)));
    const byTarget=new Map(bound.map((target,index)=>[target,results[index]]));
    return targets.map(target=>{
      const raw=byTarget.get(target);
      if(raw){
        try{return {...target,cityReport:dispatchCityCoverage(raw,!!target.partial,false),status:'LOADED' as const};}
        catch{/* A malformed city result affects only this row. */}
      }
      return {...target,cityReport:null,status:target.scope.crmEmployeeIds?.length?'UNAVAILABLE' as const:'UNBOUND' as const};
    });
  }

  private async comparisonDealBreakdown<Row extends {scope:GatewayScope}>(targets:Row[]) {
    const bound = targets.filter(({scope}) => !!scope.crmEmployeeIds?.length);
    const results = bound.length
      ? await withCrmPriority('reference', () => this.crm.dealFilingBreakdowns(bound.map(({scope}) => scope))) : [];
    const byTarget = new Map(bound.map((target,index) => [target,results[index]]));
    return targets.map(target => ({
      ...target,
      ...(byTarget.get(target) ?? {sameMonthFiledGmv:null,otherMonthFiledGmv:null}),
    }));
  }

  private async compareTeamRows(teams:StoredTeam[],startDate:string,endDate:string,section:string,requestedIds:string) {
    let selected = teams;
    if (section !== 'performance') {
      if (typeof requestedIds !== 'string') return {error:'INVALID_SCOPE'};
      const ids = new Set(requestedIds.split(',').filter(Boolean));
      if (!ids.size || ids.size > 10) return {error:'INVALID_SCOPE'};
      selected = teams.filter(team => ids.has(team.id));
      if (ids.size !== selected.length) return {error:'OUTSIDE_SCOPE'};
    }
    const byTeam = new Map(selected.map(team => [team.id,[] as typeof store.members]));
    for (const member of store.members) {
      if (!member.teamId || member.role === 'SUPER_ADMIN') continue;
      const eligible = section === 'history' ? isCurrentTeamMember(member) : memberInPeriod(member,startDate,endDate);
      if (eligible) byTeam.get(member.teamId)?.push(member);
    }
    if (section === 'history') {
      const cutoff = shiftDate(`${endDate.slice(0,7)}-01`,-1);
      const memberValues = await withCrmPriority('reference', () => this.liveHistoricalMemberValues([...byTeam.values()].flat(),cutoff));
      const historyByMember = new Map(memberValues.map(value => [value.memberId,value]));
      const values = selected.map(team => ({
        teamId:team.id,
        ...historicalValueAverage((byTeam.get(team.id) ?? []).flatMap(member => {
          const value = historyByMember.get(member.id);
          return value ? [value] : [];
        }),cutoff),
      }));
      return {section,groupBy:'team',endDate:cutoff,values};
    }
    const targets = selected.map(team => {
      const members = byTeam.get(team.id) ?? [];
      const crmEmployeeIds = [...new Set(members.flatMap(member => member.crmEmployeeId ? [member.crmEmployeeId] : []))];
      const scope = {startDate,endDate,brand:brandForTeam(store.teams,team.id),crmEmployeeIds,bindingRequired:true};
      return {team,members,scope};
    });
    if (section === 'cycle') {
      const eligible=targets.filter(({scope,members})=>scope.crmEmployeeIds.length&&!members.some(member=>!member.crmEmployeeId));
      const cycles=await withCrmPriority('reference',()=>this.crm.dispatchCycleSummaries(eligible.map(({scope})=>scope)));
      const byTeam=new Map(eligible.map(({team},index)=>[team.id,cycles[index]]));
      return {section,groupBy:'team',values:targets.map(({team,members})=>{
        const cycle=byTeam.get(team.id);
        return {teamId:team.id,days:cycle?.days??null,samples:cycle?.samples??null,
          syncStatus:cycle?'SUCCESS':members.some(member=>!member.crmEmployeeId)?'UNBOUND':'UNAVAILABLE'};
      })};
    }
    if (section === 'deal-breakdown') {
      const rows = await this.comparisonDealBreakdown(targets);
      const values = rows.map(({team,sameMonthFiledGmv,otherMonthFiledGmv}) =>
        ({teamId:team.id,sameMonthFiledGmv,otherMonthFiledGmv}));
      return {section,groupBy:'team',values};
    }
    if (section === 'projects') {
      const rows=await this.comparisonProjectRankings(targets);
      const values=rows.map(({team,projects,status})=>({teamId:team.id,projects,status}));
      return {section,groupBy:'team',values};
    }
    if (section === 'cities') {
      const rows=await this.comparisonCityCoverage(targets.map(target=>({...target,
        partial:target.members.some(hasMissingDispatchBinding),
      })));
      const values=rows.map(({team,cityReport,status})=>({teamId:team.id,cityReport,status}));
      return {section,groupBy:'team',values};
    }

    // Each CRM scope contains one team's distinct channels, even if several
    // employees are attached to the same channel.
    const bound = targets.filter(({scope}) => scope.crmEmployeeIds.length > 0);
    const summaries = bound.length ? await this.crm.facts('comparison',bound.map(({scope}) => scope)) : [];
    const summaryByTeam = new Map(bound.map(({team},index) => [team.id,summaries[index]]));
    const operatorTeam = new Map(targets.flatMap(({team,members}) =>
      members.filter(member => member.role === 'OPERATOR').map(member => [member.id,team.id] as const)));
    const messages = new Map<string,number>();
    for (const report of store.dailyReports) {
      const teamId = operatorTeam.get(report.userId);
      if (teamId && report.date >= startDate && report.date <= endDate) {
        messages.set(teamId,(messages.get(teamId) ?? 0) + report.privateMessages);
      }
    }
    const rows = targets.map(({team,members,scope}) => {
      const summary = summaryByTeam.get(team.id);
      const unboundOperators = members.filter(member => member.role === 'OPERATOR' && !member.crmEmployeeId).length;
      const warning = !scope.crmEmployeeIds.length ? '团队暂无已绑定的 CRM 员工 ID' : summary?.warning ?? summary?.funnelWarning;
      return {
        id:team.id,teamId:team.id,name:team.name,memberCount:members.length,syncStatus:summary?.syncStatus ?? 'STALE',warning,
        ...(unboundOperators && !warning ? {coverageNote:`${unboundOperators} 名组员待绑定 CRM`} : {}),
        ...comparisonMetrics(summary,messages.get(team.id) ?? 0),
      };
    });
    return {section,groupBy:'team',startDate,endDate,teams:this.comparisonTeamDirectory(teams),rows,updatedAt:new Date().toISOString()};
  }

  private comparisonTeamDirectory(teams:StoredTeam[]) {
    return teams.map(team => ({
      id:team.id,name:team.name,brand:team.brand,departmentId:team.departmentId ?? null,
      departmentName:store.departments?.find(department => department.id === team.departmentId)?.name ?? '未分配部门',
    }));
  }

  @Get('metrics/member-comparison') async memberComparison(@Headers('x-demo-user') id:string|undefined,@Query('brand') brand='ALL',@Query('startDate') startDate=shiftDate(shanghaiDate(),-6),@Query('endDate') endDate=shanghaiDate(),@Query('section') section='performance',@Query('memberIds') requestedIds='',@Query('groupBy') groupBy='member',@Query('teamIds') requestedTeamIds='') {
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
    const teams=visible.filter(team=>brand==='ALL'||(team.brand??'ZHENYAN')===brand),teamIds=new Set(teams.map(team=>team.id));
    if (groupBy === 'team') return this.compareTeamRows(teams,startDate,endDate,section,requestedTeamIds);
    const members=store.members.filter(member=>member.role!=='SUPER_ADMIN'&&teamIds.has(member.teamId??'')&&memberInPeriod(member,startDate,endDate)&&(actor.role!=='OPERATOR'||department||member.id===actor.id));
    if (section !== 'performance') {
      if (typeof requestedIds !== 'string') return {error:'INVALID_SCOPE'};
      const ids = new Set(requestedIds.split(',').filter(Boolean));
      if (!ids.size || ids.size > 10) return {error:'INVALID_SCOPE'};
      const selected = members.filter(member => ids.has(member.id));
      if (ids.size !== selected.length) return {error:'OUTSIDE_SCOPE'};
      if (section === 'history') {
        const cutoff = shiftDate(`${endDate.slice(0,7)}-01`,-1);
        const values = await withCrmPriority('reference', () => this.liveHistoricalMemberValues(selected,cutoff));
        return {section,endDate:cutoff,values};
      }
      const targets = selected.map(member => ({
        memberId:member.id,
        scope:{
          startDate,endDate,brand:brandForMember(store.teams,member),
          crmEmployeeIds:member.crmEmployeeId ? [member.crmEmployeeId] : [],bindingRequired:true,
        },
      }));
      if (section === 'deal-breakdown') {
        const rows = await this.comparisonDealBreakdown(targets);
        const values = rows.map(({memberId,sameMonthFiledGmv,otherMonthFiledGmv}) =>
          ({memberId,sameMonthFiledGmv,otherMonthFiledGmv}));
        return {section,values};
      }
      if (section === 'cities') {
        const rows=await this.comparisonCityCoverage(targets);
        const values=rows.map(({memberId,cityReport,status})=>({memberId,cityReport,status}));
        return {section,values};
      }
      const rows=await this.comparisonProjectRankings(targets);
      const values=rows.map(({memberId,projects,status})=>({memberId,projects,status}));
      return {section,values};
    }
    const bound=members.filter(member=>member.crmEmployeeId);
    // One scope batch, allowing the gateway's native employee grouping. Never
    // call the full weekly report for each row or sum member DISTINCT totals.
    const facts=await this.crm.facts('comparison',bound.map(member=>({startDate,endDate,brand:brandForMember(store.teams,member),crmEmployeeIds:[member.crmEmployeeId!],bindingRequired:true})));
    const byId=new Map(bound.map((member,index)=>[member.id,facts[index]]));
    const messages=new Map<string,number>();
    for(const report of store.dailyReports)if(report.date>=startDate&&report.date<=endDate)messages.set(report.userId,(messages.get(report.userId)??0)+report.privateMessages);
    return {section,startDate,endDate,teams:this.comparisonTeamDirectory(teams),rows:members.map(member=>{
      const summary=byId.get(member.id),team=teams.find(team=>team.id===member.teamId);
      return {id:member.id,name:member.name,username:member.username,role:member.role,teamId:team!.id,joinedAt:beijingMemberDate(member.joinedAt),syncStatus:summary?.syncStatus??'STALE',warning:!member.crmEmployeeId?'待绑定 CRM 员工 ID':summary?.warning??summary?.funnelWarning,...comparisonMetrics(summary,messages.get(member.id)??0)};
    }),updatedAt:new Date().toISOString()};
  }
  @Get('metrics/weekly-report') async weeklyReport(@Headers('x-demo-user') id:string|undefined,@Query('brand') requestedBrand='ALL',@Query('startDate') startDate=shiftDate(shanghaiDate(),-6),@Query('endDate') endDate=shanghaiDate(),@Query('teamId') requestedTeamId?:string,@Query('section') section='all',@Query('userId') requestedUserId?:string,@Query('includeSummary') includeSummary?:string) {
    const actor=currentUser(id);
    const validDate=(value:string)=>/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
    if(!validDate(startDate)||!validDate(endDate)||startDate>endDate||endDate>shanghaiDate())return {error:'INVALID_DATE_RANGE'};
    if(section!=='all'&&section!=='week'&&section!=='month')return {error:'INVALID_SECTION'};
    const requested=['ALL','ZHENYAN','YEMEI'].includes(requestedBrand)?requestedBrand as 'ALL'|'ZHENYAN'|'YEMEI':'ALL';
    const {department,teamId,teams,fixedBrand,personal}=reportTeamScope(actor,requestedTeamId);
    if(department&&requested!=='ALL'&&requested!==department.brand)return {error:'OUTSIDE_SCOPE'};
    const brand=fixedBrand??requested;
    const scopedTeams=teams.filter((team)=>(!teamId||team.id===teamId)&&(brand==='ALL'||(team.brand??'ZHENYAN')===brand));if(teamId&&!scopedTeams.length)return {error:'OUTSIDE_SCOPE'};
    const teamIds=new Set(scopedTeams.map((team)=>team.id));const userId=personal?actor.id:requestedUserId;const allowedMembers=store.members.filter((member)=>member.role!=='SUPER_ADMIN'&&teamIds.has(member.teamId??'')&&memberInPeriod(member,startDate,endDate));if(userId&&!allowedMembers.some(member=>member.id===userId))return {error:'OUTSIDE_SCOPE'};
    const periodMembers=userId?allowedMembers.filter(member=>member.id===userId):allowedMembers;const operators=userId?periodMembers:periodMembers.filter((member)=>member.role==='OPERATOR');const crmEmployeeIds=[...new Set(periodMembers.map((member)=>member.crmEmployeeId).filter((value):value is string=>!!value))];
    const month=endDate.slice(0,7),monthStart=`${month}-01`,monthEnd=[endDate,shiftDate(shiftMonth(month,1)+'-01',-1)].sort()[0];const scope={brand,...weeklyCrmScope(department?true:teamId||userId,crmEmployeeIds)};const unboundOperatorCount=operators.filter(hasMissingDispatchBinding).length,projectReadSkipped=scope.bindingRequired&&crmEmployeeIds.length===0;
    // The weekly summary must not wait for expensive project attribution. The
    // latter is loaded independently by /metrics/weekly-report/projects.
    const {week,monthData}=await readWeeklySections(this.crm,{startDate,endDate,...scope},{startDate:monthStart,endDate:monthEnd,...scope},section);
    const resolveGoals = (goalMonth: string, memberIds: Set<string>) => {
      const target = (metric: string) => {
        const forMetric = store.goals.filter(goal=>goal.month===goalMonth&&goal.metricCode===metric);
        const individual = () => forMetric.reduce((sum,goal)=>goal.scope==='USER'&&memberIds.has(goal.userId??'')?sum+goal.target:sum,0);
        if(userId)return individual();
        const teamTarget=forMetric.reduce((sum,goal)=>goal.scope==='TEAM'&&teamIds.has(goal.teamId??'')?sum+goal.target:sum,0);
        if(actor.departmentAccess)return teamTarget;
        const brandTarget=brand==='ALL'||teamId?0:store.brandGoals.find(goal=>goal.month===goalMonth&&goal.brand===brand&&goal.metricCode===metric)?.target??0;
        return brandTarget||teamTarget||individual();
      };
      return {gmv:target('gmv'),firstDispatchCustomers:target('first_dispatch_customers')};
    };
    const memberIds = new Set(operators.map(member=>member.id));
    const goals = resolveGoals(month, memberIds);
    const monthFacts=monthData??(includeSummary==='true'&&section==='week'&&startDate===monthStart&&endDate===monthEnd?week:undefined);
    const monthly=monthFacts?{gmv:reliableSummaryValue(monthFacts,'gmv'),firstDispatchCustomers:reliableSummaryValue(monthFacts,'first_dispatch_customers'),syncStatus:monthFacts.syncStatus,warning:monthFacts.warning,syncedAt:monthFacts.syncedAt}:undefined;
    if(section==='month')return {brand,startDate,endDate,month,teamId:teamId??null,goals,monthData:monthly};
    if(!week)return {error:'WEEKLY_SUMMARY_UNAVAILABLE'};
    const periodGoals = prorateReportGoals(startDate,endDate,(goalMonth,start,end)=>
      startDate.slice(0,7)===month
        ? goals
        : resolveGoals(goalMonth,new Set(operators.filter(member=>memberInPeriod(member,start,end)).map(member=>member.id))),
    );
    const weekly=(metric:string)=>Number(week.values[metric]??0);
    const reports=store.dailyReports.filter((report)=>report.date>=startDate&&report.date<=endDate&&operators.some((member)=>member.id===report.userId));const privateMessages=reports.reduce((sum,report)=>sum+report.privateMessages,0),contentCount=reports.reduce((sum,report)=>sum+(report.accountDetails??[]).reduce((subtotal,account)=>subtotal+Number(account.contentCount??0),0),0),memberCount=operators.length,joined=operators.filter((member)=>{const date=beijingMemberDate(member.joinedAt);return !!date&&date>=startDate&&date<=endDate;}).length,left=operators.filter((member)=>{const date=beijingMemberDate(member.leftAt);return !!date&&date>=startDate&&date<=endDate;}).length;
    const totalCustomers=weekly('total_customers'),validLeads=weekly('valid_leads'),dispatchCustomers=weekly('dispatch_customers'),dealCustomers=weekly('deal_customers'),gmv=weekly('gmv');
    const projectSyncStatus=projectReadSkipped?'STALE':week.source==='CRM_MOCK'?'MOCK':unboundOperatorCount?'PARTIAL':'PENDING';
    const projectWarning=projectReadSkipped?'本组成员尚未绑定 CRM 员工 ID，无法确认本期实际派单项目。':unboundOperatorCount?`${unboundOperatorCount} 名组员尚未绑定 CRM 员工 ID，项目占比仅覆盖已绑定成员的实际派单。`:undefined;
    const coreOutcomes=week.metricSource==='OPEN_PLATFORM_QUERY'&&week.syncStatus==='SUCCESS'&&!week.warning?{dispatchDealRate:weeklyRate(weekly('dispatch_deal_customers'),dispatchCustomers),averageOrderValue:consistentAverageOrderValue(gmv,weekly('deal_orders'))}:undefined;
    return {brand,startDate,endDate,month,teamId:teamId??null,syncStatus:week.syncStatus,syncedAt:week.syncedAt,cacheValidUntil:week.cacheValidUntil,cacheTtlSeconds:week.cacheTtlSeconds,warning:week.warning,funnelWarning:week.funnelWarning,projectSyncStatus,projectWarning,goals,periodGoals,coreOutcomes,monthData:monthly,...(includeSummary==='true'?{summary:week}:{}),week:{memberCount,joined,left,netGrowth:joined-left,privateMessages,contentCount,workloadPerMember:memberCount?Math.round((privateMessages+contentCount)/memberCount*100)/100:0,totalCustomers,validLeads,validRate:weeklyRate(validLeads,totalCustomers),customersPerMember:memberCount?Math.round(totalCustomers/memberCount*100)/100:0,validPerMember:memberCount?Math.round(validLeads/memberCount*100)/100:0,dispatchCustomers,dispatchPerMember:memberCount?Math.round(dispatchCustomers/memberCount*100)/100:0,firstDispatchCustomers:week.values.first_dispatch_customers??null,dispatchRate:week.values.dispatch_rate??null,wechatPassRate:week.values.wechat_pass_rate??null,arrivalCustomers:week.values.arrival_customers??null,arrivalRate:week.values.arrival_customers!=null&&dispatchCustomers>0?weeklyRate(week.values.arrival_customers,dispatchCustomers):null,arrivalDealRate:week.values.arrival_customers!=null&&week.values.arrival_customers>0?weeklyRate(dealCustomers,week.values.arrival_customers):null,gmv:reliableSummaryValue(week,'gmv'),dealCustomers,dealOrders:null,dispatchDealRate:null,averageOrderValue:null,projects:[]}};
  }
  @Get('metrics/weekly-report/cycle') async weeklyReportCycle(@Headers('x-demo-user') id:string|undefined,@Query('brand') requestedBrand='ALL',@Query('startDate') startDate=shiftDate(shanghaiDate(),-6),@Query('endDate') endDate=shanghaiDate(),@Query('teamId') requestedTeamId?:string,@Query('userId') requestedUserId?:string) {
    const selection=this.weeklyOutcomeScope(id,requestedBrand,startDate,endDate,requestedTeamId,requestedUserId);
    if('error' in selection)return selection;
    if(selection.hasUnbound)return {syncStatus:'UNBOUND',days:null,samples:null};
    const [cycle]=await withCrmPriority('reference',()=>this.crm.dispatchCycleSummaries([selection.scope]));
    return cycle?{syncStatus:'SUCCESS',...cycle}:{syncStatus:'UNAVAILABLE',days:null,samples:null};
  }
  @Get('metrics/weekly-report/deal-breakdown') async weeklyReportDealBreakdown(@Headers('x-demo-user') id:string|undefined,@Query('brand') requestedBrand='ALL',@Query('startDate') startDate=shiftDate(shanghaiDate(),-6),@Query('endDate') endDate=shanghaiDate(),@Query('teamId') requestedTeamId?:string,@Query('userId') requestedUserId?:string) {
    const selection=this.weeklyOutcomeScope(id,requestedBrand,startDate,endDate,requestedTeamId,requestedUserId);
    if('error' in selection)return selection;
    if(selection.hasUnbound)return {syncStatus:'UNBOUND',sameMonthFiledGmv:null};
    const [amount]=await withCrmPriority('reference',()=>this.crm.dealFilingBreakdowns([selection.scope]));
    const sameMonthFiledGmv=amount?.sameMonthFiledGmv??null;
    return {syncStatus:sameMonthFiledGmv===null?'UNAVAILABLE':'SUCCESS',sameMonthFiledGmv};
  }
  private qualityDistribution(result?:MetricSummary,unbound=false) {
    const firstDispatchCustomers=result?.values[customerQualityTotal];
    const stars=customerQualityStars.map(field=>result?.values[field]);
    if(result?.syncStatus!=='SUCCESS'||result.warning||typeof firstDispatchCustomers!=='number'
      ||!Number.isSafeInteger(firstDispatchCustomers)||firstDispatchCustomers<0
      ||!stars.every((value):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0)
      ||stars.reduce((sum,value)=>sum+value,0)>firstDispatchCustomers) {
      return {syncStatus:unbound?'UNBOUND' as const:'UNAVAILABLE' as const,firstDispatchCustomers:null,stars:null};
    }
    return {syncStatus:'SUCCESS' as const,firstDispatchCustomers,stars};
  }

  @Get('metrics/customer-quality') async customerQuality(@Headers('x-demo-user') id:string|undefined,
    @Query('brand') brand='ALL',@Query('startDate') startDate=shiftDate(shanghaiDate(),-6),
    @Query('endDate') endDate=shanghaiDate(),@Query('teamId') requestedTeamId?:string,@Query('userId') requestedUserId?:string,
    @Query('section') section='summary',@Query('page') requestedPage='1',@Query('refresh') refresh='false',
    @Query('groupBy') groupBy='',@Query('sortStar') sortStar='',
    @Query('sortBy') sortBy='count',@Query('sortDirection') sortDirection='desc',@Query('full') full='false') {
    if(!['ALL','ZHENYAN','YEMEI'].includes(brand))return {error:'INVALID_BRAND'};
    if(!['summary','breakdown'].includes(section))return {error:'INVALID_SECTION'};
    if(!['true','false'].includes(full))return {error:'INVALID_SCOPE'};
    const selection=this.weeklyOutcomeScope(id,brand,startDate,endDate,requestedTeamId,requestedUserId);
    if('error' in selection)return selection;
    const actor=currentUser(id);
    const {teamId,teams,fixedBrand,personal}=reportTeamScope(actor,requestedTeamId);
    if((requestedTeamId&&requestedTeamId!==teamId)||(fixedBrand&&brand!=='ALL'&&brand!==fixedBrand))
      return {error:'OUTSIDE_SCOPE'};
    const drillDown=personal||requestedUserId?null:teamId?'member':'team';
    const scopedTeams=teams.filter(team=>(!teamId||team.id===teamId)
      &&(selection.scope.brand==='ALL'||(team.brand??'ZHENYAN')===selection.scope.brand));
    const byName=(a:{id:string;name:string},b:{id:string;name:string})=>a.name.localeCompare(b.name,'zh-CN')||a.id.localeCompare(b.id);
    const read=(scopes:GatewayScope[])=>withCrmPriority('reference',()=>this.crm.dispatchQuality(scopes,refresh==='true'));

    if(section==='summary'){
      const [result]=selection.hasUnbound?[]:await read([selection.scope]);
      const comparisonTeams=drillDown?scopedTeams.map(({id,name,brand})=>({id,name,brand:brand??'ZHENYAN'})).sort(byName):undefined;
      return {drillDown,...this.qualityDistribution(result,selection.hasUnbound),...(comparisonTeams?{comparisonTeams}:{})};
    }
    if(!['','team','member'].includes(groupBy)||!['','1','2','3','4'].includes(sortStar)
      ||!['count','share'].includes(sortBy)||!['asc','desc'].includes(sortDirection))return {error:'INVALID_SCOPE'};
    if(!drillDown||(groupBy==='team'&&drillDown!=='team'))return {error:'OUTSIDE_SCOPE'};
    const kind=groupBy==='member'?'member':drillDown;
    const page=Number(requestedPage),pageSize=10;
    if(!Number.isSafeInteger(page)||page<1||page>10000)return {error:'INVALID_SCOPE'};
    const membersByTeam=new Map(scopedTeams.map(team=>[team.id,[] as typeof store.members]));
    for(const member of store.members){
      if(member.teamId&&member.role!=='SUPER_ADMIN'&&memberInPeriod(member,startDate,endDate))
        membersByTeam.get(member.teamId)?.push(member);
    }
    const candidates=scopedTeams.flatMap(team=>{
      const members=membersByTeam.get(team.id)??[],brand=team.brand??'ZHENYAN';
      return kind==='team'?[{id:team.id,name:team.name,brand,members}]
        :members.map(member=>({id:member.id,name:member.name,teamName:team.name,brand,members:[member]}));
    });
    const offset=(page-1)*pageSize;
    const selected=full==='true'?candidates.sort(byName):sortStar?candidates:candidates.sort(byName).slice(offset,offset+pageSize);
    const targets=selected.map(({members,brand:targetBrand,...row})=>{
      const crmEmployeeIds=[...new Set(members.flatMap(member=>member.crmEmployeeId?[member.crmEmployeeId]:[]))];
      return {row,unbound:!crmEmployeeIds.length||members.some(member=>!member.crmEmployeeId),
        scope:{startDate,endDate,brand:targetBrand,crmEmployeeIds,bindingRequired:true} satisfies GatewayScope};
    });
    const reportable=targets.filter(target=>!target.unbound);
    const loaded=reportable.length?await read(reportable.map(target=>target.scope)):[];
    const results=new Map(reportable.map((target,index)=>[target.row.id,loaded[index]]));
    const rows=targets.map(({row,unbound})=>({...row,...this.qualityDistribution(results.get(row.id),unbound)}));
    if(sortStar){
      const index=Number(sortStar)-1,direction=sortDirection==='asc'?1:-1;
      const sortValue=(row:typeof rows[number])=>{
        if(!row.stars)return null;
        if(sortBy==='count')return row.stars[index];
        return row.firstDispatchCustomers?row.stars[index]/row.firstDispatchCustomers:null;
      };
      rows.sort((a,b)=>{
        const left=sortValue(a),right=sortValue(b);
        if(left===null||right===null)return Number(left===null)-Number(right===null)||byName(a,b);
        return direction*(left-right)||byName(a,b);
      });
    }
    return {section,kind,page,pageSize,total:candidates.length,rows:full!=='true'&&sortStar?rows.slice(offset,offset+pageSize):rows,
      syncStatus:rows.some(row=>row.syncStatus==='UNAVAILABLE')?'PARTIAL':'SUCCESS'};
  }
  private weeklyOutcomeScope(id:string|undefined,requestedBrand:string,startDate:string,endDate:string,requestedTeamId?:string,requestedUserId?:string):{scope:GatewayScope;hasUnbound:boolean}|{error:string} {
    if(!validComparisonPeriod(startDate,endDate,shanghaiDate()))return {error:'INVALID_DATE_RANGE'};
    const actor=currentUser(id);
    const requested=requestedBrand==='ZHENYAN'||requestedBrand==='YEMEI'?requestedBrand:'ALL';
    const {department,teamId,teams,fixedBrand,personal}=reportTeamScope(actor,requestedTeamId);
    if(department&&requested!=='ALL'&&requested!==department.brand)return {error:'OUTSIDE_SCOPE'};
    if(!department&&!teamId&&(actor.role==='MANAGER'||actor.role==='OPERATOR'))return {error:'OUTSIDE_SCOPE'};
    const brand=fixedBrand??requested,userId=personal?actor.id:requestedUserId;
    const scopedTeams=teams.filter(team=>(!teamId||team.id===teamId)&&(brand==='ALL'||(team.brand??'ZHENYAN')===brand));
    if(teamId&&!scopedTeams.length)return {error:'OUTSIDE_SCOPE'};
    const teamIds=new Set(scopedTeams.map(team=>team.id));
    const bindingRequired=!!(department||teamId||userId);
    const members=bindingRequired?store.members.filter(member=>member.role!=='SUPER_ADMIN'&&teamIds.has(member.teamId??'')
      &&memberInPeriod(member,startDate,endDate)&&(!userId||member.id===userId)):[];
    if(userId&&!members.length)return {error:'OUTSIDE_SCOPE'};
    const crmEmployeeIds=[...new Set(members.flatMap(member=>member.crmEmployeeId?[member.crmEmployeeId]:[]))];
    return {scope:{startDate,endDate,brand,crmEmployeeIds,bindingRequired},
      hasUnbound:bindingRequired&&(!crmEmployeeIds.length||members.some(member=>!member.crmEmployeeId))};
  }
  @Get('metrics/weekly-report/projects') async weeklyReportProjects(@Headers('x-demo-user') id:string|undefined,@Query('brand') requestedBrand='ALL',@Query('startDate') startDate=shiftDate(shanghaiDate(),-6),@Query('endDate') endDate=shanghaiDate(),@Query('teamId') requestedTeamId?:string,@Query('includeOutcomes') includeOutcomes='true') {
    const actor=currentUser(id);if(!/^\d{4}-\d{2}-\d{2}$/.test(startDate)||!/^\d{4}-\d{2}-\d{2}$/.test(endDate)||startDate>endDate||endDate>shanghaiDate())return {error:'INVALID_DATE_RANGE'};
    const requested=['ALL','ZHENYAN','YEMEI'].includes(requestedBrand)?requestedBrand as 'ALL'|'ZHENYAN'|'YEMEI':'ALL';
    const {department,teamId,teams,fixedBrand,personal}=reportTeamScope(actor,requestedTeamId);
    if(department&&requested!=='ALL'&&requested!==department.brand)return {error:'OUTSIDE_SCOPE'};
    const brand=fixedBrand??requested;
    const scopedTeams=teams.filter((team)=>(!teamId||team.id===teamId)&&(brand==='ALL'||(team.brand??'ZHENYAN')===brand));if(teamId&&!scopedTeams.length)return {error:'OUTSIDE_SCOPE'};
    const teamIds=new Set(scopedTeams.map((team)=>team.id));const periodMembers=store.members.filter((member)=>member.role!=='SUPER_ADMIN'&&teamIds.has(member.teamId??'')&&memberInPeriod(member,startDate,endDate)&&(!personal||member.id===actor.id));const operators=periodMembers.filter((member)=>member.role==='OPERATOR');const crmEmployeeIds=[...new Set(periodMembers.map((member)=>member.crmEmployeeId).filter((value):value is string=>!!value))];const scope={brand,...weeklyCrmScope(department?true:teamId,crmEmployeeIds)};const unboundOperatorCount=operators.filter(hasMissingDispatchBinding).length;
    const base={brand,startDate,endDate,teamId:teamId??null};
    if(scope.bindingRequired&&!crmEmployeeIds.length)return {...base,projectSyncStatus:'STALE' as const,projectWarning:'本组成员尚未绑定 CRM 员工 ID，无法确认本期实际派单项目。',projects:[],dealOrders:null,dispatchDealRate:null,averageOrderValue:null};
    if((process.env.CRM_GATEWAY_MODE??'mock')!=='gateway')return {...base,projectSyncStatus:'MOCK' as const,projectWarning:'当前为模拟数据，未读取真实 CRM 派单项目。',projects:[],dealOrders:null,dispatchDealRate:null,averageOrderValue:null};
    if(!process.env.CRM_GATEWAY_URL||!process.env.CRM_GATEWAY_TOKEN)return {...base,projectSyncStatus:'STALE' as const,projectWarning:'CRM 数据网关尚未配置，暂不能确认派单项目。',projects:[],dealOrders:null,dispatchDealRate:null,averageOrderValue:null};
    try{
      if(includeOutcomes!=='true'){
        const distribution=await this.crm.dispatchDistribution({startDate,endDate,...scope});
        const mask=(rows:ReturnType<typeof groupWeeklyDispatchProjects>):any[]=>rows.map(row=>({...row,dealCustomers:null,dealOrders:null,gmv:null,cycleDays:null,cycleSamples:null,...(row.children?{children:mask(row.children)}:{})}));
        return {...base,projectSyncStatus:unboundOperatorCount?'PARTIAL':'SUCCESS',projectWarning:unboundOperatorCount?`${unboundOperatorCount} 名组员尚未绑定 CRM 员工 ID，项目占比仅覆盖已绑定成员。`:undefined,projects:mask(groupWeeklyDispatchProjects(distribution.dispatch_projects)),outcomesPending:true,dealOrders:null,dispatchDealRate:null,averageOrderValue:null};
      }
      const projects=await this.crm.dispatchProjects({startDate,endDate,...scope});
      const projectWarning=projects.warning??(unboundOperatorCount?`${unboundOperatorCount} 名组员尚未绑定 CRM 员工 ID，项目占比仅覆盖已绑定成员的实际派单。`:undefined);
      const projectSyncStatus=projects.warning?'STALE':unboundOperatorCount?'PARTIAL':'SUCCESS';
      const dispatchDealCustomers=projects.dispatch_projects.reduce((sum,project)=>sum+Number(project.deal_customers??0),0);
      return {...base,projectSyncStatus,projectWarning,projects:groupWeeklyDispatchProjects(projects.dispatch_projects),dealOrders:projects.deal_orders,dispatchDealRate:weeklyRate(dispatchDealCustomers,Number(projects.dispatch_projects.reduce((sum,project)=>sum+Number(project.dispatch_customers??0),0))),averageOrderValue:consistentAverageOrderValue(projects.gmv,projects.deal_orders)};
    }catch{
      return {...base,projectSyncStatus:'STALE' as const,projectWarning:'CRM 派单项目接口请求失败或超时；周报汇总不受影响，请稍后重试。',projects:[],dealOrders:null,dispatchDealRate:null,averageOrderValue:null};
    }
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
    await store.save();await this.audit(id,'BRAND_GOAL_BATCH_SAVE','BRAND_GOAL',undefined,{month,brand,count:results.length});return {saved:results.length,goals:results};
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
    if(persist)await this.syncJoinedAt(store.members.filter((member)=>member.active&&scopedTeams.some((team)=>team.id===member.teamId)));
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
    const user=currentUser(id);const personalIds=user.crmEmployeeId?[user.crmEmployeeId]:[];const teamMembers=isGlobalAdmin(user)?store.members.filter((member)=>member.active&&member.role!=='SUPER_ADMIN'):isBrandScopedAdmin(user)?store.members.filter((member)=>member.active&&member.role!=='SUPER_ADMIN'&&canAccessMemberScope(user,member)):store.members.filter((member)=>member.active&&member.teamId===user.teamId&&member.role!=='SUPER_ADMIN');const teamIds=[...new Set(teamMembers.map((member)=>member.crmEmployeeId).filter((value):value is string=>!!value))];
    const brand=isGlobalAdmin(user)?'ALL':isBrandScopedAdmin(user)?(user.role==='ZHENYAN_ADMIN'?'ZHENYAN':'YEMEI'):brandForMember(store.teams,user);const [personal,teamSummary]=await readSummaryPlan(this.crm,[{scope:{date,brand,crmEmployeeIds:personalIds,bindingRequired:true},seed:1},{scope:{date,brand,crmEmployeeIds:teamIds,bindingRequired:!isGlobalAdmin(user)},seed:isGlobalAdmin(user)?8:4}]);const divisor=Math.max(1,teamIds.length);const benchmark={memberCount:teamIds.length,values:Object.fromEntries(Object.entries(teamSummary.values).map(([key,value])=>[key,Math.round(Number(value??0)/divisor*100)/100]))};return {date,personal,team:user.role==='OPERATOR'?undefined:teamSummary,benchmark};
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
  @Get('metrics/manager-dashboard/records') async managerDashboardRecords(@Headers('x-demo-user') id?:string,@Query('date') requestedDate?:string,@Query('teamId') requestedTeamId?:string){
    const actor=currentUser(id);if(actor.role==='OPERATOR')return {error:'FORBIDDEN'};
    const date=requestedDate??shiftDate(shanghaiDate(),-1);try{salesPeriod(date,date,shanghaiDate());}catch{return {error:'INVALID_DATE'};}
    const teamId=actor.role==='MANAGER'?actor.teamId:requestedTeamId;if(!teamId)return {error:'INVALID_TEAM'};if(!canAccessTeamScope(actor,teamId))return {error:'OUTSIDE_SCOPE'};
    const members=store.members.filter(member=>member.teamId===teamId&&member.role==='OPERATOR'&&memberInPeriod(member,date,date));
    const [accounts,vacations]=await Promise.all([store.operatingAccounts(members.map(member=>member.id)),store.memberVacations({teamId,startDate:date,endDate:date})]);
    return managerRecords(date,teamId,members,accounts,store.dailyReports,vacations);
  }
  @Get('metrics/manager-dashboard/benchmark') async managerDashboardBenchmark(@Headers('x-demo-user') id?:string,@Query('date') requestedDate?:string,@Query('teamId') requestedTeamId?:string){
    const actor=currentUser(id);if(actor.role==='OPERATOR')return {error:'FORBIDDEN'};
    const date=requestedDate??shiftDate(shanghaiDate(),-1);try{salesPeriod(date,date,shanghaiDate());}catch{return {error:'INVALID_DATE'};}
    const teamId=actor.role==='MANAGER'?actor.teamId:requestedTeamId;if(!teamId)return {error:'INVALID_TEAM'};if(!canAccessTeamScope(actor,teamId))return {error:'OUTSIDE_SCOPE'};
    const brand=brandForTeam(store.teams,teamId),teamIds=new Set(store.teams.filter(team=>(team.brand??'ZHENYAN')===brand).map(team=>team.id));
    const members=store.members.filter(member=>member.role==='OPERATOR'&&!!member.teamId&&teamIds.has(member.teamId)&&memberInPeriod(member,date,date));
    return withCrmPriority('reference',async()=>{
      const [summary,accounts]=await Promise.all([this.crm.customerSummaries([{date,brand,crmEmployeeIds:[...new Set(members.flatMap(member=>member.crmEmployeeId?[member.crmEmployeeId]:[]))],bindingRequired:true}]).then(rows=>rows[0]),store.operatingAccounts(members.map(member=>member.id))]);
      const warning=summary.warning??(members.some(member=>!member.crmEmployeeId)?'部分成员待绑定，整体参考客资与转化率暂不展示。':undefined);
      return {date,teamId,benchmark:personalBenchmark(members,store.dailyReports,accounts,date,{...summary,warning}),syncStatus:warning?'STALE':summary.syncStatus,warning};
    });
  }
  @Get('metrics/manager-dashboard') async managerDashboard(@Headers('x-demo-user') id?:string,@Query('date') requestedDate?:string,@Query('teamId') requestedTeamId?:string) {
    return this.calculateManagerDashboard(id,requestedDate,requestedTeamId,false);
  }
  @Post('metrics/manager-dashboard/refresh') async refreshManagerDashboard(@Headers('x-demo-user') id?:string,@Query('date') requestedDate?:string,@Query('teamId') requestedTeamId?:string){
    return this.calculateManagerDashboard(id,requestedDate,requestedTeamId,true);
  }
  private async calculateManagerDashboard(id:string|undefined,requestedDate:string|undefined,requestedTeamId:string|undefined,persist:boolean) {
    const actor=currentUser(id);if(actor.role==='OPERATOR')return {error:'FORBIDDEN'};
    const date=/^\d{4}-\d{2}-\d{2}$/.test(requestedDate??'')?String(requestedDate):shiftDate(shanghaiDate(),-1);
    if(!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date||date>shanghaiDate())return {error:'INVALID_DATE'};
    const teamId=actor.role==='MANAGER'?actor.teamId:requestedTeamId;if(!teamId)return {date,teamId:null,teamAverageConversion:0,rows:[]};
    if(!canAccessTeamScope(actor,teamId))return {error:'OUTSIDE_SCOPE'};
    const members=store.members.filter((member)=>member.teamId===teamId&&member.role==='OPERATOR'&&memberInPeriod(member,date,date));const team=store.teams.find(item=>item.id===teamId),brand=brandForTeam(store.teams,teamId);const brandTeamIds=store.teams.filter(item=>(item.brand??'ZHENYAN')===brand).map(item=>item.id);const brandMembers=store.members.filter(member=>member.role==='OPERATOR'&&!!member.teamId&&brandTeamIds.includes(member.teamId)&&memberInPeriod(member,date,date));const brandIds=[...new Set(brandMembers.flatMap(member=>member.crmEmployeeId?[member.crmEmployeeId]:[]))];
    const storedRules=await store.managementAlertRules(),rules=resolvedManagerRules(storedRules,teamId,team?.brand??'ZHENYAN');
    const cacheMs=snapshotCacheMs(date);const [accounts,brandSummary,vacations,queried]=await Promise.all([store.operatingAccounts(brandMembers.map(member=>member.id)),needsBrandCrm(rules)?this.crm.customerSummaries([{date,brand,crmEmployeeIds:brandIds,bindingRequired:true}]).then(rows=>rows[0]):Promise.resolve(undefined),store.memberVacations({teamId,startDate:date,endDate:date}),this.crm.facts('management',members.map(member=>({date,brand,crmEmployeeIds:member.crmEmployeeId?[member.crmEmployeeId]:[],bindingRequired:true})),1)]);const vacationByMember=new Map(vacations.map(item=>[item.memberId,item]));
    const rows=members.map((member,index)=>{
      const report=store.dailyReports.find((item)=>item.date===date&&item.userId===member.id);
      const summary=queried[index];
      const accountCount=accounts.filter((account)=>account.userId===member.id&&account.status==='NORMAL'&&['抖音','小红书'].includes(account.platform)).length;
      const crmBound=!!member.crmEmployeeId,crmReadable=crmBound&&summary.syncStatus==='SUCCESS'&&!summary.warning;
      const firstDispatchCustomers=crmReadable
        && Number.isSafeInteger(summary.values.first_dispatch_customers)
        && summary.values.first_dispatch_customers>=0
        ? summary.values.first_dispatch_customers : null;
      const privateMessages=report?.privateMessages??0,totalCustomers=Number(summary.values.total_customers??0),validLeads=Number(summary.values.valid_leads??0),dispatchCustomers=Number(summary.values.dispatch_customers??0);
      const conversionRate=privateMessages?Math.round(totalCustomers/privateMessages*10_000)/100:0;
      const newcomer=newcomerStatus(member.joinedAt,date),daysInRole=newcomer.dayNumber,stage=tenureStage(daysInRole),goal=dailyDispatchGoal(store.dailyGoals,member.id,date),dailyLeadTarget=Math.max(onboardingDispatchTarget(member.joinedAt,date).target,Number(goal?.target??0));
      const vacation=vacationByMember.get(member.id);return {memberId:member.id,name:member.name,accountCount,privateMessages,totalCustomers,validLeads,dispatchCustomers,firstDispatchCustomers,dailyLeadTarget,conversionRate,daysInRole,newcomer,tenureStage:stage,reportUpdatedAt:report?.updatedAt??null,reportStatus:report?.status??null,syncStatus:summary.syncStatus,crmBound,crmReadable,crmWarning:summary.warning??(crmBound?null:'待绑定 CRM 员工 ID'),onLeave:!!vacation,vacationNote:vacation?.note??null};
    });
    const tenureBenchmarks=Object.fromEntries(['1—7天','8—30天','31—90天','90天以上'].map(stage=>{const cohort=rows.filter(row=>row.tenureStage===stage),count=Math.max(1,cohort.length),messages=cohort.reduce((sum,row)=>sum+row.privateMessages,0),customers=cohort.reduce((sum,row)=>sum+row.totalCustomers,0);return [stage,{memberCount:cohort.length,accountAverage:Math.round(cohort.reduce((sum,row)=>sum+row.accountCount,0)/count*100)/100,privateMessageAverage:Math.round(messages/count*100)/100,customerAverage:Math.round(customers/count*100)/100,conversionRate:messages?Math.round(customers/messages*10_000)/100:0}];}));
    const totalMessages=rows.reduce((sum,row)=>sum+row.privateMessages,0);const conversion=teamConversion(rows),teamAverageConversion=conversion.rate;
    const brandWarning=brandSummary?.warning??(brandMembers.some(member=>!member.crmEmployeeId)?'部分成员待绑定，整体参考待确认。':undefined);
    const brandBenchmarks={brand:team?.brand??'ZHENYAN',...personalBenchmark(brandMembers,store.dailyReports,accounts,date,brandSummary?{...brandSummary,warning:brandWarning}:{syncStatus:'STALE',source:'CRM_GATEWAY',month:date,syncedAt:new Date().toISOString(),values:{}})};
    const accountAverage=rows.length?Math.round(rows.reduce((sum,row)=>sum+row.accountCount,0)/rows.length*100)/100:0,privateMessageAverage=rows.length?Math.round(totalMessages/rows.length*100)/100:0;
    const [followUps,existingAlertStates]=await Promise.all([store.managementFollowUps({teamId}),store.managementAlertStates(teamId)]);const now=Date.now();
    const currentValue=(followUp:any,row:any)=>followUp.dimension==='ACCOUNT_COUNT'?row.accountCount:followUp.dimension==='PRIVATE_MESSAGES'?row.privateMessages:row.conversionRate;
    if(date===shiftDate(shanghaiDate(),-1)) for(const followUp of followUps){const row=rows.find((item)=>item.memberId===followUp.memberId);if(!row)continue;const achieved=followUpAchieved(followUp,currentValue(followUp,row),followUp.dimension==='ACCOUNT_COUNT'?true:followUp.dimension==='PRIVATE_MESSAGES'?!!row.reportUpdatedAt:conversionSample(row));const status=achieved?'GREEN':new Date(followUp.dueAt).getTime()<now?'RED':'YELLOW';const changedAt=new Date(),autoApproved=status==='GREEN'&&followUp.submissionStatus==='PENDING';if(status!==followUp.status||(status==='RED'&&!followUp.redAt)||(status==='GREEN'&&!followUp.resolvedAt)||autoApproved)if(persist)await store.updateManagementFollowUp(followUp.id,{status,submissionStatus:autoApproved?'AUTO_APPROVED':followUp.submissionStatus,reviewedAt:autoApproved?changedAt:followUp.reviewedAt,reviewNote:autoApproved?'系统数据已达到目标，自动通过':followUp.reviewNote,redAt:status==='RED'?(followUp.redAt??changedAt):followUp.redAt,resolvedAt:status==='GREEN'?(followUp.resolvedAt??changedAt):null});followUp.status=status;if(autoApproved){followUp.submissionStatus='AUTO_APPROVED';followUp.reviewedAt=changedAt;followUp.reviewNote='系统数据已达到目标，自动通过';}if(status==='RED')followUp.redAt=followUp.redAt??changedAt;followUp.resolvedAt=status==='GREEN'?(followUp.resolvedAt??changedAt):null;}
    const labels:Record<string,string>={ACCOUNT_COUNT:'账号数量',PRIVATE_MESSAGES:'私信数量',SPEECH_QUALITY:'话术效果'};
    const resultRows=rows.map((row)=>{const values:Record<string,number>={ACCOUNT_COUNT:row.accountCount,PRIVATE_MESSAGES:row.privateMessages,SPEECH_QUALITY:row.conversionRate};const teamValues:Record<string,number>={ACCOUNT_COUNT:Math.max(accountAverage,1),PRIVATE_MESSAGES:Math.max(privateMessageAverage,1),SPEECH_QUALITY:teamAverageConversion};const brandValues:Record<string,number>={ACCOUNT_COUNT:brandBenchmarks.accountAverage,PRIVATE_MESSAGES:brandBenchmarks.privateMessageAverage,SPEECH_QUALITY:brandBenchmarks.conversionRate??Number.NaN};let sampleInsufficient=false;const alerts=rules.flatMap((rule:any)=>{if(!rule.enabled)return [];if(rule.dimension==='SPEECH_QUALITY'&&!row.crmReadable){sampleInsufficient=true;return [];}if(rule.dimension!=='ACCOUNT_COUNT'&&!row.reportUpdatedAt){sampleInsufficient=true;return [];}const sample=rule.dimension==='SPEECH_QUALITY'?row.privateMessages:Number.MAX_SAFE_INTEGER;if(sample<Number(rule.minimumSample??0)){sampleInsufficient=true;return [];}const benchmark=rule.benchmarkType==='FIXED'?Number(rule.fixedValue??0):rule.benchmarkType==='BRAND_AVERAGE'?brandValues[rule.dimension]:teamValues[rule.dimension];if(!Number.isFinite(benchmark)||benchmark<=0){sampleInsufficient=true;return [];}const current=values[rule.dimension],ratio=current/benchmark,level=ratio<Number(rule.redRatio)?'RED':ratio<Number(rule.yellowRatio)?'YELLOW':null;if(!level)return [];return [{dimension:rule.dimension,label:labels[rule.dimension],currentValue:current,benchmarkValue:benchmark,suggestedTarget:rule.dimension==='SPEECH_QUALITY'?Math.round(benchmark*100)/100:Math.ceil(benchmark),level,ruleVersion:Number(rule.version??1),reason:`${labels[rule.dimension]} ${current}${rule.dimension==='SPEECH_QUALITY'?'%':''}，低于${rule.benchmarkType==='BRAND_AVERAGE'?'大盘平均':rule.benchmarkType==='FIXED'?'固定标准':'团队平均'} ${Math.round(benchmark*100)/100}${rule.dimension==='SPEECH_QUALITY'?'%':''}`,sourceDate:date,source:rule.dimension==='ACCOUNT_COUNT'?'账号档案':rule.dimension==='PRIVATE_MESSAGES'?'每日填报':'CRM+每日填报'}];});const memberFollowUps=followUps.filter((item)=>item.memberId===row.memberId);const dataComplete=!!row.reportUpdatedAt&&!sampleInsufficient;const light=alertLight({followUpStatuses:memberFollowUps.map(item=>item.status),alertLevels:alerts.map(item=>item.level),dataComplete});return {...row,light,dataStatus:dataComplete?'COMPLETE':row.reportUpdatedAt?'INSUFFICIENT_SAMPLE':'MISSING_REPORT',alerts,followUps:memberFollowUps,speechQuality:!row.crmReadable||!conversionSample(row)?'NO_DATA':row.conversionRate>=teamAverageConversion?'ABOVE_AVERAGE':'BELOW_AVERAGE'};});
    const vacationResultRows=resultRows.map((row:any)=>row.onLeave?{...row,light:'GRAY',dataStatus:'ON_LEAVE',alerts:[],speechQuality:'NO_DATA'}:row);
    const assignedManager=store.members.find(item=>item.active&&item.role==='MANAGER'&&item.teamId===teamId);
    const stateRows=await Promise.all(resultRows.map(async(row:any)=>{if(row.onLeave)return {...row,light:'GRAY',dataStatus:'ON_LEAVE',alerts:[],speechQuality:'NO_DATA'};const stateAlerts=[] as any[];for(const rule of rules as any[]){if(!rule.enabled)continue;const previous=existingAlertStates.find(item=>item.memberId===row.memberId&&item.dimension===rule.dimension);const raw=row.alerts.find((item:any)=>item.dimension===rule.dimension);const dimensionComplete=rule.dimension==='ACCOUNT_COUNT'||row.dataStatus==='COMPLETE';if(!dimensionComplete){if(previous&&['RED','YELLOW'].includes(previous.status))stateAlerts.push({...previous,level:previous.status,alertStateId:previous.id,label:labels[rule.dimension],suggestedTarget:previous.benchmarkValue});continue;}const trend=nextTrendState(previous?{status:previous.status,sourceDate:previous.sourceDate,consecutiveAbnormal:previous.consecutiveAbnormal,consecutiveRecovery:previous.consecutiveRecovery}:undefined,{date,abnormal:!!raw,severe:raw?.level==='RED'});const detail=raw??{dimension:rule.dimension,label:labels[rule.dimension],currentValue:rule.dimension==='ACCOUNT_COUNT'?row.accountCount:rule.dimension==='PRIVATE_MESSAGES'?row.privateMessages:row.conversionRate,benchmarkValue:previous?.benchmarkValue??0,suggestedTarget:previous?.benchmarkValue??0,reason:`${labels[rule.dimension]}已回到标准范围`,sourceDate:date,source:rule.dimension==='ACCOUNT_COUNT'?'账号档案':rule.dimension==='PRIVATE_MESSAGES'?'每日填报':'CRM+每日填报',ruleVersion:Number(rule.version??1)};const changedAt=new Date(),newEpisode=!!raw&&(!previous||previous.status==='GREEN'),redStarted=trend.status==='RED'&&previous?.status!=='RED',resolved=!raw&&trend.status==='GREEN'&&!!previous&&previous.status!=='GREEN';const stateInput={id:previous?.id??`alert-state-${row.memberId}-${rule.dimension.toLowerCase()}`,teamId,memberId:row.memberId,dimension:rule.dimension,status:trend.status,disposition:newEpisode?'ACTIVE':previous?.disposition==='IGNORED'&&previous.sourceDate!==date?'ACTIVE':previous?.disposition==='SNOOZED'&&previous.snoozedUntil&&previous.snoozedUntil<date?'ACTIVE':previous?.disposition??'ACTIVE',consecutiveAbnormal:trend.consecutiveAbnormal,consecutiveRecovery:trend.consecutiveRecovery,currentValue:detail.currentValue,benchmarkValue:detail.benchmarkValue,reason:detail.reason,sourceDate:date,source:detail.source,ruleVersion:Number(rule.version??1),snoozedUntil:newEpisode?null:previous?.snoozedUntil,actionReason:newEpisode?null:previous?.actionReason,actionBy:newEpisode?null:previous?.actionBy,actionAt:newEpisode?null:previous?.actionAt,followUpId:newEpisode?null:previous?.followUpId,firstHandledAt:newEpisode?null:previous?.firstHandledAt,firstAlertedAt:newEpisode?changedAt:previous?.firstAlertedAt,redAt:redStarted?changedAt:newEpisode?null:previous?.redAt,resolvedAt:resolved?changedAt:newEpisode?null:previous?.resolvedAt,alertCount:(previous?.alertCount??0)+(newEpisode?1:0),handledCount:previous?.handledCount??0,redCount:(previous?.redCount??0)+(redStarted?1:0),redResolvedCount:(previous?.redResolvedCount??0)+(resolved&&!!previous?.redAt?1:0)};const state=persist&&date===shiftDate(shanghaiDate(),-1)?await store.upsertManagementAlertState(stateInput):{...stateInput};const episodeActive=newEpisode||!!previous&&previous.status!=='GREEN'||resolved;if(persist&&date===shiftDate(shanghaiDate(),-1)&&episodeActive){const episodeDate=asShanghaiDate(state.firstAlertedAt??changedAt);await store.upsertManagementAlertEvent({id:`alert-event-${row.memberId}-${rule.dimension.toLowerCase()}-${episodeDate}`,teamId,memberId:row.memberId,dimension:rule.dimension,sourceDate:episodeDate,level:trend.status,managerId:assignedManager?.id??null,alertStateId:state.id,followUpId:state.followUpId,detectedAt:state.firstAlertedAt??changedAt,handledAt:state.firstHandledAt??null,redAt:state.redAt??null,resolvedAt:state.resolvedAt??null});}const suppressed=state.disposition==='IGNORED'&&state.sourceDate===date||state.disposition==='SNOOZED'&&!!state.snoozedUntil&&state.snoozedUntil>=date;if(!suppressed&&state.status!=='GREEN')stateAlerts.push({...detail,level:state.status,alertStateId:state.id,consecutiveAbnormal:state.consecutiveAbnormal,consecutiveRecovery:state.consecutiveRecovery,disposition:state.disposition});}const mappedLevels=stateAlerts.map(item=>item.level==='RED'?'RED':item.level==='YELLOW'?'YELLOW':null).filter((value):value is 'RED'|'YELLOW'=>value!==null);const light=alertLight({followUpStatuses:row.followUps.map((item:any)=>item.status),alertLevels:mappedLevels,dataComplete:row.dataStatus==='COMPLETE'&&!stateAlerts.some(item=>item.level==='OBSERVING'||item.level==='RECOVERING')});return {...row,light,alerts:stateAlerts};}));
    return {date,teamId,benchmarks:{accountAverage,privateMessageAverage,teamAverageConversion},brandBenchmarks,tenureBenchmarks,teamAverageConversion,conversionSampleCount:conversion.count,rows:stateRows.map(row=>{const base=vacationResultRows.find((item:any)=>item.memberId===row.memberId)??row;return {...row,...(base.onLeave?{light:'GRAY',dataStatus:'ON_LEAVE',alerts:[],speechQuality:'NO_DATA'}:{}),tenureBenchmark:tenureBenchmarks[row.tenureStage]};})};
  }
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

  @Get('metrics/dispatch-warnings') async dispatchWarnings(@Headers('x-demo-user') id?:string,@Query('teamId') teamId?:string) {
    const actor=accountUser(id);
    const date=shiftDate(shanghaiDate(),-1),startDate=shiftDate(date,-6);
    if(this.hasPersonalDispatchWarnings(actor)){
      if(teamId&&teamId!==actor.teamId)return {error:'OUTSIDE_SCOPE'};
      const teams=isDispatchWarningMember(actor)?teamsForActor(actor):[];
      const {days,rows,pending}=await this.visibleDispatchWarnings(teams,date,actor.id,true);
      return {date,startDate,rows,teams:[],pendingMembers:pending||teams.length>days.length?1:0,pendingTeams:0};
    }
    const departments=store.departments??[];
    const allowed=dispatchWarningScope(actor,store.teams,departments);
    if(teamId&&actor.role==='MANAGER'&&actor.teamId===teamId&&!allowed.some(team=>team.id===teamId)){
      const ownTeam=store.teams.find(team=>team.id===teamId);
      if(ownTeam)allowed.push(ownTeam);
    }
    if(teamId&&!allowed.some(team=>team.id===teamId))return {error:'OUTSIDE_SCOPE'};
    const teams=teamId?allowed.filter(team=>team.id===teamId):allowed;
    const {days,rows,pending}=await this.visibleDispatchWarnings(teams,date,undefined,true);
    return {date,startDate,rows,teams:allowed.map(team=>({id:team.id,name:team.name,brand:team.brand??'ZHENYAN'})),
      pendingMembers:pending,pendingTeams:teams.length-days.length};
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
  @Get('management-follow-ups') async listManagementFollowUps(@Headers('x-demo-user') id?:string,@Query('teamId') requestedTeamId?:string) {const actor=currentUser(id);if(actor.role==='OPERATOR')return store.managementFollowUps({memberId:actor.id});const teamId=actor.role==='MANAGER'?actor.teamId:requestedTeamId;if(!teamId)return [];if(!canAccessTeamScope(actor,teamId))return {error:'OUTSIDE_SCOPE'};return store.managementFollowUps({teamId});}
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
  @Get('management-follow-ups/center') async managementFollowUpCenter(@Headers('x-demo-user') id:string|undefined,@Query('teamId') requestedTeamId?:string,@Query('status') requestedStatus?:string,@Query('dimension') requestedDimension?:string,@Query('memberId') requestedMemberId?:string) {
    const actor=currentUser(id);if(actor.role==='OPERATOR')return {error:'FORBIDDEN'};
    const teamIds=actor.role==='MANAGER'?(actor.teamId?[actor.teamId]:[]):requestedTeamId?[requestedTeamId]:teamsForActor(actor).map((team)=>team.id);
    if(teamIds.some(teamId=>!canAccessTeamScope(actor,teamId)))return {error:'OUTSIDE_SCOPE'};
    const [all,states]=await Promise.all([store.managementFollowUpsForTeams(teamIds),store.managementAlertStatesForTeams(teamIds)]);
    const filtered=all.filter((item)=>(!requestedStatus||item.status===requestedStatus)&&(!requestedDimension||item.dimension===requestedDimension)&&(!requestedMemberId||item.memberId===requestedMemberId));
    const rows=filtered.map((item)=>{const member=store.members.find((value)=>value.id===item.memberId),manager=store.members.find((value)=>value.id===item.managerId),team=store.teams.find((value)=>value.id===item.teamId);return {...item,memberName:member?.name??'已删除成员',managerName:manager?.name??'未知组长',teamName:team?.name??'已删除团队',tasks:store.tasks.filter((task)=>task.followUpId===item.id)};});
    const green=all.filter((item)=>item.status==='GREEN'&&item.resolvedAt),onTime=green.filter((item)=>new Date(item.resolvedAt!).getTime()<=new Date(item.dueAt).getTime()),averageResolutionHours=green.length?Math.round(green.reduce((sum,item)=>sum+(new Date(item.resolvedAt!).getTime()-new Date(item.createdAt).getTime())/3_600_000,0)/green.length*10)/10:0,detected=states.reduce((sum,item)=>sum+item.alertCount,0),handled=states.reduce((sum,item)=>sum+item.handledCount,0),redTotal=states.reduce((sum,item)=>sum+item.redCount,0),redResolved=states.reduce((sum,item)=>sum+item.redResolvedCount,0);
    return {metrics:{total:all.length,yellow:all.filter((item)=>item.status==='YELLOW').length,red:all.filter((item)=>item.status==='RED').length,green:green.length,detected,handled,responseRate:detected?Math.round(handled/detected*10_000)/100:100,onTimeResolutionRate:green.length?Math.round(onTime.length/green.length*10_000)/100:0,redEliminationRate:redTotal?Math.round(redResolved/redTotal*10_000)/100:100,averageResolutionHours},rows};
  }
  @Post('management-follow-ups/refresh') async refreshManagementFollowUps(@Headers('x-demo-user') id:string|undefined,@Query('teamId') requestedTeamId?:string){
    const actor=currentUser(id);if(actor.role==='OPERATOR')return {error:'FORBIDDEN'};
    const teamIds=actor.role==='MANAGER'?(actor.teamId?[actor.teamId]:[]):requestedTeamId?[requestedTeamId]:teamsForActor(actor).map(team=>team.id);
    if(teamIds.some(teamId=>!canAccessTeamScope(actor,teamId)))return {error:'OUTSIDE_SCOPE'};
    const date=shiftDate(shanghaiDate(),-1);
    return withCrmPriority('background',()=>this.managementRefreshes.read(actor.id,date,teamIds,async teamId=>this.calculateManagerDashboard(id,date,teamId,true)));
  }
  @Get('management-follow-ups/manager-ranking') async managementManagerRanking(@Headers('x-demo-user') id:string|undefined,@Query('startDate') requestedStart?:string,@Query('endDate') requestedEnd?:string){const actor=currentUser(id);if(actor.role!=='SUPER_ADMIN')return {error:'FORBIDDEN'};const endDate=/^\d{4}-\d{2}-\d{2}$/.test(requestedEnd??'')?String(requestedEnd):shiftDate(shanghaiDate(),-1),startDate=/^\d{4}-\d{2}-\d{2}$/.test(requestedStart??'')?String(requestedStart):`${endDate.slice(0,7)}-01`;if(startDate>endDate||endDate>shanghaiDate())return {error:'INVALID_DATE'};const rows=[];for(const team of store.teams){const manager=store.members.find(item=>item.active&&item.role==='MANAGER'&&item.teamId===team.id),effectiveStart=managerEffectiveStart(startDate,manager?.managerAssignedAt,manager?.joinedAt);const [states,events,allFollowUps]=await Promise.all([store.managementAlertStates(team.id),store.managementAlertEvents({startDate:effectiveStart,endDate,teamId:team.id,managerId:manager?.id}),store.managementFollowUps({teamId:team.id})]),followUps=allFollowUps.filter(item=>item.managerId===manager?.id&&item.createdAt.toISOString().slice(0,10)>=effectiveStart&&item.createdAt.toISOString().slice(0,10)<=endDate),detected=events.length,handled=events.filter(item=>item.handledAt).length,redEvents=events.filter(item=>item.redAt),redResolved=redEvents.filter(item=>item.resolvedAt).length,green=followUps.filter(item=>item.status==='GREEN'&&item.resolvedAt),onTime=green.filter(item=>new Date(item.resolvedAt!).getTime()<=new Date(item.dueAt).getTime()),averageHours=green.length?Math.round(green.reduce((sum,item)=>sum+(new Date(item.resolvedAt!).getTime()-new Date(item.createdAt).getTime())/3_600_000,0)/green.length*10)/10:0,sampleLevel=rankingSampleLevel(detected);rows.push({teamId:team.id,teamName:team.name,managerId:manager?.id??null,managerName:manager?.name??'未设置组长',managerAssignedAt:manager?.managerAssignedAt??manager?.joinedAt??null,effectiveStart,endDate,detected,responseRate:detected?Math.round(handled/detected*10_000)/100:0,redEliminationRate:redEvents.length?Math.round(redResolved/redEvents.length*10_000)/100:0,onTimeResolutionRate:green.length?Math.round(onTime.length/green.length*10_000)/100:0,averageResolutionHours:averageHours,currentRed:states.filter(item=>item.status==='RED'&&item.disposition==='ACTIVE'&&(!manager||item.firstAlertedAt&&item.firstAlertedAt>=new Date(manager.managerAssignedAt??manager.joinedAt))).length,sampleLevel});}return {startDate,endDate,rows:rows.sort((a,b)=>b.redEliminationRate-a.redEliminationRate||b.responseRate-a.responseRate||b.detected-a.detected||a.currentRed-b.currentRed)};}
  @Post('management-follow-ups') async createManagementFollowUp(@Headers('x-demo-user') id:string|undefined,@Body() body:any) {const actor=currentUser(id);if(actor.role!=='MANAGER'||!actor.teamId)return {error:'FORBIDDEN'};const member=store.members.find((item)=>item.id===String(body.memberId)&&item.active&&item.role==='OPERATOR');if(!member||member.teamId!==actor.teamId)return {error:'OUTSIDE_TEAM'};const dimension=String(body.dimension);if(!['ACCOUNT_COUNT','PRIVATE_MESSAGES','SPEECH_QUALITY'].includes(dimension))return {error:'INVALID_DIMENSION'};if((await store.managementFollowUps({memberId:member.id})).some((item)=>item.dimension===dimension&&item.status!=='GREEN'))return {error:'ACTIVE_FOLLOW_UP_EXISTS'};const alertStateId=String(body.alertStateId??'');const alert=(await store.managementAlertStates(actor.teamId)).find((item)=>item.id===alertStateId&&item.memberId===member.id&&item.dimension===dimension&&['YELLOW','RED'].includes(item.status));if(!alert)return {error:'NO_ACTIVE_ALERT'};const targetValue=Number(body.targetValue),dueAt=new Date(String(body.dueAt)),note=String(body.note??'').trim(),minimumTarget=dimension==='SPEECH_QUALITY'?Math.round((alert.currentValue+.01)*100)/100:Math.floor(alert.currentValue)+1;if(!Number.isFinite(targetValue)||targetValue<minimumTarget||!Number.isFinite(dueAt.getTime())||dueAt.getTime()<=Date.now()||!note)return {error:'INVALID_FOLLOW_UP'};const result=await store.createManagementFollowUp({teamId:actor.teamId,memberId:member.id,managerId:actor.id,dimension,baselineValue:alert.currentValue,benchmarkValue:alert.benchmarkValue,targetValue,dueAt,note,evidenceUrl:body.evidenceUrl?String(body.evidenceUrl):null,sourceAlertStateId:alertStateId});await store.updateManagementAlertState(alertStateId,{followUpId:result.id,firstHandledAt:new Date(),actionBy:actor.id,actionAt:new Date(),actionReason:'已转为管理工单'});const labels:Record<string,string>={ACCOUNT_COUNT:'账号数量',PRIVATE_MESSAGES:'私信数量',SPEECH_QUALITY:'话术效果'},unit=dimension==='SPEECH_QUALITY'?'%':'';const task={id:`task-follow-up-${result.id}`,title:`${labels[dimension]}改善行动`,description:`管理跟进目标：从 ${alert.currentValue}${unit} 提升至 ${targetValue}${unit}。执行要求：${note}`,assigneeId:member.id,creatorId:actor.id,teamId:actor.teamId,dueAt:dueAt.toISOString(),requiresApproval:true,status:'TODO' as const,followUpId:result.id,diagnosisType:`管理跟进·${labels[dimension]}`};store.tasks.push(task);await store.save();await this.audit(id,'MANAGEMENT_FOLLOW_UP_CREATE','MANAGEMENT_FOLLOW_UP',result.id,{memberId:member.id,dimension,alertStateId,targetValue,dueAt:dueAt.toISOString(),taskId:task.id});await this.audit(id,'TASK_CREATE','TASK',task.id,{title:task.title,assigneeId:member.id,followUpId:result.id});return {...result,task};}
  @Post('management-follow-ups/:id/submit') async submitManagementFollowUp(@Headers('x-demo-user') id:string|undefined,@Param('id') followUpId:string,@Body() body:any) {const actor=currentUser(id);if(actor.role!=='OPERATOR')return {error:'FORBIDDEN'};const item=(await store.managementFollowUps({memberId:actor.id})).find((value)=>value.id===followUpId);if(!item)return {error:'NOT_FOUND'};if(item.status==='GREEN')return {error:'ALREADY_RESOLVED'};if(item.submissionStatus==='PENDING')return {error:'ALREADY_SUBMITTED'};const submissionNote=String(body.submissionNote??'').trim();if(!submissionNote)return {error:'SUBMISSION_NOTE_REQUIRED'};const now=new Date();const result=await store.updateManagementFollowUp(item.id,{submissionStatus:'PENDING',submittedAt:now,submissionNote,submissionEvidenceUrl:body.submissionEvidenceUrl?String(body.submissionEvidenceUrl):null,reviewedAt:null,reviewNote:null});await this.audit(id,'MANAGEMENT_FOLLOW_UP_SUBMIT','MANAGEMENT_FOLLOW_UP',item.id,{dimension:item.dimension,submittedAt:now.toISOString()});return result;}
  @Patch('management-follow-ups/:id/review') async reviewManagementFollowUp(@Headers('x-demo-user') id:string|undefined,@Param('id') followUpId:string,@Body() body:any) {const actor=currentUser(id);if(actor.role!=='MANAGER'||!actor.teamId)return {error:'FORBIDDEN'};const item=(await store.managementFollowUps({teamId:actor.teamId})).find((value)=>value.id===followUpId);if(!item)return {error:'NOT_FOUND'};if(item.submissionStatus!=='PENDING')return {error:'NOT_PENDING_REVIEW'};const approved=body.approved===true,reviewNote=String(body.reviewNote??'').trim();if(!approved&&!reviewNote)return {error:'REVIEW_NOTE_REQUIRED'};const now=new Date(),status=approved?'GREEN':new Date(item.dueAt).getTime()<now.getTime()?'RED':'YELLOW';const result=await store.updateManagementFollowUp(item.id,{status,submissionStatus:approved?'APPROVED':'REJECTED',reviewedAt:now,reviewNote:reviewNote||'组长确认完成',resolvedAt:approved?now:null,redAt:status==='RED'?(item.redAt??now):item.redAt});await this.audit(id,'MANAGEMENT_FOLLOW_UP_REVIEW','MANAGEMENT_FOLLOW_UP',item.id,{approved,status,reviewNote});return result;}
  @Patch('management-follow-ups/:id') async updateManagementFollowUp(@Headers('x-demo-user') id:string|undefined,@Param('id') followUpId:string,@Body() body:any) {const actor=currentUser(id);if(actor.role!=='MANAGER'||!actor.teamId)return {error:'FORBIDDEN'};const item=(await store.managementFollowUps({teamId:actor.teamId})).find((value)=>value.id===followUpId);if(!item)return {error:'NOT_FOUND'};const targetValue=body.targetValue===undefined?item.targetValue:Number(body.targetValue),dueAt=body.dueAt===undefined?item.dueAt:new Date(String(body.dueAt)),note=body.note===undefined?item.note:String(body.note).trim();if(!Number.isFinite(targetValue)||targetValue<=item.baselineValue||!Number.isFinite(new Date(dueAt).getTime())||!note)return {error:'INVALID_FOLLOW_UP'};const result=await store.updateManagementFollowUp(item.id,{targetValue,dueAt:new Date(dueAt),note,evidenceUrl:body.evidenceUrl===undefined?item.evidenceUrl:body.evidenceUrl?String(body.evidenceUrl):null,status:'YELLOW',submissionStatus:null,submittedAt:null,submissionNote:null,submissionEvidenceUrl:null,reviewedAt:null,reviewNote:null,resolvedAt:null});for(const task of store.tasks.filter((value)=>value.followUpId===item.id&&value.status!=='DONE')){task.dueAt=new Date(dueAt).toISOString();task.description=`管理跟进目标：从 ${item.baselineValue} 提升至 ${targetValue}。执行要求：${note}`;}await store.save();await this.audit(id,'MANAGEMENT_FOLLOW_UP_UPDATE','MANAGEMENT_FOLLOW_UP',item.id,{targetValue,dueAt:new Date(dueAt).toISOString()});return result;}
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
  @Get('tasks') listTasks(@Headers('x-demo-user') id?: string) {
    const user = currentUser(id);
    if (isGlobalAdmin(user)) return store.tasks;
    if (isBrandScopedAdmin(user)) return store.tasks.filter((task)=>canAccessTeamScope(user,task.teamId));
    if (user.role === 'MANAGER') return store.tasks.filter((task) => task.teamId === user.teamId || task.assigneeId === user.id);
    return store.tasks.filter((task) => task.assigneeId === user.id);
  }
  @Get('metrics/intervention-effects') async interventionEffects(@Headers('x-demo-user') id?:string) {
    const user=currentUser(id);if(user.role==='OPERATOR')return {error:'FORBIDDEN'};const scoped=store.tasks.filter((task)=>task.diagnosisType&&task.baselineMetric&&task.baselineValue!==undefined&&(isGlobalAdmin(user)||isBrandScopedAdmin(user)&&canAccessTeamScope(user,task.teamId)||task.teamId===user.teamId)).sort((a,b)=>new Date(b.baselineAt??b.dueAt).getTime()-new Date(a.baselineAt??a.dueAt).getTime()).slice(0,8);
    const plans=scoped.map(task=>{const member=store.members.find(item=>item.id===task.assigneeId);return {member,scope:{month:(task.baselineAt??task.dueAt).slice(0,7),brand:brandForMember(store.teams,member),crmEmployeeIds:member?.crmEmployeeId?[member.crmEmployeeId]:[],bindingRequired:true}};});
    const queried=await readSummaryPlan(this.crm,plans.map(({scope})=>({scope,seed:1})));
    if(queried.some((summary,index)=>!factsReady([summary],[scoped[index].baselineMetric!])))return CRM_DATA_UNAVAILABLE;
    return scoped.map((task,index)=>{const {member}=plans[index],summary=queried[index];const current=Number(summary.values[task.baselineMetric!]??0);const baseline=Number(task.baselineValue??0);const change=Math.round((current-baseline)*100)/100;const elapsed=task.completedAt?Date.now()-new Date(task.completedAt).getTime():0;const status=change>0?'IMPROVED':task.status==='DONE'&&elapsed>=3*86_400_000?'RETRY':'OBSERVING';return {taskId:task.id,memberId:task.assigneeId,memberName:member?.name??'已删除成员',diagnosisType:task.diagnosisType,metric:task.baselineMetric,baseline,current,change,status,completedAt:task.completedAt??null};});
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
    store.tasks.push(task); await store.save(); await this.audit(id,'TASK_CREATE','TASK',task.id,{title:task.title,assigneeId:task.assigneeId,requiresApproval:task.requiresApproval});
    return task;
  }
  @Patch('tasks/:id') async updateTask(@Headers('x-demo-user') id:string|undefined,@Param('id') taskId:string,@Body() body:any) {const actor=currentUser(id);const task=store.tasks.find((item)=>item.id===taskId);if(!task)return {error:'NOT_FOUND'};if(actor.role==='OPERATOR'||(actor.role==='MANAGER'&&task.teamId!==actor.teamId)||isBrandScopedAdmin(actor)&&!canAccessTeamScope(actor,task.teamId))return {error:'FORBIDDEN'};if(task.status==='DONE')return {error:'TASK_ALREADY_DONE'};const assignee=body.assigneeId?store.members.find((member)=>member.id===String(body.assigneeId)):undefined;if(assignee&&actor.role==='MANAGER'&&assignee.teamId!==actor.teamId)return {error:'OUTSIDE_TEAM'};if(assignee&&isBrandScopedAdmin(actor)&&!canAccessMemberScope(actor,assignee))return {error:'OUTSIDE_SCOPE'};Object.assign(task,{title:body.title??task.title,description:body.description??task.description,assigneeId:assignee?.id??task.assigneeId,teamId:assignee?.teamId??task.teamId,dueAt:body.dueAt??task.dueAt,requiresApproval:body.requiresApproval??task.requiresApproval});await store.save();await this.audit(id,'TASK_UPDATE','TASK',taskId,{title:task.title});return task;}
  @Delete('tasks/:id') async deleteTask(@Headers('x-demo-user') id:string|undefined,@Param('id') taskId:string) {const actor=currentUser(id);const index=store.tasks.findIndex((item)=>item.id===taskId);if(index<0)return {error:'NOT_FOUND'};const task=store.tasks[index];if(actor.role==='OPERATOR'||(actor.role==='MANAGER'&&task.teamId!==actor.teamId)||isBrandScopedAdmin(actor)&&!canAccessTeamScope(actor,task.teamId))return {error:'FORBIDDEN'};store.tasks.splice(index,1);await store.save();await this.audit(id,'TASK_DELETE','TASK',taskId,{title:task.title});return {success:true};}
  @Patch('tasks/:id/submit') async submit(@Param('id') taskId: string, @Headers('x-demo-user') id?: string) {
    const user = currentUser(id); const task = store.tasks.find((t) => t.id === taskId);
    if (!task || task.assigneeId !== user.id) return { error: 'FORBIDDEN' };
    task.status = task.requiresApproval ? 'SUBMITTED' : 'DONE'; task.submittedAt = new Date().toISOString();
    if (!task.requiresApproval) task.completedAt = task.submittedAt;
    await store.save(); await this.audit(id,'TASK_SUBMIT','TASK',task.id,{status:task.status});
    return task;
  }
  @Patch('tasks/:id/approve') async approve(@Param('id') taskId: string, @Headers('x-demo-user') id?: string) {
    const user = currentUser(id); const task = store.tasks.find((t) => t.id === taskId);
    if (!task || !canManage(user.role) || (user.role === 'MANAGER' && task.teamId !== user.teamId) || isBrandScopedAdmin(user)&&!canAccessTeamScope(user,task.teamId)) return { error: 'FORBIDDEN' };
    task.status = 'DONE'; task.completedAt = new Date().toISOString(); await store.save(); await this.audit(id,'TASK_APPROVE','TASK',task.id,{assigneeId:task.assigneeId}); return task;
  }
  @Patch('tasks/:id/reject') async reject(@Param('id') taskId:string,@Headers('x-demo-user') id?:string) {const actor=currentUser(id);const task=store.tasks.find((item)=>item.id===taskId);if(!task||!canManage(actor.role)||(actor.role==='MANAGER'&&task.teamId!==actor.teamId)||isBrandScopedAdmin(actor)&&!canAccessTeamScope(actor,task.teamId))return {error:'FORBIDDEN'};if(task.status!=='SUBMITTED')return {error:'NOT_SUBMITTED'};task.status='REJECTED';await store.save();await this.audit(id,'TASK_REJECT','TASK',task.id,{assigneeId:task.assigneeId});return task;}
}

@Module({ controllers: [ApiController, PointsController, PointsShopController], providers: [{ provide: WorkbenchStore, useValue: store }] })
class AppModule {
  configure(consumer: MiddlewareConsumer) { consumer.apply(AuthMiddleware).forRoutes({ path:'api/{*path}', method:RequestMethod.ALL }); }
}

async function bootstrap() {
  const migration = await store.initialize();
  const admin = store.members.find((member) => member.role === 'SUPER_ADMIN');
  const initialPassword = process.env.ADMIN_INITIAL_PASSWORD;
  if (admin && !admin.passwordHash && initialPassword) {
    setPassword(admin, initialPassword, false);
    await store.save();
  }
  console.log('Workbench storage ready', migration);
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();
  app.enableCors();
  app.use((req:Request,_res:Response,next:NextFunction)=>withCrmPriority(crmRoutePriority(req.path),next));
  app.use(requestTimingMiddleware);
  app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true }));
  app.useGlobalFilters(new QueryExceptionFilter());
  await app.listen(Number(process.env.PORT ?? 3000), '0.0.0.0');
  const controller=app.get(ApiController);
  const inspect=async(retryRecent=false)=>{
    await controller.runAutomaticInspection().catch(error=>console.error('Automatic management inspection failed',error));
    await controller.refreshDispatchWarnings(retryRecent).catch(()=>console.error('Daily dispatch warning check could not complete'));
  };
  void inspect(true);
  setInterval(()=>void inspect(),30*60_000).unref();
}
if(require.main===module)void bootstrap().catch(async (error) => {
  console.error('Workbench startup failed', error);
  await store.disconnect().catch(() => undefined);
  process.exit(1);
});
