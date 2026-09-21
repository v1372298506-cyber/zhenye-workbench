export type Role = 'OPERATOR' | 'MANAGER' | 'SUPER_ADMIN' | 'ZHENYAN_ADMIN' | 'YEMEI_ADMIN';
export type NewcomerStatus={isNewcomer:boolean;dayNumber:number;label:string};
export type User = { id:string; name:string; username:string; crmEmployeeId:string|null; role:Role; teamId:string|null; active:boolean; mustChangePassword:boolean;permissions:string[];joinedAt:string;joinedAtSource:'CRM'|'MANUAL';employmentStatus:'IN_SERVICE'|'LEFT';leftAt:string|null;managerAssignedAt:string|null };
export type LeaveRequest = { id:string;memberId:string;teamId:string;requestedBy:string;leaveDate:string;status:'PENDING'|'APPROVED'|'REJECTED';submittedAt:string;reviewerId:string|null;reviewedAt:string|null;reviewNote:string|null;memberName:string;memberUsername:string;requesterName:string;reviewerName:string|null };
export type MemberVacation = {id:string;memberId:string;teamId:string;startDate:string;endDate:string;note:string|null;createdBy:string;createdAt:string;memberName:string;memberUsername:string};
export type Team = { id:string; companyId:string; name:string; brand:'ZHENYAN'|'YEMEI' };
export type WorkApp = { id:string; name:string; description:string; icon:string; url:string; openMode:'EMBED'|'NEW_TAB'; roles:Role[]; teamIds:string[]; sort:number; enabled:boolean };
export type Goal = { id:string; month:string; scope:'TEAM'|'USER'; userId:string|null; teamId:string|null; metricCode:string; target:number };
export type Metric = { id:string; code:string; name:string; unit:string };
export type Summary = { month:string; source:'CRM_GATEWAY'|'CRM_MOCK'; syncStatus:'SUCCESS'|'STALE'|'MOCK'; syncedAt:string; cacheValidUntil?:string; cacheTtlSeconds?:number; values:Record<string,number>; warning?:string };
export type BrandKey = 'ALL'|'ZHENYAN'|'YEMEI';
export type BrandGoal = { id:string;month:string;brand:BrandKey;metricCode:'valid_leads'|'dispatch_customers'|'gmv';target:number };
export type BrandSummary = { brand:BrandKey;startDate:string;endDate:string;month:Summary;today:Summary;goals:BrandGoal[];completion:Record<string,number> };
export type Task = { id:string; title:string; description:string; assigneeId:string; creatorId:string; teamId:string|null; dueAt:string; requiresApproval:boolean; status:'TODO'|'SUBMITTED'|'DONE'|'REJECTED'; submittedAt?:string; completedAt?:string; followUpId?:string|null; diagnosisType?:string; baselineMetric?:string; baselineValue?:number; baselineAt?:string };
export type InterventionEffect = { taskId:string;memberId:string;memberName:string;diagnosisType:string;metric:string;baseline:number;current:number;change:number;status:'IMPROVED'|'OBSERVING'|'RETRY';completedAt:string|null };
export type TeamOverviewRow = { rank:number;teamId:string;teamName:string;managerId:string|null;managerName:string;memberCount:number;goalTarget:number;goalCompletionRate:number;totalCustomers:number;validLeads:number;dispatchCustomers:number;dealCustomers:number;gmv:number;validRate:number;dispatchRate:number;pendingTasks:number;status:'HEALTHY'|'ATTENTION'|'RISK' };
export type DailyGoal = { id:string; date:string; userId:string; target:number; creatorId:string; createdAt:string;source?:'MANUAL'|'ONBOARDING';onboardingTarget?:number;onboardingStage?:'FIRST_WEEK'|'SECOND_WEEK'|'STEADY';onboardingDay?:number };
export type DailyAccount = { id:string; account:string; profileUrl:string; platform:string; status:'NORMAL'|'ABNORMAL'; privateMessages:number; contentCount?:number|null };
export type DailyReport = { id:string; date:string; userId:string; memberName?:string; accountCount:number; activeAccounts:number; privateMessages:number; accountDetails?:DailyAccount[]; evidenceUrl?:string|null; evidenceNote?:string|null; status:'PENDING'|'APPROVED'|'NEEDS补充'; reviewerId?:string|null; reviewNote?:string|null; reviewedAt?:string|null; crmBound?:boolean;crmWarning?:string|null;crmLeads?:number|null; qualityRate?:number|null; createdAt:string; updatedAt:string };
export type TodayData = { date:string; personal:Summary; team?:Summary; benchmark?:{memberCount:number;values:Record<string,number>} };
export type DeepDiveProject = {id:string;name:string;dispatch_customers:number;share:number;deal_customers:number;deal_orders:number;gmv:number;focus?:'MAJOR'|'REGENERATIVE';children?:DeepDiveProject[]};
export type DeepDive = { deal_orders:number; deal_customers:number; gmv:number; average_order_value:number; new_customer_dispatch_customers:number; dispatch_projects:DeepDiveProject[]; deal_projects:Array<{name:string;deal_orders:number;deal_customers:number;gmv:number}> };
export type TeamRankingRow = { rank:number; memberId:string; name:string; role:Role; newcomer:NewcomerStatus; target:number; completionRate:number; totalCustomers:number; validLeads:number; dispatchCustomers:number; dealCustomers:number; gmv:number; syncStatus:Summary['syncStatus']; warning?:string };
export type TeamRanking = { date:string; teamId:string|null; rows:TeamRankingRow[] };
export type FollowUpDimension = 'ACCOUNT_COUNT'|'PRIVATE_MESSAGES'|'SPEECH_QUALITY';
export type ManagementFollowUp = { id:string;teamId:string;memberId:string;managerId:string;dimension:FollowUpDimension;baselineValue:number;benchmarkValue:number;targetValue:number;dueAt:string;note:string;evidenceUrl:string|null;sourceAlertStateId:string|null;status:'YELLOW'|'RED'|'GREEN';submissionStatus:'PENDING'|'APPROVED'|'REJECTED'|'AUTO_APPROVED'|null;submittedAt:string|null;submissionNote:string|null;submissionEvidenceUrl:string|null;reviewedAt:string|null;reviewNote:string|null;redAt:string|null;resolvedAt:string|null;createdAt:string;updatedAt:string };
export type FollowUpCenter = { metrics:{total:number;yellow:number;red:number;green:number;detected:number;handled:number;responseRate:number;onTimeResolutionRate:number;redEliminationRate:number;averageResolutionHours:number};rows:Array<ManagementFollowUp&{memberName:string;managerName:string;teamName:string;tasks:Task[]}> };
export type ManagerManagementRanking = {teamId:string;teamName:string;managerId:string|null;managerName:string;managerAssignedAt:string|null;effectiveStart:string;endDate:string;detected:number;responseRate:number;redEliminationRate:number;onTimeResolutionRate:number;averageResolutionHours:number;currentRed:number;sampleLevel:'LOW'|'LIMITED'|'SUFFICIENT'};
export type ManagerManagementRankingResult = {startDate:string;endDate:string;rows:ManagerManagementRanking[]};
export type ManagementAlertRule = { id:string;dimension:FollowUpDimension;scopeType:'GLOBAL'|'BRAND'|'TEAM';scopeId:string;benchmarkType:'TEAM_AVERAGE'|'BRAND_AVERAGE'|'FIXED';fixedValue:number|null;yellowRatio:number;redRatio:number;minimumSample:number;enabled:boolean;version:number;updatedBy:string;updatedAt:string };
export type OperatingBenchmark={memberCount:number;accountAverage:number;privateMessageAverage:number;customerAverage:number;conversionRate:number};
export type ManagerDashboardRow = { memberId:string;name:string;accountCount:number;privateMessages:number;totalCustomers:number;validLeads:number;dispatchCustomers:number;dailyLeadTarget:number;conversionRate:number;daysInRole:number;newcomer:NewcomerStatus;tenureStage:string;tenureBenchmark:OperatingBenchmark;light:'GREEN'|'YELLOW'|'RED'|'GRAY';dataStatus:'COMPLETE'|'MISSING_REPORT'|'INSUFFICIENT_SAMPLE'|'ON_LEAVE';onLeave?:boolean;vacationNote?:string|null;crmBound:boolean;crmReadable:boolean;crmWarning?:string|null;alerts:Array<{dimension:FollowUpDimension;label:string;currentValue:number;benchmarkValue:number;suggestedTarget:number;level:'OBSERVING'|'YELLOW'|'RED'|'RECOVERING';ruleVersion:number;reason:string;sourceDate:string;source:string;alertStateId:string;consecutiveAbnormal:number;consecutiveRecovery:number;disposition:'ACTIVE'|'IGNORED'|'SNOOZED'}>;followUps:ManagementFollowUp[];speechQuality:'ABOVE_AVERAGE'|'BELOW_AVERAGE'|'NO_DATA';reportUpdatedAt:string|null;reportStatus:DailyReport['status']|null;syncStatus:Summary['syncStatus'] };
export type ManagerDashboard = { date:string;teamId:string|null;benchmarks:{accountAverage:number;privateMessageAverage:number;teamAverageConversion:number};brandBenchmarks?:OperatingBenchmark&{brand:'ZHENYAN'|'YEMEI'};tenureBenchmarks:Record<string,OperatingBenchmark>;teamAverageConversion:number;rows:ManagerDashboardRow[] };
export type YesterdayLeadCompletion = {date:string;defaultTarget:number;cachedAt:string;cacheValidUntil:string;syncStatus:'SUCCESS'|'STALE';summary:{memberCount:number;completed:number;notRequired:number;onLeave:number;belowTarget:number;unavailable:number;consecutive2:number;consecutive3:number;consecutive4:number};rows:Array<{memberId:string;name:string;username:string;newcomer:NewcomerStatus;target:number;onboardingStage:'FIRST_WEEK'|'SECOND_WEEK'|'STEADY';validLeads:number|null;onLeave?:boolean;status:'COMPLETED'|'NOT_REQUIRED'|'ON_LEAVE'|'BELOW_TARGET'|'UNAVAILABLE';missing:number|null;consecutiveMissedDays:number|null;history:Array<{date:string;target:number;onboardingStage:'FIRST_WEEK'|'SECOND_WEEK'|'STEADY';validLeads:number|null;reliable:boolean;onLeave?:boolean;status:'COMPLETED'|'NOT_REQUIRED'|'ON_LEAVE'|'BELOW_TARGET'|'UNAVAILABLE';warning:string|null}>}>};
export type AdminYesterdayBriefing = {brand:'ALL'|'ZHENYAN'|'YEMEI';label:string;date:string;syncStatus:Summary['syncStatus'];syncedAt:string;cacheValidUntil:string;warning:string|null;summary:{memberCount:number;targetMemberCount:number;noRequirement:number;onLeave:number;unbound:number;dailyLeadTarget:number;validLeads:number|null;totalCustomers:number|null;dispatchCustomers:number|null;gmv:number|null}};
export type TeamPerformance = { month:string; stages:Array<{key:string;name:string;value:number;rate:number}>; comparison:Array<{key:string;current:number;previous:number;changeRate:number}>; trend:Array<{month:string;validLeads:number;dispatchCustomers:number;dealCustomers:number;gmv:number}>; alerts:Array<{level:'HIGH'|'MEDIUM';title:string;detail:string}>; syncStatus:Summary['syncStatus']; syncedAt:string };
export type AuditLog = { id:string; actorId:string; actorName:string; action:string; resource:string; resourceId:string|null; details?:Record<string,unknown>; createdAt:string };
export type OperationsStatus = { checkedAt:string; services:{api:{status:string};database:{status:string;latencyMs:number;counts:Record<string,number>};crm:{status:string;latencyMs:number;checkedAt:string}}; backup:null|{status:string;checkedAt:string;backup?:string;sizeBytes?:number;retentionDays?:number;message?:string}; monitor:null|{status:string;checkedAt:string;services?:Record<string,string>}; auditLogs:AuditLog[] };
export type RecentDeal = { id:string; amount:number; createdAt:string; dealDate:string; organization:string; projects:string; cycleDays:number };
export type BattleStep = { id:string; title:string; description:string; completionType:'DAILY_GOAL'|'METRIC'|'TASKS_CLOSED'; metricCode:string|null; threshold:number; actionType:'APP'|'TASKS'|'NONE'; appId:string|null; teamIds:string[]; sort:number; enabled:boolean };
export type LearningSubmission = { id:string;userId:string;moduleId:string;teamId:string;answer:string;status:'SUBMITTED'|'APPROVED'|'REJECTED';reviewerId:string|null;feedback:string|null;submittedAt:string;reviewedAt:string|null };
export type LearningModule = { id:string; stage:string; title:string; description:string; content:string; appId:string|null; teamIds:string[]; sort:number; enabled:boolean; assessmentType:'SELF'|'REVIEW';passStandard:string;completedAt?:string|null;submission?:LearningSubmission|null };
export type EffectivenessMember = { memberId:string;name:string;joinedAt:string;daysInRole:number;newcomer:NewcomerStatus;stage:string;status:'AVERAGE_REACHED'|'NEAR_AVERAGE'|'BELOW_AVERAGE';averageScore:number;learningRate:number;openTasks:number;firstReachedAt:string|null;daysToAverage:number|null;consecutiveBelowDays:number;syncStatus:'SUCCESS'|'STALE';values:{validLeads:number;dispatchCustomers:number;gmv:number};today:{validLeads:number;dispatchCustomers:number;gmv:number};trend:Array<{date:string;averageScore:number;status:string;validLeads:number;dispatchCustomers:number;gmv:number}> };
export type EffectivenessTeam = { teamId:string;teamName:string;managerId:string|null;managerName:string;benchmarks:{validLeads:number;dispatchCustomers:number;gmv:number};memberCount:number;newcomerCount:number;reachedCount:number;atRiskCount:number;management:{score:number;goalCoverage:number;interventionCoverage:number;taskClosure:number};trend:Array<{date:string;managementScore:number;goalCoverage:number;interventionCoverage:number;taskClosure:number}>;members:EffectivenessMember[] };
export type Effectiveness = { month:string;date:string;snapshotSaved:boolean;teams:EffectivenessTeam[] };
export type ManagementReview = { id:string;date:string;managerId:string;teamId:string;issueSummary:string;actions:string;followUpMemberIds:string[];tomorrowPlan:string;submittedAt:string;updatedAt:string };
export type LibraryBrandScope = 'ZHENYAN'|'YEMEI'|'SHARED';
export type LibraryStatus = 'DRAFT'|'PENDING_REVIEW'|'CHANGES_REQUESTED'|'PUBLISHED'|'ARCHIVED';
export type LibraryCategory = 'PRIVATE_MESSAGE'|'CONTENT_SHARING'|'DAILY_LEAD_TOP'|'CONSULTATION_FEEDBACK';
export type LibraryForm = 'TEXT'|'IMAGE_TEXT'|'VIDEO';
/** 列表与详情共用的稿件字段。服务端不下发 object key 与正文。 */
export type LibraryResource = { id:string;brandScope:LibraryBrandScope;status:LibraryStatus;category:LibraryCategory;form:LibraryForm;title:string;summary:string;tags:string[];publishedAt:string|null;updatedAt:string;authorId:string;statisticDate:string|null;reviewNote:string|null;hasCover:boolean;favorited:boolean;revisionVersion:number|null };
export type LibraryMediaItem = { index:number;url:string|null;mimeType:string|null };
/** 详情额外带回按权限签发的短期读取地址；无权读取的字段为 null。 */
export type LibraryResourceDetail = LibraryResource & { bodyUrl:string|null;coverUrl:string|null;media:LibraryMediaItem[];isAuthor:boolean;canEdit:boolean;canReview:boolean;canArchive:boolean;canProposeShared:boolean;canPromoteShared:boolean;canHardDelete:boolean;sensitiveHints:string[] };
export type LibraryOptions = { categories:Array<{code:LibraryCategory;label:string}>;forms:Array<{code:LibraryForm;label:string}>;scopes:Array<{code:LibraryBrandScope;label:string}>;writableScopes:Array<{code:LibraryBrandScope;label:string}>;writableScope:LibraryBrandScope|null;choosesBrandScope:boolean;publishesDirectly:boolean;limits:{maxImages:number;maxImageBytes:number;maxVideos:number;maxVideoBytes:number;maxTextChars:number};canReview:boolean;canManageCollections:boolean };
export type LibraryCollection = { id:string;brandScope:LibraryBrandScope;title:string;description:string;itemCount:number;coverUrl:string|null;sort:number;updatedAt:string;createdAt:string };
export type LibraryCollectionListResult = { items:LibraryCollection[] };
export type LibraryUploadTicket = { objectKey:string;uploadUrl:string;method:'PUT';headers:Record<string,string>;expiresAt:string };
export type LibraryListResult = { items:LibraryResource[];total:number };
export type LibraryReviewQueues = Record<'PENDING_REVIEW'|'CHANGES_REQUESTED'|'PUBLISHED'|'ARCHIVED',LibraryResource[]>;
export type LibraryAuditEntry = { id:string;resourceId:string;revisionId:string|null;actorId:string;actorName:string;action:string;fromStatus:string|null;toStatus:string|null;note:string|null;createdAt:string };

