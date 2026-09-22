/**
 * 接口返回体的纯组装层（规格 7、9）。
 *
 * 控制器只做三件事：解析账号与品牌、读快照、把结果交给这里的函数。
 * 所有金额、占比、缺口与可信度都在这里算，因此全部可以脱离数据库与 HTTP 单独测试——
 * 这一层出错的代价是页面显示一个看起来正常但错误的数字，必须有测试钉住。
 *
 * 三条贯穿的原则：
 * 1. **算不出就是 null**，不是 0：0 会被页面当成「预估为零」而不是「没有依据」；
 * 2. **每个数字都带来源**：参数层级、样本量、缺失原因都要能说明；
 * 3. **不做等比拆分**：品牌级快照不能被拆成团队数字，宁可说不可用。
 */

import { parentGroupOf } from './attribution';
import type { ParentGroup } from './attribution';
import { resolveConfidence } from './backtest';
import type { BacktestSummary, ConfidenceResult } from './backtest';
import { isQueueMature, shiftMonth } from './cohort';
import { projectParamSourceLabels, summarizeProjectSources } from './fallback';
import type { ProjectParamSource } from './fallback';
import { projectForecast, sprintForecast, summarizeForecast, targetGap } from './formula';
import type { ProjectParams } from './formula';
import type { ChannelsResponse } from './gateway-client';
import type { CoverageSnapshot, LagParams, PoolSnapshot, ProjectSnapshot, SnapshotPayload } from './snapshot';
import type { ForecastBrand, ForecastScope, ScopeActor, ScopeTeam } from './scope';

/* ── 快照文档 ──────────────────────────────────────────────────────────── */

export type ChannelProjectRow = { project: string; parentGroup: ParentGroup; dispatchCustomers: number; share: number };

export type ChannelRow = {
  channelId: string;
  channelName: string;
  rank: number;
  dealAmount: number;
  periodDealAmount: number;
  dispatchCustomers: number;
  projects: ChannelProjectRow[];
};

/**
 * 快照文档 = 生成器写入的 payload + 渠道榜（模板块）。
 * 渠道结构与成交参数同源同月，跟着快照一起固化，页面就不必在请求时回查网关。
 */
export type SnapshotDocument = SnapshotPayload & { channels?: ChannelRow[] };

const number = (value: unknown): number => (Number.isFinite(Number(value)) ? Number(value) : 0);

export const channelRowsFrom = (channels: ChannelsResponse['channels']): ChannelRow[] =>
  (Array.isArray(channels) ? channels : []).map((item) => ({
    channelId: String(item.channel_id),
    channelName: String(item.channel_name ?? ''),
    rank: number(item.rank),
    dealAmount: number(item.deal_amount),
    periodDealAmount: number(item.period_deal_amount),
    dispatchCustomers: number(item.dispatch_customers),
    projects: (Array.isArray(item.projects) ? item.projects : []).map((project) => ({
      project: String(project.project),
      parentGroup: parentGroupOf(String(project.project)),
      dispatchCustomers: number(project.dispatch_customers),
      share: number(project.share),
    })),
  }));

/** 读到的 payload 不保证结构完整（可能是旧版本或被手工改过），缺什么就补成空而不是抛异常。 */
/**
 * 把数据库里的 payload 还原成快照文档。
 *
 * 这是一份**白名单**：只拷贝这里显式列出的字段。往 `SnapshotPayload` 里加了新字段
 * 却忘了加到这里，表现是「数据明明写进了库、页面却说没有」——上游生成、写入、
 * 校验全部通过，只有读取这一环把它丢掉，排查时最容易怀疑错方向。
 * 2026-09-22 的 lifetime 就踩过这个坑。
 */
export const asSnapshotDocument = (payload: unknown): SnapshotDocument => {
  const raw = (payload ?? {}) as Partial<SnapshotDocument>;
  const pool = raw.pool as PoolSnapshot | undefined;
  return {
    brand: String(raw.brand ?? ''),
    baseMonth: String(raw.baseMonth ?? ''),
    dataCutoffMonth: String(raw.dataCutoffMonth ?? ''),
    modelVersion: String(raw.modelVersion ?? ''),
    projects: Array.isArray(raw.projects) ? raw.projects : [],
    pool: pool && Array.isArray(pool.bands) ? pool : { bands: [], totalCustomers: 0, unresolvedBands: [] },
    cities: Array.isArray(raw.cities) ? raw.cities : [],
    channels: Array.isArray(raw.channels) ? raw.channels : undefined,
    warnings: Array.isArray(raw.warnings) ? raw.warnings : [],
    // 全周期项目产值。缺字段和空数组都按「没有」处理，由页面显示不可用而不是 0。
    lifetime: Array.isArray(raw.lifetime) ? raw.lifetime : undefined,
  };
};

/* ── 快照的预测对象 ────────────────────────────────────────────────────── */

/**
 * 快照的预测对象。规格第 1 节要求「组员只看本人、组长看本团队及成员」，
 * 因此同一个品牌、同一个基准月会分别存品牌级、团队级与成员级快照——
 * 三种对象必须各自生成，品牌平均不是某个团队的真实水平，等比拆分等于编造。
 *
 * 品牌级的 targetId 用**空串**而不是 null：唯一键要生效，NULL 在唯一索引里不参与去重，
 * 同一品牌同一月会插出多行来。
 */
export type SnapshotTargetType = 'BRAND' | 'TEAM' | 'MEMBER';
export type SnapshotTarget = { targetType: SnapshotTargetType; targetId: string };

export const BRAND_TARGET: SnapshotTarget = { targetType: 'BRAND', targetId: '' };

export const teamTarget = (teamId: string): SnapshotTarget => ({ targetType: 'TEAM', targetId: String(teamId) });
export const memberTarget = (memberId: string): SnapshotTarget => ({ targetType: 'MEMBER', targetId: String(memberId) });

