import {PointsShopRepository} from './points-shop/repository';
import {PointsRepository} from './points/repository';
import { GoalScope, LeaveRequestStatus, OpenMode, PrismaClient } from '@prisma/client';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { recordQueryStage } from './request-timing';
import type { DispatchWarningDay } from './dispatch-warnings';
import type { Role } from './data';
import { apps as seedApps, battleSteps as seedBattleSteps, brandGoals as seedBrandGoals, dailyGoals as seedDailyGoals, goals as seedGoals, learningModules as seedLearningModules, learningProgress as seedLearningProgress, members as seedMembers, metrics as seedMetrics, tasks as seedTasks, teams as seedTeams } from './data';

type SnapshotTargetType = 'BRAND' | 'TEAM' | 'MEMBER';
type SnapshotTarget = { targetType: SnapshotTargetType; targetId: string };
const targetKeyOf = (target: SnapshotTarget = { targetType: 'BRAND', targetId: '' }) => ({ targetType: target.targetType, targetId: target.targetId });

export type StoredApp = (typeof seedApps)[number];
export type StoredTask = (typeof seedTasks)[number];
export type StoredTeam = (typeof seedTeams)[number] & {departmentId?:string|null};
export type StoredDepartment = {id:string;name:string;brand:StoredTeam['brand'];headMemberId:string|null};
export type StoredMember = { id:string; name:string; username:string; authSubject:string|null; crmEmployeeId:string|null; role:Role; teamId:string|null; active:boolean; passwordHash:string|null; passwordSalt:string|null; mustChangePassword:boolean; tokenVersion:number;permissions:string[];joinedAt:string;joinedAtSource:string;employmentStatus:'IN_SERVICE'|'LEFT';leftAt:string|null;managerAssignedAt:string|null };
export type StoredLeaveRequest = { id:string; memberId:string; teamId:string; requestedBy:string; leaveDate:string; status:'PENDING'|'APPROVED'|'REJECTED'; submittedAt:string; reviewerId:string|null; reviewedAt:string|null; reviewNote:string|null };
export type StoredMetric = (typeof seedMetrics)[number];
export type StoredGoal = (typeof seedGoals)[number];
export type StoredBrandGoal = (typeof seedBrandGoals)[number];
export type StoredDailyGoal = (typeof seedDailyGoals)[number];
export type StoredDailyReport = (typeof import('./data').dailyReports)[number];
export type StoredBattleStep = (typeof seedBattleSteps)[number];
export type StoredLearningModule = (typeof seedLearningModules)[number];
export type StoredLearningProgress = (typeof seedLearningProgress)[number];
type StoreData = { apps: StoredApp[]; tasks: StoredTask[]; teams: StoredTeam[]; departments: StoredDepartment[]; members: StoredMember[]; leaveRequests:StoredLeaveRequest[]; metrics: StoredMetric[]; goals: StoredGoal[]; brandGoals:StoredBrandGoal[]; dailyGoals: StoredDailyGoal[]; dailyReports:StoredDailyReport[]; battleSteps: StoredBattleStep[]; learningModules:StoredLearningModule[]; learningProgress:StoredLearningProgress[] };

const cloneSeed = (): StoreData => ({ apps:structuredClone(seedApps),tasks:structuredClone(seedTasks),teams:structuredClone(seedTeams),departments:[],members:structuredClone(seedMembers).map(member=>({...member,managerAssignedAt:member.role==='MANAGER'?member.joinedAt:null})),leaveRequests:[],metrics:structuredClone(seedMetrics),goals:structuredClone(seedGoals),brandGoals:structuredClone(seedBrandGoals),dailyGoals:structuredClone(seedDailyGoals),dailyReports:[],battleSteps:structuredClone(seedBattleSteps),learningModules:structuredClone(seedLearningModules),learningProgress:structuredClone(seedLearningProgress) });
const clone = <T>(value:T):T => structuredClone(value);
const dispatchWarningViewAction='DISPATCH_WARNING_VIEWED';
const dispatchWarningViewId=(actorId:string,notificationId:string)=>
  createHash('sha256').update(JSON.stringify([dispatchWarningViewAction,actorId,notificationId])).digest('hex');

export class WorkbenchStore {
  private readonly file=process.env.DATA_FILE??resolve(process.cwd(),'../../data/workbench.json');
  private readonly prisma=new PrismaClient().$extends({query:{$allModels:{$allOperations:async({args,query})=>{
    const started=performance.now();let failed=false;
    try{return await query(args);}catch(error){failed=true;throw error;}finally{recordQueryStage('database',performance.now()-started,failed);}
  }}}});
  private data:StoreData;
  get points(){return new PointsRepository(this.prisma as unknown as PrismaClient);}
  get pointsShop(){return new PointsShopRepository(this.prisma as unknown as PrismaClient);}
  // 配置类数据仍保留内存镜像，但写入必须按调用顺序串行化；否则多人同时
  // 操作时，较早取得的全量快照可能在较晚请求之后落库并覆盖新数据。
  private saveQueue:Promise<void>=Promise.resolve();
  constructor(){this.data=this.loadFile();}
  get apps(){return this.data.apps;} get tasks(){return this.data.tasks;} get teams(){return this.data.teams;}
  get departments(){return this.data.departments;}
  get members(){return this.data.members;} get leaveRequests(){return this.data.leaveRequests;} get metrics(){return this.data.metrics;} get goals(){return this.data.goals;} get brandGoals(){return this.data.brandGoals;} get dailyGoals(){return this.data.dailyGoals;} get dailyReports(){return this.data.dailyReports;} get battleSteps(){return this.data.battleSteps;} get learningModules(){return this.data.learningModules;} get learningProgress(){return this.data.learningProgress;}