/* ── 成交预估 V2（/api/sales-forecast/*，规格 docs/sales-forecast-v2.md） ────
 * 字段名与 apps/api/src/sales-forecast/api.ts + forecast-view.ts 一一对应。
 * 约定：金额单位为元；「算不出」一律是 null 而不是 0——0 会被读成「预估为零」，
 * 与「没有依据」是完全不同的结论，页面必须区别对待。
 */

export type ForecastBrand = 'ZHENYAN'|'YEMEI';
export type ForecastScopeLevel = 'SELF'|'TEAM'|'BRAND'|'SELECTED_BRAND';
export type ForecastSnapshotStatus = 'SUCCESS'|'FAILED'|'MISSING';
export type ForecastConfidenceLevel = 'RELIABLE'|'DIRECTIONAL'|'INSUFFICIENT';
/** 参数实际取自哪一层；null 表示三层样本都不达标，该项目不给金额。 */
export type ForecastParamSource = 'PERSONAL'|'TOP10_POOL'|'BRAND';
export type ForecastParentGroup = '三大项'|'微整注射'|'其他';

export type ForecastBrandOption = { brand:ForecastBrand;label:string;current:boolean };
export type ForecastParamCoverage = { projects:number;lag1:{usableProjects:number;usableCustomers:number;totalCustomers:number};lag2:{usableProjects:number;usableCustomers:number;totalCustomers:number} };
export type ForecastMaturity = { lag1:{month:string;mature:boolean};lag2:{month:string;mature:boolean} };