/** 写进 where / create 的对象维度字段。 */
export const targetKeyOf = (target: SnapshotTarget = BRAND_TARGET) => ({ targetType: target.targetType, targetId: target.targetId });

/** 同一批行里每个对象各取最新的一条（读团队/成员快照时用，避免逐对象查一次库）。 */
export const latestPerTarget = <T extends { targetType: string; targetId: string; generatedAt: Date | string }>(rows: T[]): Map<string, T> => {
  const latest = new Map<string, T>();
  for (const row of rows) {
    const key = `${row.targetType}:${row.targetId}`;
    const current = latest.get(key);
    if (!current || new Date(row.generatedAt).getTime() > new Date(current.generatedAt).getTime()) latest.set(key, row);
  }
  return latest;
};

/* ── 预测月与成熟度 ────────────────────────────────────────────────────── */

export const predictionMonthsOf = (baseMonth: string) => ({ lag1: shiftMonth(baseMonth, 1), lag2: shiftMonth(baseMonth, 2) });

/** 第 N 月队列是否已完整走完。未成熟时该 lag 的参数不可用，页面必须说明而不是显示 0。 */
export const lagMaturityOf = (baseMonth: string, dataCutoffMonth: string) => ({
  lag1: { month: shiftMonth(baseMonth, 1), mature: isQueueMature(baseMonth, 1, dataCutoffMonth) },
  lag2: { month: shiftMonth(baseMonth, 2), mature: isQueueMature(baseMonth, 2, dataCutoffMonth) },
});

/**
 * 覆盖率：这次预测算进去了多少派单量 / 多少个项目。
 * 没有它，覆盖缺口会被读成模型误差——回测说 WAPE 38%，其实是有四成派单量没算。
 * `snapshot` 是快照里存的那份（含网关的前置计数），下面三个数是按已解析参数重算的。
 */
export type ParamCoverage = {
  projects: number;
  lag1: { usableProjects: number; usableCustomers: number; totalCustomers: number; share: number };
  lag2: { usableProjects: number; usableCustomers: number; totalCustomers: number; share: number };
  /** 用了品牌整体参数的项目数（这些项目的数字不代表该项目自身水平）。 */
  projectsUsingBrandPool: { lag1: number; lag2: number };
  /** 快照里存的覆盖率明细（网关计数 + 回退项目数）；旧快照没有这一项时为 null。 */
  snapshot: CoverageSnapshot | null;
};

export const paramCoverageOf = (document: SnapshotDocument): ParamCoverage => {
  const totalCustomers = document.projects.reduce((sum, item) => sum + item.dispatchCustomers, 0);
  const coverage = (lag: 'lag1' | 'lag2') => {
    const usable = document.projects.filter((item) => item[lag].usable);
    const usableCustomers = usable.reduce((sum, item) => sum + item.dispatchCustomers, 0);
    return { usableProjects: usable.length, usableCustomers, totalCustomers, share: totalCustomers ? usableCustomers / totalCustomers : 0 };
  };
  return {
    projects: document.projects.length,
    lag1: coverage('lag1'),
    lag2: coverage('lag2'),
    projectsUsingBrandPool: {
      lag1: document.projects.filter((item) => item.lag1.source === 'BRAND_POOL').length,
      lag2: document.projects.filter((item) => item.lag2.source === 'BRAND_POOL').length,
    },
    snapshot: document.coverage ?? null,
  };
};

/* ── 当前项目结构 ──────────────────────────────────────────────────────── */

export type StructureRow = { project: string; parentGroup: ParentGroup; dispatchCustomers: number; share: number };

const PARENT_GROUPS: ParentGroup[] = ['三大项', '微整注射', '其他'];

/**
 * 父类归并（规格 3.2 第一层）。这里按**派单客户数**归并而不是按项目条数，
 * 否则一个项目数多的父类会因为项目多而排到前面，与业务含义不符。
 */
export const parentGroupTotals = (rows: StructureRow[]) => {
  const total = rows.reduce((sum, row) => sum + row.dispatchCustomers, 0);
  return PARENT_GROUPS
    .map((group) => {
      const dispatchCustomers = rows.filter((row) => row.parentGroup === group).reduce((sum, row) => sum + row.dispatchCustomers, 0);
      return { group, dispatchCustomers, share: total ? dispatchCustomers / total : 0 };
    })
    .sort((a, b) => b.dispatchCustomers - a.dispatchCustomers);
};

export const structureView = (document: SnapshotDocument) => {
  const totalCustomers = document.projects.reduce((sum, item) => sum + item.dispatchCustomers, 0);
  const rows: StructureRow[] = document.projects
    .map((item) => ({ project: item.project, parentGroup: parentGroupOf(item.project), dispatchCustomers: item.dispatchCustomers, share: totalCustomers ? item.dispatchCustomers / totalCustomers : 0 }))
    .sort((a, b) => b.dispatchCustomers - a.dispatchCustomers);

  // 未标记项目单独列出：它进入「其他」父类，但必须能被一眼看到，否则会静默混进其他项目。
  return { totalCustomers, rows, parentGroups: parentGroupTotals(rows), unlabeled: rows.find((row) => row.project === '未标记项目') ?? null };
};

/* ── 当前结构客观预估 ──────────────────────────────────────────────────── */

export type LineLag = {
  month: string;
  params: ProjectParams & {
    usable: boolean;
    note: string;
    matureCustomers: number;
    firstCustomers: number;
    /** 参数来自哪一层：PROJECT = 项目自身，BRAND_POOL = 品牌整体回退。 */
    source: ProjectParamSource;
    sourceLabel: string;
  };
  forecast: { firstAmount: number | null; repeatAmount: number | null; totalAmount: number | null; incomplete: boolean };
};

export type ProjectLine = StructureRow & { baselineCustomers: number; lag1: LineLag; lag2: LineLag };