  async initialize(){
    await this.prisma.$connect();
    await this.prisma.metricDefinition.upsert({where:{code:'dispatch_customers'},update:{},create:seedMetrics.find((metric)=>metric.code==='dispatch_customers')!});
    if(await this.prisma.member.count()){
      if(!await this.prisma.battleStep.count())await this.prisma.battleStep.createMany({data:clone(seedBattleSteps)});
      if(!await this.prisma.learningModule.count())await this.prisma.learningModule.createMany({data:clone(seedLearningModules)});
      await this.prisma.member.updateMany({
        where:{employmentStatus:'LEFT',active:true},
        data:{active:false,tokenVersion:{increment:1}},
      });
      this.data=await this.loadDatabase();
      this.writeRecoveryFile();
      return {source:'POSTGRESQL' as const,counts:this.counts()};
    }
    for(const member of this.data.members){
      if(member.employmentStatus==='LEFT'&&member.active){
        member.active=false;
        member.tokenVersion++;
      }
    }
    await this.persistDatabase(this.data);this.writeRecoveryFile();return {source:'JSON_IMPORT' as const,counts:this.counts()};
  }
  async save({requireRecoveryFile=true}={}){
    const snapshot=clone(this.data);
    const persist=async()=>{
      const useDatabase=process.env.NODE_ENV!=='test';
      if(useDatabase)await this.persistDatabase(snapshot);
      try { this.writeRecoveryFile(); }
      catch(error) {
        if(!useDatabase||requireRecoveryFile)throw error;
        console.error('Workbench recovery file update failed after database commit');
      }
    };
    const queued=this.saveQueue.then(persist,persist);
    this.saveQueue=queued.catch(()=>undefined);
    await queued;
  }
  async disconnect(){await this.prisma.$disconnect();}
  async audit(actor:StoredMember,action:string,resource:string,resourceId?:string,details?:Record<string,unknown>){await this.prisma.auditLog.create({data:{id:randomUUID(),actorId:actor.id,actorName:actor.name,action,resource,resourceId:resourceId??null,details:details as any}});}
  async recentAudit(limit=100){return this.prisma.auditLog.findMany({where:{action:{not:dispatchWarningViewAction}},orderBy:{createdAt:'desc'},take:Math.min(200,Math.max(1,limit))});}
  async viewedDispatchWarnings(actorId:string,notificationIds:string[]){
    if(!notificationIds.length)return new Set<string>();
    const receipts=await this.prisma.auditLog.findMany({
      where:{id:{in:notificationIds.map(id=>dispatchWarningViewId(actorId,id))}},
      select:{resourceId:true},
    });
    return new Set(receipts.flatMap(receipt=>receipt.resourceId?[receipt.resourceId]:[]));
  }
  async markDispatchWarningViewed(actor:StoredMember,notificationId:string){
    await this.prisma.auditLog.createMany({skipDuplicates:true,data:[{
      id:dispatchWarningViewId(actor.id,notificationId),actorId:actor.id,actorName:actor.name,
      action:dispatchWarningViewAction,resource:'DISPATCH_WARNING',resourceId:notificationId,
    }]});
  }
  async upsertEffectivenessSnapshots(items:any[]){await this.prisma.$transaction(items.map((item)=>this.prisma.effectivenessSnapshot.upsert({where:{id:item.id},create:item,update:{...item,id:undefined,createdAt:undefined}})));}
  async effectivenessHistory(input:{teamIds:string[];memberIds:string[];startDate:string;endDate:string}){return this.prisma.effectivenessSnapshot.findMany({where:{date:{gte:input.startDate,lte:input.endDate},OR:[{teamId:{in:input.teamIds},kind:'TEAM'},{memberId:{in:input.memberIds},kind:'MEMBER'}]},orderBy:{date:'asc'}});}
  async historicalDispatchValueCache(id:string){return this.prisma.historicalDispatchValueCache.findUnique({where:{id}});}
  async upsertHistoricalDispatchValueCache(input:{id:string;memberId:string;crmEmployeeId:string;brand:string;startDate:string;endDate:string;dispatchCustomers:number;dealAmount:number;dispatchCustomerValue:number|null}){
    return this.prisma.historicalDispatchValueCache.upsert({where:{id:input.id},create:input,update:{dispatchCustomers:input.dispatchCustomers,dealAmount:input.dealAmount,dispatchCustomerValue:input.dispatchCustomerValue,cachedAt:new Date()}});
  }
  // 成交预估快照与回测使用 Prisma 直写，避免常规配置全量落库时意外覆盖历史快照。
  async upsertSalesForecastSnapshot(input:{id:string;brand:string;baseMonth:string;dataCutoffMonth:string;modelVersion:string;status:string;error:string|null;payload:unknown;durationMs:number;target?:SnapshotTarget}){
    const target=targetKeyOf(input.target);
    return this.prisma.salesForecastSnapshot.upsert({
      where:{brand_baseMonth_modelVersion_targetType_targetId:{brand:input.brand,baseMonth:input.baseMonth,modelVersion:input.modelVersion,...target}},
      create:{id:input.id,brand:input.brand,baseMonth:input.baseMonth,dataCutoffMonth:input.dataCutoffMonth,modelVersion:input.modelVersion,status:input.status,error:input.error,payload:input.payload as any,durationMs:input.durationMs,...target},
      update:{dataCutoffMonth:input.dataCutoffMonth,status:input.status,error:input.error,payload:input.payload as any,durationMs:input.durationMs,generatedAt:new Date()},
    });
  }
  async latestSalesForecastSnapshot(input:{brand:string;baseMonth?:string;target?:SnapshotTarget}){return this.prisma.salesForecastSnapshot.findFirst({where:{brand:input.brand,baseMonth:input.baseMonth,...targetKeyOf(input.target)},orderBy:{generatedAt:'desc'}});}
  async lastSuccessfulSalesForecastSnapshot(input:{brand:string;target?:SnapshotTarget}){return this.prisma.salesForecastSnapshot.findFirst({where:{brand:input.brand,...targetKeyOf(input.target),status:'SUCCESS'},orderBy:{generatedAt:'desc'}});}
  async salesForecastSnapshotIndex(input:{brand:string;target?:SnapshotTarget}){return this.prisma.salesForecastSnapshot.findMany({where:{brand:input.brand,...targetKeyOf(input.target)},select:{baseMonth:true,status:true,modelVersion:true,dataCutoffMonth:true,error:true,generatedAt:true},orderBy:{generatedAt:'desc'}});}
  async salesForecastRoster(){
    const [teams,members]=await Promise.all([
      this.prisma.team.findMany({select:{id:true,name:true,brand:true},orderBy:{id:'asc'}}),
      this.prisma.member.findMany({select:{id:true,name:true,teamId:true,crmEmployeeId:true,active:true,employmentStatus:true},orderBy:{id:'asc'}}),
    ]);
    return {teams,members};
  }
  async salesForecastSnapshotTargets(brand:string){return this.prisma.salesForecastSnapshot.findMany({where:{brand},select:{targetType:true,targetId:true,baseMonth:true,status:true,generatedAt:true},orderBy:{generatedAt:'desc'},take:2000});}
  async salesForecastSnapshotsOfType(input:{brand:string;targetType:SnapshotTargetType;baseMonth?:string;take?:number}){return this.prisma.salesForecastSnapshot.findMany({where:{brand:input.brand,targetType:input.targetType,baseMonth:input.baseMonth},orderBy:{generatedAt:'desc'},take:Math.min(200,Math.max(1,input.take??60))});}
  async upsertSalesForecastBacktest(input:{id:string;brand:string;modelVersion:string;asOfMonth:string;targetMonth:string;lag:number;wape:number|null;amountBias:number|null;samples:number;baselineWape:number|null;coverage?:number|null}){
    return this.prisma.salesForecastBacktest.upsert({
      where:{brand_modelVersion_asOfMonth_targetMonth_lag:{brand:input.brand,modelVersion:input.modelVersion,asOfMonth:input.asOfMonth,targetMonth:input.targetMonth,lag:input.lag}},
      create:{...input,coverage:input.coverage??null},
      update:{wape:input.wape,amountBias:input.amountBias,samples:input.samples,baselineWape:input.baselineWape,coverage:input.coverage??null},
    });
  }
  async salesForecastBacktests(input:{brand:string;modelVersion?:string;take?:number}){return this.prisma.salesForecastBacktest.findMany({where:{brand:input.brand,modelVersion:input.modelVersion},orderBy:[{asOfMonth:'desc'},{lag:'asc'}],take:Math.min(200,Math.max(1,input.take??120))});}
  async managementReviews(input:{date:string;teamId?:string;managerId?:string}){return this.prisma.managementReview.findMany({where:{date:input.date,teamId:input.teamId,managerId:input.managerId},orderBy:{submittedAt:'desc'}});}
  async upsertManagementReview(input:{id:string;date:string;managerId:string;teamId:string;issueSummary:string;actions:string;followUpMemberIds:string[];tomorrowPlan:string;submittedAt:Date}){return this.prisma.managementReview.upsert({where:{date_managerId_teamId:{date:input.date,managerId:input.managerId,teamId:input.teamId}},create:input,update:{teamId:input.teamId,issueSummary:input.issueSummary,actions:input.actions,followUpMemberIds:input.followUpMemberIds,tomorrowPlan:input.tomorrowPlan,submittedAt:input.submittedAt}});}
  async learningSubmissions(input:{teamId?:string;userId?:string}){return this.prisma.learningSubmission.findMany({where:{teamId:input.teamId,userId:input.userId},orderBy:{submittedAt:'desc'}});}
  async upsertLearningSubmission(input:{id:string;userId:string;moduleId:string;teamId:string;answer:string}){return this.prisma.learningSubmission.upsert({where:{userId_moduleId:{userId:input.userId,moduleId:input.moduleId}},create:input,update:{answer:input.answer,status:'SUBMITTED',reviewerId:null,feedback:null,submittedAt:new Date(),reviewedAt:null}});}
  async reviewLearningSubmission(id:string,input:{status:string;reviewerId:string;feedback:string}){return this.prisma.learningSubmission.update({where:{id},data:{...input,reviewedAt:new Date()}});}
  // 学习库全部走 Prisma 直写，不进入 StoreData 内存镜像。
  // 稿件与版本会持续增长，走 persistDatabase 的 deleteMany + createMany 全表重写会丢数据。
  async libraryResource(id:string){return this.prisma.learningResource.findUnique({where:{id}});}
  async libraryResources(where:any,options?:{take?:number;skip?:number;orderBy?:any}){return this.prisma.learningResource.findMany({where,...options});}
  async createLibraryResource(input:{id:string;authorId:string;teamId:string|null;brandScope:string;category:string;form:string;status:string;title:string;summary:string;tags:string[];statisticDate?:string|null}){
    return this.prisma.learningResource.create({data:{...input,brandScope:input.brandScope as any,category:input.category as any,form:input.form as any,status:input.status as any,statisticDate:input.statisticDate??null}});
  }
  async updateLibraryResource(id:string,input:Record<string,unknown>){
    const data:any={...input};
    if(data.status!==undefined)data.status=data.status as any;
    if(data.brandScope!==undefined)data.brandScope=data.brandScope as any;
    return this.prisma.learningResource.update({where:{id},data});
  }
  async libraryRevisions(resourceId:string){return this.prisma.learningResourceRevision.findMany({where:{resourceId},orderBy:{version:'desc'}});}
  /** 列表页一次取回所有已发布版本，避免逐条查询。 */
  async libraryRevisionsByIds(ids:string[]){return ids.length?this.prisma.learningResourceRevision.findMany({where:{id:{in:ids}}}):[];}
  async libraryRevision(id:string){return this.prisma.learningResourceRevision.findUnique({where:{id}});}
  async createLibraryRevision(input:{id:string;resourceId:string;version:number;status:string;title:string;summary:string;tags:string[];bodyKey?:string|null;coverKey?:string|null;mediaKeys?:string[];mediaMimeTypes?:string[];statisticDate?:string|null;submittedAt?:Date|null}){
    return this.prisma.learningResourceRevision.create({data:{...input,status:input.status as any,bodyKey:input.bodyKey??null,coverKey:input.coverKey??null,mediaKeys:input.mediaKeys??[],mediaMimeTypes:input.mediaMimeTypes??[],statisticDate:input.statisticDate??null,submittedAt:input.submittedAt??null}});
  }
  async updateLibraryRevision(id:string,input:Record<string,unknown>){
    const data:any={...input};
    if(data.status!==undefined)data.status=data.status as any;
    return this.prisma.learningResourceRevision.update({where:{id},data});
  }
  /** 下一个版本号。已发布稿件改版时旧版本保留，因此版本号只增不减。 */
  async nextLibraryRevisionVersion(resourceId:string){const latest=await this.prisma.learningResourceRevision.findFirst({where:{resourceId},orderBy:{version:'desc'}});return (latest?.version??0)+1;}
  async libraryFavorites(userId:string){return this.prisma.learningResourceFavorite.findMany({where:{userId},orderBy:{createdAt:'desc'}});}
  async setLibraryFavorite(resourceId:string,userId:string,favorited:boolean){
    if(favorited)return this.prisma.learningResourceFavorite.upsert({where:{resourceId_userId:{resourceId,userId}},create:{id:randomUUID(),resourceId,userId},update:{}});
    await this.prisma.learningResourceFavorite.deleteMany({where:{resourceId,userId}});
    return null;
  }
  async libraryAudit(input:{id:string;resourceId:string;revisionId?:string|null;actorId:string;actorName:string;action:string;fromStatus?:string|null;toStatus?:string|null;note?:string|null}){
    return this.prisma.learningResourceAudit.create({data:{...input,revisionId:input.revisionId??null,fromStatus:input.fromStatus??null,toStatus:input.toStatus??null,note:input.note??null}});
  }
  async libraryAuditTrail(resourceId:string){return this.prisma.learningResourceAudit.findMany({where:{resourceId},orderBy:{createdAt:'desc'},take:100});}
  async libraryCollections(where:any,options?:{take?:number;orderBy?:any}){return this.prisma.learningCollection.findMany({where,...options});}
  async libraryCollection(id:string){return this.prisma.learningCollection.findUnique({where:{id}});}
  async libraryCollectionItems(collectionId:string){return this.prisma.learningCollectionItem.findMany({where:{collectionId},orderBy:{position:'asc'}});}
  async libraryCollectionItemsForCollections(collectionIds:string[]){
    const ids=[...new Set(collectionIds)];
    return ids.length?this.prisma.learningCollectionItem.findMany({where:{collectionId:{in:ids}},orderBy:{position:'asc'}}):[];
  }
  async createLibraryCollection(input:{id:string;brandScope:string;title:string;description:string;coverKey?:string|null;createdBy:string;sort:number;resourceIds:string[]}){
    return this.prisma.$transaction(async(tx)=>{
      const collection=await tx.learningCollection.create({data:{id:input.id,brandScope:input.brandScope as any,title:input.title,description:input.description,coverKey:input.coverKey??null,createdBy:input.createdBy,sort:input.sort}});
      if(input.resourceIds.length)await tx.learningCollectionItem.createMany({data:input.resourceIds.map((resourceId,position)=>({id:randomUUID(),collectionId:collection.id,resourceId,position}))});
      return collection;
    });
  }
  async updateLibraryCollection(id:string,input:{title?:string;description?:string;coverKey?:string|null;sort?:number;resourceIds?:string[]}){
    return this.prisma.$transaction(async(tx)=>{
      const collection=await tx.learningCollection.update({where:{id},data:{...(input.title===undefined?{}:{title:input.title}),...(input.description===undefined?{}:{description:input.description}),...(input.coverKey===undefined?{}:{coverKey:input.coverKey}),...(input.sort===undefined?{}:{sort:input.sort})}});
      if(input.resourceIds){
        await tx.learningCollectionItem.deleteMany({where:{collectionId:id}});
        if(input.resourceIds.length)await tx.learningCollectionItem.createMany({data:input.resourceIds.map((resourceId,position)=>({id:randomUUID(),collectionId:id,resourceId,position}))});
      }
      return collection;
    });
  }
  async deleteLibraryCollection(id:string){return this.prisma.learningCollection.delete({where:{id}});}
  /**
   * 彻底删除稿件。版本表有外键级联，收藏表没有，必须手动清理。
   * 审计记录刻意保留：内容删除后仍需能追溯「谁在什么时候删了哪一篇」。
   */
  async deleteLibraryResource(id:string){
    return this.prisma.$transaction(async(tx)=>{
      await tx.learningResourceFavorite.deleteMany({where:{resourceId:id}});
      await tx.learningCollectionItem.deleteMany({where:{resourceId:id}});
      await tx.learningResourceRevision.deleteMany({where:{resourceId:id}});
      return tx.learningResource.delete({where:{id}});
    });
  }
  async operatingAccounts(userIds:string[]){return this.prisma.operatingAccount.findMany({where:{userId:{in:userIds}},orderBy:[{userId:'asc'},{createdAt:'asc'}]});}
  async upsertDailyReport(input:StoredDailyReport){
    const payload:any={accountCount:input.accountCount,activeAccounts:input.activeAccounts,privateMessages:input.privateMessages,accountDetails:input.accountDetails as any,evidenceUrl:input.evidenceUrl??null,evidenceNote:input.evidenceNote??null,status:input.status,reviewerId:input.reviewerId??null,reviewNote:input.reviewNote??null,reviewedAt:input.reviewedAt?new Date(input.reviewedAt):null,updatedAt:new Date(input.updatedAt)};
    const saved=await this.prisma.dailyReport.upsert({where:{date_userId:{date:input.date,userId:input.userId}},create:{id:input.id,date:input.date,userId:input.userId,...payload,createdAt:new Date(input.createdAt)},update:payload});
    const normalized={...saved,reviewedAt:saved.reviewedAt?.toISOString()??null,createdAt:saved.createdAt.toISOString(),updatedAt:saved.updatedAt.toISOString()} as StoredDailyReport;
    const index=this.data.dailyReports.findIndex((item)=>item.date===normalized.date&&item.userId===normalized.userId);
    if(index>=0)this.data.dailyReports[index]=normalized;else this.data.dailyReports.push(normalized);
    this.writeRecoveryFile();
    return clone(normalized);
  }
  async updateDailyReport(id:string,input:Partial<StoredDailyReport>){
    const data:any={...input};
    if(input.reviewedAt!==undefined)data.reviewedAt=input.reviewedAt?new Date(input.reviewedAt):null;
    if(input.createdAt!==undefined)data.createdAt=new Date(input.createdAt);
    if(input.updatedAt!==undefined)data.updatedAt=new Date(input.updatedAt);
    const saved=await this.prisma.dailyReport.update({where:{id},data});
    const normalized={...saved,reviewedAt:saved.reviewedAt?.toISOString()??null,createdAt:saved.createdAt.toISOString(),updatedAt:saved.updatedAt.toISOString()} as StoredDailyReport;
    const index=this.data.dailyReports.findIndex((item)=>item.id===id);
    if(index>=0)this.data.dailyReports[index]=normalized;
    this.writeRecoveryFile();
    return clone(normalized);
  }
  async saveOperatingAccounts(userId:string,items:Array<{id?:string;account:string;profileUrl:string;platform:string;status:string}>){
    const saved=[];
    for(const item of items){
      const existing=item.id?await this.prisma.operatingAccount.findUnique({where:{id:item.id}}):null;
      if(existing&&existing.userId!==userId)throw new Error('OUTSIDE_ACCOUNT_OWNER');
      if(existing){saved.push(await this.prisma.operatingAccount.update({where:{id:existing.id},data:{account:item.account,profileUrl:item.profileUrl,platform:item.platform,status:item.status}}));continue;}
      saved.push(await this.prisma.operatingAccount.upsert({where:{userId_account_platform:{userId,account:item.account,platform:item.platform}},create:{id:randomUUID(),userId,account:item.account,profileUrl:item.profileUrl,platform:item.platform,status:item.status},update:{profileUrl:item.profileUrl,status:item.status}}));
    }
    return saved;
  }
  async memberVacations(input:{teamId?:string;teamIds?:string[];memberIds?:string[];startDate?:string;endDate?:string}){return this.prisma.memberVacation.findMany({where:{teamId:input.teamId??(input.teamIds?{in:input.teamIds}:undefined),memberId:input.memberIds?.length?{in:input.memberIds}:undefined,startDate:input.endDate?{lte:input.endDate}:undefined,endDate:input.startDate?{gte:input.startDate}:undefined},orderBy:[{startDate:'asc'},{createdAt:'desc'}]});}
  async createMemberVacation(input:{memberId:string;teamId:string;startDate:string;endDate:string;note?:string|null;createdBy:string}){return this.prisma.memberVacation.create({data:{id:randomUUID(),...input,note:input.note??null}});}
  async deleteMemberVacation(id:string){return this.prisma.memberVacation.delete({where:{id}});}
  async managementFollowUps(input:{teamId?:string;memberId?:string;managerId?:string}){return this.prisma.managementFollowUp.findMany({where:{teamId:input.teamId,memberId:input.memberId,managerId:input.managerId},orderBy:[{status:'asc'},{dueAt:'asc'},{createdAt:'desc'}]});}
  async managementFollowUpsForTeams(teamIds:string[]){
    if(!teamIds.length)return [];
    const rows=await this.prisma.managementFollowUp.findMany({where:{teamId:{in:[...new Set(teamIds)]}},orderBy:[{status:'asc'},{dueAt:'asc'},{createdAt:'desc'}]});
    const groups=new Map<string,typeof rows>();for(const row of rows){const group=groups.get(row.teamId)??[];group.push(row);groups.set(row.teamId,group);}
    return teamIds.flatMap(teamId=>groups.get(teamId)??[]);
  }
  async managementAlertStatesForTeams(teamIds:string[]){
    return teamIds.length?this.prisma.managementAlertState.findMany({where:{teamId:{in:[...new Set(teamIds)]}}}):[];
  }
  async managementAlertRules(){return this.prisma.managementAlertRule.findMany({orderBy:[{scopeType:'asc'},{scopeId:'asc'},{dimension:'asc'}]});}
  async upsertManagementAlertRule(input:{id:string;dimension:string;scopeType:string;scopeId:string;benchmarkType:string;fixedValue:number|null;yellowRatio:number;redRatio:number;minimumSample:number;enabled:boolean;updatedBy:string}){const existing=await this.prisma.managementAlertRule.findUnique({where:{scopeId_dimension:{scopeId:input.scopeId,dimension:input.dimension}}});return this.prisma.managementAlertRule.upsert({where:{scopeId_dimension:{scopeId:input.scopeId,dimension:input.dimension}},create:input,update:{scopeType:input.scopeType,benchmarkType:input.benchmarkType,fixedValue:input.fixedValue,yellowRatio:input.yellowRatio,redRatio:input.redRatio,minimumSample:input.minimumSample,enabled:input.enabled,updatedBy:input.updatedBy,version:(existing?.version??0)+1}});}
  async managementAlertStates(teamId:string){return this.prisma.managementAlertState.findMany({where:{teamId}});}
  async upsertManagementAlertState(input:{id:string;teamId:string;memberId:string;dimension:string;status:string;disposition:string;consecutiveAbnormal:number;consecutiveRecovery:number;currentValue:number;benchmarkValue:number;reason:string;sourceDate:string;source:string;ruleVersion:number;snoozedUntil?:string|null;actionReason?:string|null;actionBy?:string|null;actionAt?:Date|null;followUpId?:string|null;firstHandledAt?:Date|null;firstAlertedAt?:Date|null;redAt?:Date|null;resolvedAt?:Date|null;alertCount?:number;handledCount?:number;redCount?:number;redResolvedCount?:number}){return this.prisma.managementAlertState.upsert({where:{memberId_dimension:{memberId:input.memberId,dimension:input.dimension}},create:input,update:{...input,id:undefined}});}
  async updateManagementAlertState(id:string,input:{disposition?:string;snoozedUntil?:string|null;actionReason?:string|null;actionBy?:string|null;actionAt?:Date|null;followUpId?:string|null;firstHandledAt?:Date|null}){const current=input.firstHandledAt?await this.prisma.managementAlertState.findUnique({where:{id}}):null;return this.prisma.managementAlertState.update({where:{id},data:{...input,handledCount:input.firstHandledAt&&!current?.firstHandledAt?{increment:1}:undefined}});}
  async handleManagementAlertState(id:string,input:{followUpId?:string|null;disposition?:string;snoozedUntil?:string|null;actionReason:string;actionBy:string}){const current=await this.prisma.managementAlertState.findUnique({where:{id}});if(!current)throw new Error('ALERT_NOT_FOUND');const first=!current.firstHandledAt;return this.prisma.managementAlertState.update({where:{id},data:{...input,actionAt:new Date(),firstHandledAt:current.firstHandledAt??new Date(),handledCount:first?{increment:1}:undefined}});}
  async createManagementFollowUp(input:{teamId:string;memberId:string;managerId:string;dimension:string;baselineValue:number;benchmarkValue:number;targetValue:number;dueAt:Date;note:string;evidenceUrl?:string|null;sourceAlertStateId?:string|null}){return this.prisma.managementFollowUp.create({data:{id:randomUUID(),...input,status:'YELLOW'}});}
  async updateManagementFollowUp(id:string,input:{status?:string;submissionStatus?:string|null;submittedAt?:Date|null;submissionNote?:string|null;submissionEvidenceUrl?:string|null;reviewedAt?:Date|null;reviewNote?:string|null;redAt?:Date|null;resolvedAt?:Date|null;targetValue?:number;dueAt?:Date;note?:string;evidenceUrl?:string|null}){return this.prisma.managementFollowUp.update({where:{id},data:input});}
  async upsertManagementAlertEvent(input:{id:string;teamId:string;memberId:string;dimension:string;sourceDate:string;level:string;managerId?:string|null;alertStateId:string;followUpId?:string|null;detectedAt?:Date;handledAt?:Date|null;redAt?:Date|null;resolvedAt?:Date|null}){return this.prisma.managementAlertEvent.upsert({where:{memberId_dimension_sourceDate:{memberId:input.memberId,dimension:input.dimension,sourceDate:input.sourceDate}},create:input,update:{level:input.level,alertStateId:input.alertStateId,followUpId:input.followUpId,handledAt:input.handledAt,redAt:input.redAt,resolvedAt:input.resolvedAt}});}
  async managementAlertEvents(input:{startDate?:string;endDate?:string;teamId?:string;managerId?:string}){return this.prisma.managementAlertEvent.findMany({where:{sourceDate:{gte:input.startDate,lte:input.endDate},teamId:input.teamId,managerId:input.managerId},orderBy:{detectedAt:'desc'}});}
  async dispatchWarningDays(sourceDate:string,teamIds:string[]):Promise<DispatchWarningDay[]>{
    if(!teamIds.length)return [];
    const days=await this.prisma.dispatchWarningDay.findMany({where:{sourceDate,teamId:{in:teamIds}}});
    return days.map(day=>({...day,rows:day.rows as DispatchWarningDay['rows']}));
  }
  async saveDispatchWarningDays(days:DispatchWarningDay[]){
    if(!days.length)return;
    await this.prisma.$transaction(days.map(day=>this.prisma.dispatchWarningDay.upsert({
      where:{sourceDate_teamId:{sourceDate:day.sourceDate,teamId:day.teamId}},
      create:day,
      update:{rows:day.rows,pendingCount:day.pendingCount,retryable:day.retryable,checkedAt:day.checkedAt},
    })));
  }
  async inspectionRun(sourceDate:string){return this.prisma.managementInspectionRun.findUnique({where:{sourceDate}});}
  async startInspection(sourceDate:string){return this.prisma.managementInspectionRun.upsert({where:{sourceDate},create:{id:`inspection-${sourceDate}`,sourceDate,status:'RUNNING'},update:{status:'RUNNING',error:null,startedAt:new Date(),completedAt:null}});}
  async finishInspection(sourceDate:string,status:string,teamCount:number,error?:string){return this.prisma.managementInspectionRun.update({where:{sourceDate},data:{status,teamCount,error:error??null,completedAt:new Date()}});}
  async createEvidenceFile(input:{id:string;ownerId:string;teamId?:string|null;originalName:string;storedName:string;mimeType:string;sizeBytes:number}){return this.prisma.evidenceFile.create({data:input});}
  async evidenceFile(id:string){return this.prisma.evidenceFile.findUnique({where:{id}});}
  async databaseHealth(){const started=Date.now();await this.prisma.$queryRaw`SELECT 1`;return {status:'HEALTHY' as const,latencyMs:Date.now()-started,counts:this.counts()};}
  private counts(){return {members:this.data.members.length,leaveRequests:this.data.leaveRequests.length,teams:this.data.teams.length,apps:this.data.apps.length,metrics:this.data.metrics.length,goals:this.data.goals.length,brandGoals:this.data.brandGoals.length,dailyGoals:this.data.dailyGoals.length,tasks:this.data.tasks.length,battleSteps:this.data.battleSteps.length,learningModules:this.data.learningModules.length,learningProgress:this.data.learningProgress.length};}