/** 快照与模型状态：没有成功快照时 available=false，页面显示不可用而不是 0。 */
export type ForecastModelState = {
  status:ForecastSnapshotStatus;
  available:boolean;
  stale:boolean;
  reason:string;
  error:string|null;
  modelVersion:string|null;
  baseMonth:string;
  requestedBaseMonth:string|null;
  baseMonthSource:'REQUESTED'|'LATEST_AVAILABLE'|'NONE';
  dataCutoffMonth:string;
  generatedAt:string|null;
  durationMs:number|null;
  latestAttempt:{baseMonth:string|null;status:string|null};
  availableMonths:Array<{baseMonth:string;status:string;modelVersion:string;dataCutoffMonth:string;generatedAt:string|null;error:string|null}>;
  maturity:ForecastMaturity|null;
  paramCoverage:ForecastParamCoverage|null;
  warnings:string[];
};

/** 目标：正式目标来自目标管理；试算目标只用于本次比较，不写回。任一月为 null 时不给覆盖率。 */
export type ForecastTargetView = { month1:number|null;month2:number|null;source:string;sourceLabel:string;note:string };

export type ForecastScope = { level:ForecastScopeLevel;teamId:string|null;teamName:string|null;detailTeamIds:string[] };
export type ForecastContextScope = ForecastScope & { teamIds:string[];visibleTeamCount:number;visibleMemberCount:number;dataLevel:'BRAND';dataLevelNote:string };