export type LagTotal = {
  month: string;
  firstAmount: number | null;
  repeatAmount: number | null;
  totalAmount: number | null;
  complete: boolean;
  excludedProjects: Array<{ project: string; dispatchCustomers: number }>;
  excludedCustomers: number;
};

export type ForecastView = {
  months: { lag1: string; lag2: string };
  structure: ReturnType<typeof structureView>;
  lines: ProjectLine[];
  lag1: LagTotal;
  lag2: LagTotal;
  /** 两月合计。第 1、2 月的首次成交互不重叠，因此可以直接相加。 */
  combined: { firstAmount: number | null; repeatAmount: number | null; totalAmount: number | null; complete: boolean };
  /** 是否用了用户传入的项目人数试算。 */
  overridden: boolean;
  notes: string[];
};

/** 缺参数的项目：全 null，绝不当作 0。 */
const emptyParams = (): ProjectParams => ({ firstRate: null, firstTicket: null, repeatRate: null, repeatTicket: null });

const paramsOf = (lag: LagParams | undefined): LineLag['params'] => ({
  ...(lag ? { firstRate: lag.firstRate, firstTicket: lag.firstTicket, repeatRate: lag.repeatRate, repeatTicket: lag.repeatTicket } : emptyParams()),
  usable: lag?.usable ?? false,
  note: lag?.note ?? '快照里没有这个项目的参数',
  matureCustomers: lag?.matureCustomers ?? 0,
  firstCustomers: lag?.firstCustomers ?? 0,
  // 来源层级：PROJECT = 该项目自己的池化参数，BRAND_POOL = 回退到品牌整体（样本为品牌合计）。
  source: lag?.source ?? 'PROJECT',
  sourceLabel: projectParamSourceLabels[lag?.source ?? 'PROJECT'],
});

const sumOrNull = (left: number | null, right: number | null): number | null => (left == null || right == null ? null : left + right);

/**
 * 当前结构第 1、2 月客观预估（规格 4.1）。
 * `overrides` 是用户在页面上改过的项目人数；只影响本次试算，不写入任何存储。
 */
export const buildForecastView = (document: SnapshotDocument, overrides?: Record<string, number>): ForecastView => {
  const months = predictionMonthsOf(document.baseMonth);
  const hasOverrides = !!overrides && Object.keys(overrides).length > 0;

  const lines: ProjectLine[] = document.projects.map((item) => {
    const dispatchCustomers = overrides?.[item.project] ?? item.dispatchCustomers;
    const lagForecast = (lag: LagParams) => {
      const forecast = projectForecast({ project: item.project, dispatchCustomers, params: { firstRate: lag.firstRate, firstTicket: lag.firstTicket, repeatRate: lag.repeatRate, repeatTicket: lag.repeatTicket } });
      return { firstAmount: forecast.firstAmount, repeatAmount: forecast.repeatAmount, totalAmount: forecast.totalAmount, incomplete: forecast.incomplete };
    };
    return {
      project: item.project,
      parentGroup: parentGroupOf(item.project),
      dispatchCustomers,
      baselineCustomers: item.dispatchCustomers,
      share: 0,
      lag1: { month: months.lag1, params: paramsOf(item.lag1), forecast: lagForecast(item.lag1) },
      lag2: { month: months.lag2, params: paramsOf(item.lag2), forecast: lagForecast(item.lag2) },
    };
  });

  const totalCustomers = lines.reduce((sum, line) => sum + line.dispatchCustomers, 0);
  for (const line of lines) line.share = totalCustomers ? line.dispatchCustomers / totalCustomers : 0;

  const totalOf = (lag: 'lag1' | 'lag2'): LagTotal => {
    const summary = summarizeForecast(lines.map((line) => ({
      project: line.project,
      dispatchCustomers: line.dispatchCustomers,
      firstAmount: line[lag].forecast.firstAmount,
      repeatAmount: line[lag].forecast.repeatAmount,
      totalAmount: line[lag].forecast.totalAmount,
      incomplete: line[lag].forecast.incomplete,
    })));
    // 一个项目都没算进来时，求和结果是 0，但事实是「没有依据算」——必须给 null。
    // 否则页面会把 0 读成「预估为零」，与「参数缺失」是完全不同的结论。
    const included = lines.filter((line) => !line[lag].forecast.incomplete).length;
    return included
      ? { month: lag === 'lag1' ? months.lag1 : months.lag2, ...summary }
      : { month: lag === 'lag1' ? months.lag1 : months.lag2, ...summary, firstAmount: null, repeatAmount: null, totalAmount: null };
  };

  const lag1 = totalOf('lag1');
  const lag2 = totalOf('lag2');

  const notes: string[] = [];
  const excluded = lag1.excludedCustomers + lag2.excludedCustomers;
  if (excluded > 0) notes.push(`还有 ${lag1.excludedCustomers} / ${lag2.excludedCustomers}（第 1 / 第 2 月）个派单客户的项目缺少可用参数，未计入对应月份金额`);
  if (hasOverrides) notes.push('本次为项目人数试算结果，不写入 CRM，也不修改正式目标');
  if (totalCustomers !== document.projects.reduce((sum, item) => sum + item.dispatchCustomers, 0)) notes.push('试算后的派单客户总数与快照不一致，只用于对比结构差异');

  const structureRows: StructureRow[] = lines.map((line) => ({ project: line.project, parentGroup: line.parentGroup, dispatchCustomers: line.dispatchCustomers, share: line.share }));

  return {
    months,
    structure: {
      totalCustomers,
      rows: structureRows,
      parentGroups: parentGroupTotals(structureRows),
      unlabeled: structureRows.find((row) => row.project === '未标记项目') ?? null,
    },
    lines,
    lag1,
    lag2,
    combined: {
      firstAmount: sumOrNull(lag1.firstAmount, lag2.firstAmount),
      repeatAmount: sumOrNull(lag1.repeatAmount, lag2.repeatAmount),
      totalAmount: sumOrNull(lag1.totalAmount, lag2.totalAmount),
      complete: lag1.complete && lag2.complete,
    },
    overridden: hasOverrides,
    notes,
  };
};