  private async loadDatabase():Promise<StoreData>{
    const [apps,tasks,teams,departments,members,leaveRequests,metrics,goals,brandGoals,dailyGoals,dailyReports,battleSteps,learningModules,learningProgress]=await Promise.all([this.prisma.registeredApp.findMany({orderBy:{sort:'asc'}}),this.prisma.task.findMany(),this.prisma.team.findMany(),this.prisma.department.findMany(),this.prisma.member.findMany(),this.prisma.leaveRequest.findMany({orderBy:{submittedAt:'desc'}}),this.prisma.metricDefinition.findMany(),this.prisma.goal.findMany(),this.prisma.brandGoal.findMany(),this.prisma.dailyGoal.findMany(),this.prisma.dailyReport.findMany(),this.prisma.battleStep.findMany({orderBy:{sort:'asc'}}),this.prisma.learningModule.findMany({orderBy:{sort:'asc'}}),this.prisma.learningProgress.findMany()]);
    return {apps:apps as unknown as StoredApp[],teams:teams as StoredTeam[],departments:departments as StoredDepartment[],members:members.map((item)=>({...item,joinedAt:item.joinedAt.toISOString(),leftAt:item.leftAt?.toISOString()??null,managerAssignedAt:item.managerAssignedAt?.toISOString()??null})) as unknown as StoredMember[],leaveRequests:leaveRequests.map((item)=>({...item,status:item.status as StoredLeaveRequest['status'],submittedAt:item.submittedAt.toISOString(),reviewedAt:item.reviewedAt?.toISOString()??null})) as StoredLeaveRequest[],metrics:metrics as StoredMetric[],goals:goals as unknown as StoredGoal[],brandGoals:brandGoals as StoredBrandGoal[],tasks:tasks.map((item)=>({...item,dueAt:item.dueAt.toISOString(),submittedAt:item.submittedAt?.toISOString(),completedAt:item.completedAt?.toISOString(),baselineAt:item.baselineAt?.toISOString()})) as StoredTask[],dailyGoals:dailyGoals.map((item)=>({...item,createdAt:item.createdAt.toISOString()})) as StoredDailyGoal[],dailyReports:dailyReports.map((item)=>({...item,reviewedAt:item.reviewedAt?.toISOString(),createdAt:item.createdAt.toISOString(),updatedAt:item.updatedAt.toISOString()})) as StoredDailyReport[],battleSteps:(battleSteps.length?battleSteps:clone(seedBattleSteps)) as StoredBattleStep[],learningModules:(learningModules.length?learningModules:clone(seedLearningModules)) as StoredLearningModule[],learningProgress:learningProgress.map((item)=>({...item,completedAt:item.completedAt.toISOString()})) as StoredLearningProgress[]};
  }
  private async persistDatabase(data:StoreData){
    await this.prisma.$transaction(async(tx)=>{
      await tx.learningProgress.deleteMany();await tx.learningModule.deleteMany();await tx.battleStep.deleteMany();await tx.dailyReport.deleteMany();await tx.dailyGoal.deleteMany();await tx.task.deleteMany();await tx.leaveRequest.deleteMany();await tx.brandGoal.deleteMany();await tx.goal.deleteMany();await tx.metricDefinition.deleteMany();await tx.registeredApp.deleteMany();await tx.member.deleteMany();await tx.team.deleteMany();await tx.department.deleteMany();
      if(data.departments.length)await tx.department.createMany({data:data.departments});
      if(data.teams.length)await tx.team.createMany({data:data.teams});
      if(data.members.length)await tx.member.createMany({data:data.members.map((item)=>({...item,joinedAt:new Date(item.joinedAt),leftAt:item.leftAt?new Date(item.leftAt):null,managerAssignedAt:item.managerAssignedAt?new Date(item.managerAssignedAt):null}))});
      if(data.leaveRequests.length)await tx.leaveRequest.createMany({data:data.leaveRequests.map((item)=>({...item,status:item.status as LeaveRequestStatus,submittedAt:new Date(item.submittedAt),reviewedAt:item.reviewedAt?new Date(item.reviewedAt):null}))});
      if(data.apps.length)await tx.registeredApp.createMany({data:data.apps.map((item)=>({...item,openMode:item.openMode as OpenMode}))});
      if(data.metrics.length)await tx.metricDefinition.createMany({data:data.metrics});
      if(data.goals.length)await tx.goal.createMany({data:data.goals.map((item)=>({...item,scope:item.scope as GoalScope}))});
      if(data.brandGoals.length)await tx.brandGoal.createMany({data:data.brandGoals});
      if(data.dailyGoals.length)await tx.dailyGoal.createMany({data:data.dailyGoals.map((item)=>({...item,createdAt:new Date(item.createdAt)}))});
      if(data.dailyReports.length)await tx.dailyReport.createMany({data:data.dailyReports.map((item)=>({...item,reviewedAt:item.reviewedAt?new Date(item.reviewedAt):null,createdAt:new Date(item.createdAt),updatedAt:new Date(item.updatedAt)}))});
      if(data.battleSteps.length)await tx.battleStep.createMany({data:data.battleSteps});
      if(data.learningModules.length)await tx.learningModule.createMany({data:data.learningModules});
      if(data.learningProgress.length)await tx.learningProgress.createMany({data:data.learningProgress.map((item)=>({...item,completedAt:new Date(item.completedAt)}))});
      if(data.tasks.length)await tx.task.createMany({data:data.tasks.map((item)=>({...item,dueAt:new Date(item.dueAt),submittedAt:item.submittedAt?new Date(item.submittedAt):null,completedAt:item.completedAt?new Date(item.completedAt):null,baselineAt:item.baselineAt?new Date(item.baselineAt):null}))});
    });
  }
  private writeRecoveryFile(){mkdirSync(dirname(this.file),{recursive:true});const temp=`${this.file}.tmp`;writeFileSync(temp,JSON.stringify(this.data,null,2),'utf8');renameSync(temp,this.file);}
  private loadFile():StoreData{
    try{const parsed=JSON.parse(readFileSync(this.file,'utf8')) as Partial<StoreData>;const seed=cloneSeed();const members=(parsed.members?.length?parsed.members:seed.members).map((member)=>{const fallback=seed.members.find((item)=>item.id===member.id);return {...member,username:member.username??fallback?.username??member.id,authSubject:member.authSubject??null,crmEmployeeId:member.crmEmployeeId??fallback?.crmEmployeeId??null,passwordHash:member.passwordHash??null,passwordSalt:member.passwordSalt??null,mustChangePassword:member.mustChangePassword??true,tokenVersion:member.tokenVersion??0,permissions:member.permissions??[],joinedAt:member.joinedAt??new Date().toISOString(),joinedAtSource:member.joinedAtSource??'MANUAL',employmentStatus:member.employmentStatus??(member.active===false?'LEFT':'IN_SERVICE'),leftAt:member.leftAt??null,managerAssignedAt:member.managerAssignedAt??(member.role==='MANAGER'?member.joinedAt??new Date().toISOString():null)};});
    const departments=parsed.departments??[];
    const teams=(parsed.teams?.length?parsed.teams:seed.teams).map(team=>{
      const brand=team.brand??'ZHENYAN';
      const departmentId=departments.find(item=>item.id===team.departmentId&&item.brand===brand)?.id??null;
      return {...team,brand,departmentId};
    });const leaveRequests=(parsed.leaveRequests??[]).map((item)=>({...item,status:item.status??'PENDING',submittedAt:item.submittedAt??new Date().toISOString(),reviewerId:item.reviewerId??null,reviewedAt:item.reviewedAt??null,reviewNote:item.reviewNote??null}));return {apps:parsed.apps?.length?parsed.apps:seed.apps,tasks:parsed.tasks??seed.tasks,teams,departments,members,leaveRequests,metrics:parsed.metrics?.length?parsed.metrics:seed.metrics,goals:parsed.goals??seed.goals,brandGoals:parsed.brandGoals??seed.brandGoals,dailyGoals:parsed.dailyGoals??seed.dailyGoals,dailyReports:parsed.dailyReports??seed.dailyReports,battleSteps:parsed.battleSteps?.length?parsed.battleSteps:seed.battleSteps,learningModules:parsed.learningModules?.length?parsed.learningModules:seed.learningModules,learningProgress:parsed.learningProgress??seed.learningProgress};}catch{return cloneSeed();}
  }
}