export type ForecastStructureRow = { project:string;parentGroup:ForecastParentGroup;dispatchCustomers:number;share:number };
export type ForecastStructure = { totalCustomers:number;rows:ForecastStructureRow[];parentGroups:Array<{group:ForecastParentGroup;dispatchCustomers:number;share:number}>;unlabeled:ForecastStructureRow|null };

/** 单项目单 lag 的参数：usable=false 时四个参数都是 null，页面要显示 note 里的原因与样本量。 */
export type ForecastLineParams = { firstRate:number|null;firstTicket:number|null;repeatRate:number|null;repeatTicket:number|null;usable:boolean;note:string;matureCustomers:number;firstCustomers:number };
export type ForecastLineLag = { month:string;params:ForecastLineParams;forecast:{firstAmount:number|null;repeatAmount:number|null;totalAmount:number|null;incomplete:boolean} };
/** baselineCustomers 是快照里的原始人数，dispatchCustomers 是试算后的人数。 */
export type ForecastProjectLine = ForecastStructureRow & { baselineCustomers:number;lag1:ForecastLineLag;lag2:ForecastLineLag };
export type ForecastExcludedProject = { project:string;dispatchCustomers:number };
export type ForecastLagTotal = { month:string;firstAmount:number|null;repeatAmount:number|null;totalAmount:number|null;complete:boolean;excludedProjects:ForecastExcludedProject[];excludedCustomers:number };
export type ForecastCombined = { firstAmount:number|null;repeatAmount:number|null;totalAmount:number|null;complete:boolean };