/* ── 渠道冲刺潜力 ──────────────────────────────────────────────────────── */

export type SprintProjectRow = {
  project: string;
  parentGroup: ParentGroup;
  share: number;
  simulatedCustomers: number;
  firstAmount: number | null;
  repeatAmount: number | null;
  totalAmount: number | null;
  /** 参数实际取自哪一层；null 表示项目与品牌整体都不达标，该项目不给金额。 */
  source: ProjectParamSource | null;
  sourceLabel: string;
  note: string;
};

export type SprintView = {
  channel: { channelId: string; channelName: string; rank: number; dealAmount: number; periodDealAmount: number; dispatchCustomers: number };
  months: { lag1: string; lag2: string };
  baselineCustomers: number;
  lag1: { month: string; projects: SprintProjectRow[]; totalAmount: number | null; firstAmount: number | null; repeatAmount: number | null; complete: boolean; excludedProjects: Array<{ project: string; dispatchCustomers: number }>; excludedCustomers: number };
  lag2: { month: string; projects: SprintProjectRow[]; totalAmount: number | null; firstAmount: number | null; repeatAmount: number | null; complete: boolean; excludedProjects: Array<{ project: string; dispatchCustomers: number }>; excludedCustomers: number };
  combined: { firstAmount: number | null; repeatAmount: number | null; totalAmount: number | null; complete: boolean };
  sources: ReturnType<typeof summarizeProjectSources>;
  notes: string[];
};

const sourceLabelOf = (source: ProjectParamSource | null): string => (source ? projectParamSourceLabels[source] : '无可用参数');

/**
 * 选中渠道的冲刺潜力（规格 4.2 的渠道版）。
 *
 * 做法：**保持当前派单客户总量不变**，按该渠道的历史项目占比重新分配各项目人数，
 * 再套用各项目在**本次快照里已解析好的参数**（项目自身参数，或回退到的品牌整体参数）。
 *
 * 参数不再在这里重新解析：回退层级（项目 → 品牌整体）在生成快照时就定好了，
 * 页面、回测与这里读到的必须是同一份结果，否则同一批数字会在不同页面显示不同来源。
 *
 * 这里刻意用 `sprintForecast` 算金额，但**不用它的 source 字段**：
 * 该字段在参数不达标时会默认成「个人参数」，与事实相反，必须由本层覆盖。
 */
export const buildSprintView = (document: SnapshotDocument, channel: ChannelRow, baselineCustomers: number): SprintView => {
  const months = predictionMonthsOf(document.baseMonth);

  const prepared = channel.projects.map((project) => {
    const snapshotProject: ProjectSnapshot | undefined = document.projects.find((item) => item.project === project.project);
    return { project, lag1: snapshotProject?.lag1, lag2: snapshotProject?.lag2 };
  });

  const run = (lag: 'lag1' | 'lag2') => sprintForecast(baselineCustomers, prepared.map((item) => ({
    project: item.project.project,
    share: item.project.share,
    params: paramsOf(item[lag]),
  })));

  const rows = (lag: 'lag1' | 'lag2', result: ReturnType<typeof run>): SprintProjectRow[] => result.projects.map((item, index) => {
    const resolved = prepared[index][lag];
    const source = resolved?.usable ? (resolved.source ?? 'PROJECT') : null;
    return {
      project: item.project,
      parentGroup: parentGroupOf(item.project),
      share: prepared[index].project.share,
      simulatedCustomers: item.simulatedCustomers,
      firstAmount: item.firstAmount,
      repeatAmount: item.repeatAmount,
      totalAmount: item.totalAmount,
      // 用快照里已解析的层级覆盖公式层的默认 source，避免把「无参数」标成个人参数。
      source,
      sourceLabel: sourceLabelOf(source),
      note: resolved?.note ?? '快照里没有这个项目的参数',
    };
  });

  const lag1Run = run('lag1');
  const lag2Run = run('lag2');
  const lag1Rows = rows('lag1', lag1Run);
  const lag2Rows = rows('lag2', lag2Run);

  // 与当前结构同一规则：所有渠道项目都没参数时不给 0，而是不给金额。
  const amountsOf = (result: ReturnType<typeof run>) => (result.total.excludedProjects.length === result.projects.length
    ? { firstAmount: null, repeatAmount: null, totalAmount: null }
    : { firstAmount: result.total.firstAmount, repeatAmount: result.total.repeatAmount, totalAmount: result.total.totalAmount });
  const lag1Amounts = amountsOf(lag1Run);
  const lag2Amounts = amountsOf(lag2Run);

  const notes = [
    '冲刺潜力复制的是该渠道的客户结构：它回答「同样多的派单客户，换成这个结构会怎样」，不是客观预估',
    '渠道榜只有结构没有分渠道成交参数：每个项目的成交率与客单价取自它在快照里已解析的参数（自身样本不足时为品牌整体回退），页面按来源标明',
  ];
  if (lag1Rows.some((row) => row.source === null)) notes.push('有项目的品牌参数样本不足，该项目不参与冲刺金额，也不当作 0');

  return {
    channel: { channelId: channel.channelId, channelName: channel.channelName, rank: channel.rank, dealAmount: channel.dealAmount, periodDealAmount: channel.periodDealAmount, dispatchCustomers: channel.dispatchCustomers },
    months,
    baselineCustomers,
    lag1: { month: months.lag1, projects: lag1Rows, ...lag1Amounts, complete: lag1Run.total.complete, excludedProjects: lag1Run.total.excludedProjects, excludedCustomers: lag1Run.total.excludedCustomers },
    lag2: { month: months.lag2, projects: lag2Rows, ...lag2Amounts, complete: lag2Run.total.complete, excludedProjects: lag2Run.total.excludedProjects, excludedCustomers: lag2Run.total.excludedCustomers },
    combined: {
      firstAmount: sumOrNull(lag1Amounts.firstAmount, lag2Amounts.firstAmount),
      repeatAmount: sumOrNull(lag1Amounts.repeatAmount, lag2Amounts.repeatAmount),
      totalAmount: sumOrNull(lag1Amounts.totalAmount, lag2Amounts.totalAmount),
      complete: lag1Run.total.complete && lag2Run.total.complete,
    },
    sources: summarizeProjectSources([
      ...prepared.map((item) => ({ source: item.lag1?.usable ? (item.lag1.source ?? 'PROJECT') : null })),
      ...prepared.map((item) => ({ source: item.lag2?.usable ? (item.lag2.source ?? 'PROJECT') : null })),
    ]),
    notes,
  };
};

/**
 * 渠道的参数来源摘要（规格第 9 节：模板要带参数来源）。
 * 渠道榜只有结构与累计成交额，没有分渠道的成交参数，所以渠道项目用的就是
 * 该项目在快照里已解析好的参数（项目自身，或回退到的品牌整体）。
 */
export const channelParamSummary = (document: SnapshotDocument, channel: ChannelRow) => {
  const of = (lag: 'lag1' | 'lag2') => {
    const sources = channel.projects.map((project) => document.projects.find((item) => item.project === project.project)?.[lag]);
    const usable = sources.filter((item) => item?.usable).length;
    const brandPool = sources.filter((item) => item?.source === 'BRAND_POOL').length;
    return { projects: sources.length, usable, brandPool, unresolved: sources.length - usable };
  };
  return {
    lag1: of('lag1'),
    lag2: of('lag2'),
    labels: projectParamSourceLabels,
    note: '渠道榜不含分渠道成交参数：每个渠道项目的成交率与客单价取自该项目在快照里的参数（自身样本不足时是品牌整体回退）',
  };
};

/* ── 项目人数试算入参 ──────────────────────────────────────────────────── */

/**
 * 项目人数试算：既接受 `{项目: 人数}`，也接受 `[{project, dispatchCustomers}]`。
 * 只认快照里已有的项目名——拼错一个项目名会让试算悄悄少算一块，
 * 页面看到的数字仍然是「正常」的，因此这里选择直接报错。
 */
export const normalizeOverrides = (raw: unknown, allowedProjects: string[]): { ok: true; value: Record<string, number> } | { ok: false; error: string } => {
  if (raw == null) return { ok: true, value: {} };
  const entries: Array<[string, unknown]> = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const row = item as { project?: unknown; dispatchCustomers?: unknown; customers?: unknown } | null;
      entries.push([String(row?.project ?? ''), row?.dispatchCustomers ?? row?.customers]);
    }
  } else if (typeof raw === 'object') {
    for (const [project, value] of Object.entries(raw as Record<string, unknown>)) entries.push([project, value]);
  } else {
    return { ok: false, error: 'INVALID_PROJECT_OVERRIDES' };
  }

  const value: Record<string, number> = {};
  for (const [project, customers] of entries) {
    if (!allowedProjects.includes(project)) return { ok: false, error: 'UNKNOWN_PROJECT' };
    const amount = Number(customers);
    if (!Number.isFinite(amount) || amount < 0) return { ok: false, error: 'INVALID_PROJECT_OVERRIDES' };
    value[project] = amount;
  }
  return { ok: true, value };
};

/* ── 目标与覆盖率 ──────────────────────────────────────────────────────── */

export type TargetView = { month1: number | null; month2: number | null; source: string; sourceLabel: string; note: string };

const NONE_TARGET: TargetView = { month1: null, month2: null, source: 'NONE', sourceLabel: '目标管理中还没有这两个月的成交目标', note: '没有目标就不计算缺口与覆盖率，也不假设一个目标值' };

/**
 * 只有金额类目标（gmv）能用来对比成交预估：客资与派单指标不是同一个口径。
 * 目标是「正式目标」，来自目标管理；请求里带的数字只在目标管理没有值时兜底，
 * 并单独标注来源，绝不写回（规格 10.2 第 11 条）。
 */
export const coverageView = (lag1Amount: number | null, lag2Amount: number | null, target: TargetView | null) => {
  if (!target) return null;
  if (target.month1 == null || target.month2 == null) return null;
  if (lag1Amount == null || lag2Amount == null) return null;
  // 两个月合计只能对比两个月目标之和——这条约束写在 targetGap 的签名里，这里不绕过它。
  return targetGap(lag1Amount, lag2Amount, target.month1, target.month2);
};

export type GoalRow = { month: string; scope: string; userId?: string | null; teamId?: string | null; metricCode: string; target: number };
export type BrandGoalRow = { month: string; brand: string; metricCode: string; target: number };

export const FORMAL_METRIC = 'gmv';