/** 当前结构客观预估。combined 是第 1、2 月之和（两月首次成交互不重叠，可直接相加）。 */
export type ForecastCurrentView = {
  months:{lag1:string;lag2:string};
  structure:ForecastStructure;
  lines:ForecastProjectLine[];
  lag1:ForecastLagTotal;
  lag2:ForecastLagTotal;
  combined:ForecastCombined;
  /** true 表示本次用了页面传入的项目人数试算（模拟数据，不写回 CRM）。 */
  overridden:boolean;
  notes:string[];
};

export type ForecastSprintProjectRow = { project:string;parentGroup:ForecastParentGroup;share:number;simulatedCustomers:number;firstAmount:number|null;repeatAmount:number|null;totalAmount:number|null;source:ForecastParamSource|null;sourceLabel:string;note:string };
export type ForecastSprintLag = { month:string;projects:ForecastSprintProjectRow[];firstAmount:number|null;repeatAmount:number|null;totalAmount:number|null;complete:boolean;excludedProjects:ForecastExcludedProject[];excludedCustomers:number };
export type ForecastSprintView = {
  channel:{channelId:string;channelName:string;rank:number;dealAmount:number;periodDealAmount:number;dispatchCustomers:number};
  months:{lag1:string;lag2:string};
  baselineCustomers:number;
  lag1:ForecastSprintLag;
  lag2:ForecastSprintLag;
  combined:ForecastCombined;
  sources:{counts:Record<string,number>;personalShare:number|null;fallbackShare:number|null;unresolvedShare:number|null};
  notes:string[];
};