export const formalTargetsFor = (input: {
  goals: GoalRow[];
  brandGoals: BrandGoalRow[];
  brand: ForecastBrand;
  months: { lag1: string; lag2: string };
  scope: Pick<ForecastScope, 'level' | 'teamId'>;
  actorId: string;
  teamIdsInBrand: string[];
  requested?: { month1?: unknown; month2?: unknown };
}): TargetView => {
  const brandGoal = (month: string) => input.brandGoals.find((goal) => goal.month === month && goal.brand === input.brand && goal.metricCode === FORMAL_METRIC)?.target ?? null;
  const teamGoal = (month: string) => {
    const rows = input.goals.filter((goal) => goal.month === month && goal.scope === 'TEAM' && goal.metricCode === FORMAL_METRIC && input.teamIdsInBrand.includes(String(goal.teamId)));
    return rows.length ? rows.reduce((sum, goal) => sum + Number(goal.target ?? 0), 0) : null;
  };
  const ownTeamGoal = (month: string) => input.goals.find((goal) => goal.month === month && goal.scope === 'TEAM' && goal.teamId === input.scope.teamId && goal.metricCode === FORMAL_METRIC)?.target ?? null;
  const userGoal = (month: string) => input.goals.find((goal) => goal.month === month && goal.scope === 'USER' && goal.userId === input.actorId && goal.metricCode === FORMAL_METRIC)?.target ?? null;

  const pick = (month: string): { value: number | null; source: string } => {
    if (input.scope.level === 'BRAND' || input.scope.level === 'SELECTED_BRAND') {
      const brand = brandGoal(month);
      if (brand != null) return { value: brand, source: 'BRAND_GOAL' };
      const teams = teamGoal(month);
      if (teams != null) return { value: teams, source: 'TEAM_GOAL_SUM' };
    } else if (input.scope.level === 'TEAM') {
      const own = ownTeamGoal(month);
      if (own != null) return { value: own, source: 'TEAM_GOAL' };
    } else {
      const own = userGoal(month);
      if (own != null) return { value: own, source: 'USER_GOAL' };
    }
    const requested = month === input.months.lag1 ? input.requested?.month1 : input.requested?.month2;
    if (requested != null && Number.isFinite(Number(requested))) return { value: Number(requested), source: 'REQUEST' };
    return { value: null, source: 'NONE' };
  };

  const first = pick(input.months.lag1);
  const second = pick(input.months.lag2);
  if (first.value == null && second.value == null) return NONE_TARGET;

  const source = first.source === second.source ? first.source : 'MIXED';
  const labels: Record<string, string> = {
    BRAND_GOAL: '品牌正式目标',
    TEAM_GOAL: '团队正式目标',
    TEAM_GOAL_SUM: '各团队目标之和（品牌未单独设置）',
    USER_GOAL: '本人正式目标',
    REQUEST: '本次请求带入的目标（目标管理中没有该月记录）',
    MIXED: '两个月的目标来源不同，请逐月核对',
  };
  const note = first.value == null || second.value == null
    ? '只有其中一个月在目标管理中有记录，未设置的那个月不计算覆盖率'
    : '目标来自目标管理，试算目标不会写回，也不会覆盖它';

  return { month1: first.value, month2: second.value, source, sourceLabel: labels[source] ?? source, note };
};

export const trialTargetView = (value: unknown): TargetView | null => {
  if (value == null || value === '') return null;
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) return null;
  // 临时试算目标按「每月同等金额」理解：页面比较的是对应月份的目标覆盖率。
  return { month1: amount, month2: amount, source: 'TRIAL', sourceLabel: '临时试算目标（每月）', note: '试算目标只用于本次比较，不写入目标管理' };
};

/* ── 历史待转化客户池 ──────────────────────────────────────────────────── */

/**
 * 历史待转化客户池（规格 4.3）。
 *
 * 金额基数是**未成交客户数**：池子里只放尚未首次成交的客户，
 * 用该层全部派单客户去乘条件成交率会系统性地偏高。网关暂时可能没给这个数，
 * 那就退化成全部客户数并把 `unconvertedEstimated` 标出来（历史快照同理），
 * 绝不静默按相等处理。
 */
/**
 * 全周期项目产值的决策地图（2×2）。
 *
 * 横轴「客户占比」用**中位数**而不是平均值分界：玻尿酸一个项目就占了约一半客户，
 * 用平均值会把分界线推到所有项目之上，只剩它自己在「人多」那一侧。
 *
 * 纵轴「人均产值」用**全体平均**分界，因为它要回答的是「这个项目值不值得做」，
 * 基准就该是整体平均水平，一句话能解释。
 *
 * 分界线和象限都在这里判定，页面直接用——否则「是否高于平均」会在前后端各算一次。
 */
export const lifetimeView = (document: SnapshotDocument) => {
  const projects = (document.lifetime ?? []).filter((item) => item.dispatch_customers > 0 && item.per_capita != null);
  if (!projects.length) return null;
  const totalCustomers = projects.reduce((sum, item) => sum + item.dispatch_customers, 0);
  const totalAmount = projects.reduce((sum, item) => sum + item.amount, 0);
  const averagePerCapita = totalCustomers ? totalAmount / totalCustomers : null;
  const shares = projects.map((item) => item.dispatch_customers / totalCustomers).sort((a, b) => a - b);
  const medianShare = shares.length === 0
    ? null
    : shares.length % 2 === 1
      ? shares[(shares.length - 1) / 2]
      : (shares[shares.length / 2 - 1] + shares[shares.length / 2]) / 2;

  return {
    totalCustomers,
    totalAmount,
    averagePerCapita,
    medianShare,
    rows: projects.map((item) => {
      const share = totalCustomers ? item.dispatch_customers / totalCustomers : 0;
      const highValue = averagePerCapita != null && item.per_capita! >= averagePerCapita;
      const manyCustomers = medianShare != null && share >= medianShare;
      return {
        project: item.project,
        parentGroup: parentGroupOf(item.project),
        customers: item.dispatch_customers,
        share,
        converted: item.converted_customers,
        conversionRate: item.conversion_rate,
        amount: item.amount,
        perCapita: item.per_capita!,
        // CORE 主力 / VERIFY 值得验证 / BASE 基本面 / TRIM 优化空间
        quadrant: (highValue ? (manyCustomers ? 'CORE' : 'VERIFY') : (manyCustomers ? 'BASE' : 'TRIM')) as
          'CORE' | 'VERIFY' | 'BASE' | 'TRIM',
      };
    }).sort((a, b) => b.perCapita - a.perCapita),
  };
};

export const poolView = (pool: PoolSnapshot) => {
  const bands = pool.bands.map((band) => {
    const usable = band.rate != null && band.ticket != null;
    const estimated = band.unconvertedEstimated === true || band.unconvertedCustomers == null;
    const base = band.unconvertedCustomers ?? band.customers;
    return {
      ...band,
      unconvertedCustomers: base,
      unconvertedEstimated: estimated,
      estimate: usable ? base * (band.rate as number) * (band.ticket as number) : null,
      awaitingParams: base > 0 && !usable,
    };
  });
  const unresolved = bands.filter((band) => band.awaitingParams);
  const estimatedBands = bands.filter((band) => band.unconvertedEstimated && band.customers > 0);
  const notes: string[] = [];
  if (unresolved.length) notes.push(`有 ${unresolved.length} 个分层有未成交客户但参数不可用，合计潜力暂不给金额：${unresolved.map((band) => band.label).join('、')}`);
  if (estimatedBands.length) notes.push(`有 ${estimatedBands.length} 个分层缺少未成交客户数，金额基数退化为该层全部客户数，会偏高：${estimatedBands.map((band) => band.label).join('、')}`);
  if (!notes.length) notes.push('分层金额按各层未成交客户数与历史条件成交率、成交客单价计算；365 天以上为沉睡客户，仍计入但用该层自己的参数');

  return {
    /** 池子规模（各层派单客户数之和），只用于展示。 */
    totalCustomers: pool.totalCustomers,
    /** 金额基数（各层未成交客户数之和）。 */
    pendingCustomers: bands.reduce((sum, band) => sum + (band.unconvertedCustomers ?? band.customers), 0),
    amountBaseEstimated: estimatedBands.length > 0,
    bands,
    estimate: unresolved.length ? null : bands.reduce((sum, band) => sum + (band.estimate ?? 0), 0),
    complete: unresolved.length === 0,
    unresolvedBands: pool.unresolvedBands,
    note: notes.join('；'),
  };
};

/* ── 可信度 ────────────────────────────────────────────────────────────── */

export type ConfidenceView = ConfidenceResult & { provisional: boolean; note: string };

export const confidenceOf = (input: { samples: number; wape: number | null; bias: number | null; beatsBaseline: boolean }): ConfidenceView => {
  const summary: BacktestSummary = { samples: input.samples, wape: input.wape, bias: input.bias, overRate: null, underRate: null };
  // 硬性门槛（品牌范围、对账、成熟周期）在生成快照时拦截：对不上账的快照根本不会发布。
  const result = resolveConfidence({ summary, usedFallbackParams: false, hardBlocker: false, beatsBaseline: input.beatsBaseline });
  const provisional = input.samples === 0;
  return {
    ...result,
    provisional,
    note: provisional
      ? '回测结果尚未生成，按规格 6.2 回退到代码判定，页面显示「可信度待确认」，而不是把未知当作准确'
      : result.fromTypeSafe
        ? 'TypeSafe 只允许保持或降级，不会提升代码判定的等级'
        : 'TypeSafe 未接入，当前等级完全由代码判定；页面必须同时展示客观回测误差',
  };
};

/* ── 滚动回测 ──────────────────────────────────────────────────────────── */

export type BacktestRow = { asOfMonth: string; targetMonth: string; lag: number; wape: number | null; amountBias: number | null; samples: number; baselineWape: number | null; coverage?: number | null };

const weighted = (rows: BacktestRow[], pick: (row: BacktestRow) => number | null): number | null => {
  const usable = rows.filter((row) => pick(row) != null && row.samples > 0);
  const weight = usable.reduce((sum, row) => sum + row.samples, 0);
  if (!usable.length || !weight) return null;
  return usable.reduce((sum, row) => sum + (pick(row) as number) * row.samples, 0) / weight;
};

/**
 * 回测结果视图（规格 6.3、10.1）。
 * **没有回测记录时返回空并说明，不返回 0**：0 会被当成「误差为零、模型完美」。
 */
export const accuracyView = (rows: BacktestRow[], options?: { modelVersions?: string[] }) => {
  const modelVersions = options?.modelVersions ?? [];
  if (!rows.length) {
    return {
      available: false,
      reason: '该品牌还没有滚动回测记录：回测任务尚未写入任何结果，因此不给出准确率，也不显示 0',
      modelVersions,
      rows: [] as BacktestRow[],
      byLag: [] as Array<Record<string, unknown>>,
      overall: null,
      confidence: confidenceOf({ samples: 0, wape: null, bias: null, beatsBaseline: false }),
      notes: ['回测至少需要连续 6—12 个成熟月份（规格 10.1）；未达标之前页面只能显示「可信度待确认」'],
    };
  }

  const lags = [...new Set(rows.map((row) => row.lag))].sort((a, b) => a - b);
  const byLag = lags.map((lag) => {
    const group = rows.filter((row) => row.lag === lag);
    const withBaseline = group.filter((row) => row.baselineWape != null && row.wape != null);
    const modelWape = weighted(group, (row) => row.wape);
    const baselineWape = weighted(group, (row) => row.baselineWape);
    return {
      lag,
      samples: group.reduce((sum, row) => sum + row.samples, 0),
      wape: modelWape,
      // 覆盖率与 WAPE 并排展示：没有它，覆盖缺口会被读成模型误差
      coverage: weighted(group, (row) => row.coverage ?? null),
      amountBias: weighted(group, (row) => row.amountBias),
      baselineWape,
      comparedRows: withBaseline.length,
      modelBetterRows: withBaseline.filter((row) => (row.wape as number) < (row.baselineWape as number)).length,
      modelWorseRows: withBaseline.filter((row) => (row.wape as number) > (row.baselineWape as number)).length,
      beatsBaseline: modelWape != null && baselineWape != null ? modelWape < baselineWape : null,
    };
  });

  const samples = rows.reduce((sum, row) => sum + row.samples, 0);
  const wape = weighted(rows, (row) => row.wape);
  const bias = weighted(rows, (row) => row.amountBias);
  const baselineWape = weighted(rows, (row) => row.baselineWape);
  const beatsBaseline = wape != null && baselineWape != null && wape < baselineWape;

  return {
    available: true,
    reason: '',
    modelVersions,
    rows,
    byLag,
    overall: { samples, asOfMonths: [...new Set(rows.map((row) => row.asOfMonth))].sort(), wape, coverage: weighted(rows, (row) => row.coverage ?? null), amountBias: bias, baselineWape, beatsBaseline },
    confidence: confidenceOf({ samples, wape, bias, beatsBaseline }),
    notes: [
      '各 lag 的 WAPE 与金额偏差按回测样本量加权汇总；两月合计需要点级预测与实际值，回测表按 lag 存储，因此这里不给合计数',
      baselineWape == null ? '没有可对比的简单基线记录，按规格 10.1 不得标记为可靠' : '简单基线为品牌历史平均派单价值口径',
    ],
  };
};