/** 目标缺口：两个月合计只对比两个月目标之和（targetGap 的签名保证）。 */
export type ForecastGapTier = { amount:number|null;target:number;gap:number|null;coverage:number|null };
export type ForecastCoverageTier = { month1:ForecastGapTier;month2:ForecastGapTier;combined:ForecastGapTier };
export type ForecastCoverage = {
  total:{formal:ForecastCoverageTier|null;trial:ForecastCoverageTier|null};
  firstOnly:{formal:ForecastCoverageTier|null;trial:ForecastCoverageTier|null};
  sprint:{formal:ForecastCoverageTier|null;trial:ForecastCoverageTier|null}|null;
};

/** 可信度：level 决定金额怎么显示；provisional=true 表示回测还没生成，等级只是代码判定。 */
export type ForecastConfidence = { level:ForecastConfidenceLevel;reason:string;fromTypeSafe:boolean;label:string;provisional:boolean;note:string };

export type ForecastPoolBand = { band:string;label:string;customers:number;unconvertedCustomers:number;unconvertedEstimated:boolean;rate:number|null;ticket:number|null;matureCustomers:number;estimate:number|null;awaitingParams:boolean };
/** 2×2 决策象限：主力 / 值得验证 / 基本面 / 优化空间。分界线由服务端判定，页面不自己算。 */
export type ForecastQuadrant = 'CORE'|'VERIFY'|'BASE'|'TRIM';
export type ForecastLifetimeRow = { project:string;parentGroup:ForecastParentGroup;customers:number;share:number;converted:number;conversionRate:number|null;amount:number;perCapita:number;quadrant:ForecastQuadrant };
/**
 * 全周期项目产值。与 `ForecastSimulation` 的按月预估是**两套口径**：
 * 这里不拆 lag、含第 3 个月及以后、含复购，因此 perCapita 不能与「成交率 × 客单价」互相换算。
 */
export type ForecastLifetime = { totalCustomers:number;totalAmount:number;averagePerCapita:number|null;medianShare:number|null;rows:ForecastLifetimeRow[] };
export type ForecastPool = { totalCustomers:number;pendingCustomers:number;amountBaseEstimated:boolean;bands:ForecastPoolBand[];estimate:number|null;complete:boolean;unresolvedBands:string[];note:string };