/* ── 团队对比 ──────────────────────────────────────────────────────────── */

/**
 * 单个对象（团队 / 成员）快照的对外摘要。
 * 读的是该对象自己那一行快照，**不是**从品牌快照里切出来的：
 * 品牌平均不是某个团队的真实水平，等比拆分会让页面出现一个看起来精确、实际没有依据的数字。
 */
export type TargetForecastSummary = {
  baseMonth: string;
  dataCutoffMonth: string;
  generatedAt: string;
  /** 最近一次生成失败时，页面要显示过期状态。 */
  stale: boolean;
  dispatchCustomers: number;
  months: { lag1: string; lag2: string };
  lag1TotalAmount: number | null;
  lag2TotalAmount: number | null;
  lag1FirstAmount: number | null;
  lag2FirstAmount: number | null;
  paramCoverage: ParamCoverage;
  warnings: string[];
};

/** 把一条快照行转成对象摘要；没有派单结构（或 payload 不成形）时返回 null，不返回 0。 */
export const targetForecastSummaryOf = (row: { baseMonth: string; dataCutoffMonth: string; generatedAt: Date | string; status: string; payload: unknown }): TargetForecastSummary | null => {
  const document = asSnapshotDocument(row.payload);
  if (!document.baseMonth || !document.projects.length) return null;
  const view = buildForecastView(document);
  return {
    baseMonth: document.baseMonth,
    dataCutoffMonth: document.dataCutoffMonth || row.dataCutoffMonth,
    generatedAt: new Date(row.generatedAt).toISOString(),
    stale: row.status !== 'SUCCESS',
    dispatchCustomers: document.projects.reduce((sum, item) => sum + item.dispatchCustomers, 0),
    months: view.months,
    lag1TotalAmount: view.lag1.totalAmount,
    lag2TotalAmount: view.lag2.totalAmount,
    lag1FirstAmount: view.lag1.firstAmount,
    lag2FirstAmount: view.lag2.firstAmount,
    paramCoverage: paramCoverageOf(document),
    warnings: document.warnings,
  };
};

export type TeamComparisonInput = {
  brand: ForecastBrand;
  actor: ScopeActor;
  scope: ForecastScope;
  teams: ScopeTeam[];
  memberCounts: Record<string, number>;
  targets: Record<string, TargetView>;
  /** 每个团队自己的快照摘要；没有生成过的团队留空，页面据此显示「未生成」而不是 0。 */
  teamForecasts?: Record<string, TargetForecastSummary | null>;
  brandAggregate: { baseMonth: string; dataCutoffMonth: string; dispatchCustomers: number; lag1TotalAmount: number | null; lag2TotalAmount: number | null; lag1Month: string; lag2Month: string } | null;
};

/**
 * 同品牌团队聚合差异（规格 7.4）。
 *
 * 权限：组长可以看同品牌其他团队的**聚合值**，看不到别组成员的任何明细。
 * 数据：现有快照是品牌级汇总，**不拆算成团队**——品牌平均不是某个团队的真实水平，
 * 等比拆分会让页面出现一个看起来精确、实际没有依据的数字。团队级差异需要单独按团队生成快照，
 * 在那之前这里如实返回 null 与原因。
 */
export const teamComparisonView = (input: TeamComparisonInput) => {
  const teams = input.teams.map((team) => {
    const canSeeDetail = input.scope.detailTeamIds.includes(team.id);
    const canSeeAggregate = input.scope.aggregateTeamIds.includes(team.id);
    return {
      teamId: team.id,
      teamName: team.name ?? team.id,
      isOwnTeam: team.id === input.actor.teamId,
      teamBrand: input.brand,
      memberCount: input.memberCounts[team.id] ?? 0,
      canSeeMemberDetail: canSeeDetail,
      canSeeAggregate,
      // 只有能看明细的团队才给成员数以外的成员级信息；其他团队到此为止。
      target: canSeeAggregate ? (input.targets[team.id] ?? NONE_TARGET) : null,
      // 有该团队自己的快照就给，没有就如实说未生成——不从品牌快照里拆。
      forecast: canSeeAggregate ? (input.teamForecasts?.[team.id] ?? null) : null,
      forecastUnavailableReason: canSeeAggregate
        ? '该团队还没有独立快照：品牌级快照不能拆算成团队，也不做等比拆分；团队级快照由生成器按团队单独取数写入'
        : '不在可见范围内',
    };
  });

  return {
    available: !!input.brandAggregate,
    brand: input.brand,
    brandAggregate: input.brandAggregate,
    teams,
    note: input.brandAggregate
      ? '品牌汇总来自当前品牌快照，是全品牌口径，不能代表某个团队；团队级预估需要在生成快照时按团队单独取数'
      : '该品牌还没有可用的成功快照，团队对比暂无数据',
  };
};