export type ForecastContext = {
  brand:ForecastBrand;
  brandLabel:string;
  brandSource:string;
  brandOptions:{options:ForecastBrandOption[];requiresExplicitBrand:boolean};
  baseMonth:string;
  defaultBaseMonth:string;
  baseMonthSource:'REQUESTED'|'LATEST_AVAILABLE'|'NONE';
  scope:ForecastContextScope;
  model:ForecastModelState;
  targets:{months:{lag1:string;lag2:string};formal:ForecastTargetView};
  /** 没有可用快照时为 null，页面显示不可用而不是 0。 */
  structure:ForecastStructure|null;
  pool:ForecastPool|null;
  /** 全周期项目产值，供项目试算器使用。快照里没有这段时为 null。 */
  lifetime:ForecastLifetime|null;
  notes:string[];
};

export type ForecastChannelProjectRow = { project:string;parentGroup:ForecastParentGroup;dispatchCustomers:number;share:number };
export type ForecastChannelParamSummary = { lag1:{projects:number;usable:number;unresolved:number};lag2:{projects:number;usable:number;unresolved:number};label:string;note:string };
export type ForecastChannel = { channelId:string;channelName:string;rank:number;dealAmount:number;periodDealAmount:number;dispatchCustomers:number;projects:ForecastChannelProjectRow[];paramSources:ForecastChannelParamSummary };
export type ForecastCityRow = { city:string;dispatchCustomers:number;share:number;topProjects:string[] };

export type ForecastTemplates = {
  brand:ForecastBrand;
  brandLabel:string;
  baseMonth:string;
  model:{status:ForecastSnapshotStatus;stale:boolean;modelVersion:string|null;dataCutoffMonth:string;generatedAt:string|null};
  available:boolean;
  reason:string;
  channels:ForecastChannel[];
  cities:ForecastCityRow[];
  notes:string[];
};

export type ForecastSimulation = {
  brand:ForecastBrand;
  brandLabel:string;
  baseMonth:string;
  months:{lag1:string;lag2:string};
  scope:ForecastScope;
  model:ForecastModelState;
  current:ForecastCurrentView;
  /** 未选渠道或渠道不在快照里时为 null。 */
  channel:ForecastSprintView|null;
  targets:{formal:ForecastTargetView;trial:ForecastTargetView|null;note:string};
  coverage:ForecastCoverage;
  confidence:ForecastConfidence;
  notes:string[];
};

/** 滚动回测：没有记录时 available=false 且不返回 0（0 会被读成「误差为零」）。 */
export type ForecastBacktestLag = { lag:number;samples:number;wape:number|null;amountBias:number|null;baselineWape:number|null;comparedRows:number;modelBetterRows:number;modelWorseRows:number;beatsBaseline:boolean|null };
export type ForecastAccuracy = {
  brand:ForecastBrand;
  brandLabel:string;
  modelVersion:string|null;
  available:boolean;
  reason:string;
  modelVersions:string[];
  rows:Array<{asOfMonth:string;targetMonth:string;lag:number;wape:number|null;amountBias:number|null;samples:number;baselineWape:number|null}>;
  byLag:ForecastBacktestLag[];
  overall:{samples:number;asOfMonths:string[];wape:number|null;amountBias:number|null;baselineWape:number|null;beatsBaseline:boolean}|null;
  confidence:ForecastConfidence;
  notes:string[];
};

/** 团队视角：只有本团队给明细，其他同品牌团队只给聚合；没有独立快照时为 null（不拆算品牌数字）。 */
export type ForecastTeamForecast = { baseMonth:string;dataCutoffMonth:string;generatedAt:string;stale:boolean;dispatchCustomers:number;months:{lag1:string;lag2:string};lag1TotalAmount:number|null;lag2TotalAmount:number|null;lag1FirstAmount:number|null;lag2FirstAmount:number|null;paramCoverage:ForecastParamCoverage;warnings:string[] };
export type ForecastTeamRow = { teamId:string;teamName:string;isOwnTeam:boolean;teamBrand:ForecastBrand;memberCount:number;canSeeMemberDetail:boolean;canSeeAggregate:boolean;target:ForecastTargetView|null;forecast:ForecastTeamForecast|null;forecastUnavailableReason:string };
export type ForecastTeamComparison = {
  available:boolean;
  brand:ForecastBrand;
  brandAggregate:{baseMonth:string;dataCutoffMonth:string;dispatchCustomers:number;lag1TotalAmount:number|null;lag2TotalAmount:number|null;lag1Month:string;lag2Month:string}|null;
  teams:ForecastTeamRow[];
  note:string;
  months:{lag1:string;lag2:string};
  model:{status:ForecastSnapshotStatus;stale:boolean;modelVersion:string|null;generatedAt:string|null};
};
