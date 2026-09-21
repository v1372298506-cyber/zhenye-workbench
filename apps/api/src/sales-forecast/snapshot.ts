/**
 * 模型快照的结构与组装（规格 8、9）。
 *
 * 快照是离线生成、按月版本化的只读产物：页面读它，不在请求时扫描历史。
 * 生成器把网关返回的聚合值组装成这里定义的结构；页面消费同一结构。
 *
 * 三条贯穿始终的规则：
 * 1. **样本不足的参数是 null 而不是 0**——0 会被下游当成「转化率为零」真实参与金额计算。
 * 2. **每个参数都带样本量**——页面要能展示依据，避免平均值被误读为保证金额。
 * 3. **任何一段失败都不产出半份快照**——宁可整份标记失败并沿用上一版，也不交付缺参数的结果。
 */

import { firstDealRate, firstDealTicket, meetsSampleThreshold } from './cohort';
import type { CohortOutcome } from './cohort';
import { resolveProjectParams } from './fallback';
import type { ProjectParamCandidate, ProjectParamSource } from './fallback';
import type { ProjectParams } from './formula';
import type { LifetimeProject } from './gateway-client';

export const MODEL_VERSION = 'v2.0.0';

/**
 * 网关返回的单项目单 lag 的原始统计。
 *
 * **`mature_customers` 是池化后的历史累计样本**（所有已完整走完该 lag 的历史队列之和），
 * 与基准月的派单客户数**不是同一批人**：某个项目基准月可能只派了四千人，
 * 而它在 lag1 上的成熟样本有三万人。因此
 *
 *   成交率 = first_customers ÷ mature_customers
 *   客单价 = first_amount ÷ first_customers
 *
 * 分母永远是这个字段，绝不能拿基准月的派单数去除这里的分子。
 */
export type RawLagStats = {
  mature_customers: number;
  first_customers: number;
  first_amount: number;
  repeat_customers: number;
  repeat_amount: number;
};

export type RawProjectCohort = {
  project: string;
  dispatch_customers: number;
  lag1: RawLagStats;
  lag2: RawLagStats;
};

/** 快照里单项目单 lag 的参数，含来源与样本量。 */
export type LagParams = ProjectParams & {
  /** 池化历史累计成熟样本量（见 RawLagStats 的说明），不是基准月派单数。 */
  matureCustomers: number;
  firstCustomers: number;
  /** 参数是否达到可用标准；未达标时 firstRate/firstTicket 为 null。 */
  usable: boolean;
  /** 说明为什么不可用，页面需要展示。 */
  note: string;
  /**
   * 这组参数实际来自哪一层：PROJECT = 该项目自己的池化参数，BRAND_POOL = 品牌整体参数回退。
   * 缺失（旧快照）时按 PROJECT 理解。页面必须照它显示，否则会把品牌平均当成该项目水平。
   */
  source?: ProjectParamSource;
};

export type ProjectSnapshot = {
  project: string;
  dispatchCustomers: number;
  lag1: LagParams;
  lag2: LagParams;
};

const lagParamsFromRaw = (raw: RawLagStats): LagParams => {
  const withSample = raw.mature_customers > 0;
  const rate = withSample ? raw.first_customers / raw.mature_customers : null;
  const ticket = raw.first_customers > 0 ? raw.first_amount / raw.first_customers : null;
  const repeatRate = withSample ? raw.repeat_customers / raw.mature_customers : null;
  const repeatTicket = raw.repeat_customers > 0 ? raw.repeat_amount / raw.repeat_customers : null;

  const usable = rate != null && ticket != null && meetsSampleThreshold({ matureCustomers: raw.mature_customers, convertedCustomers: raw.first_customers, rate });

  let note = '';
  if (!withSample) note = '无成熟队列样本';
  else if (raw.first_customers === 0) note = `有 ${raw.mature_customers} 个成熟客户但无人成交，成交率为真实 0`;
  else if (!usable) note = `样本不足（成熟 ${raw.mature_customers}/30，成交 ${raw.first_customers}/3）`;

  return {
    // 未达标时把参数清成 null，逼调用方走回退而不是拿到一个不该用的值。
    firstRate: usable ? rate : null,
    firstTicket: usable ? ticket : null,
    repeatRate: usable ? repeatRate : null,
    repeatTicket: usable ? repeatTicket : null,
    matureCustomers: raw.mature_customers,
    firstCustomers: raw.first_customers,
    usable,
    note,
  };
};

export const projectSnapshotFrom = (raw: RawProjectCohort): ProjectSnapshot => ({
  project: raw.project,
  dispatchCustomers: raw.dispatch_customers,
  lag1: lagParamsFromRaw(raw.lag1),
  lag2: lagParamsFromRaw(raw.lag2),
});

/* ── 品牌整体参数（回退用）与覆盖率 ────────────────────────────────────── */

/** 网关给的品牌整体池化参数：与项目参数同池化、同成熟边界、同互斥拆桶。 */
export type RawBrandParameters = { lag1?: RawLagStats | null; lag2?: RawLagStats | null };

/**
 * 覆盖率。回答的是「这次预测到底算进去了多少」——
 * 没有它，覆盖缺口会被误读成模型误差（回测说 WAPE 38%，其实是有四成派单量没算）。
 */
export type CoverageSnapshot = {
  /** 网关口径：基准月有派单的项目总数。 */
  projectsTotal: number;
  /** 网关口径：项目自身参数就达标的项目数（**未含**品牌整体回退）。 */
  projectsWithUsableParams: { lag1: number | null; lag2: number | null };
  /** 本层口径：含品牌整体回退后，真正拿到参数的项目数。 */
  projectsWithParams: { lag1: number; lag2: number };
  /** 用了品牌整体参数的项目数。 */
  projectsUsingBrandPool: { lag1: number; lag2: number };
  /** 基准月派单客户总数，以及其中拿到参数的客户数与占比。 */
  dispatchCustomersTotal: number;
  dispatchCustomersWithParams: { lag1: number; lag2: number };
  share: { lag1: number; lag2: number };
};

/** 把一组 LagParams 包装成回退链要的候选形状（不再二次判门槛，达标与否已在上一级定好）。 */
const candidateOf = (lag: LagParams): ProjectParamCandidate => ({
  params: { firstRate: lag.firstRate, firstTicket: lag.firstTicket, repeatRate: lag.repeatRate, repeatTicket: lag.repeatTicket },
  usable: lag.usable,
  note: lag.note,
});

/**
 * 项目参数 → 品牌整体参数的回退（规格 4.2 的项目维度版）。
 * 缺参数的项目不再直接从总额里消失，而是先用品牌整体参数顶上，并标明来源；
 * 只有品牌整体也拿不到时才真正排除。
 */
export const resolveProjectLag = (project: LagParams, brandPool?: LagParams | null): LagParams => {
  const resolved = resolveProjectParams({ project: candidateOf(project), brandPool: brandPool ? candidateOf(brandPool) : undefined });
  if (!resolved.source) return { ...project, usable: false, source: undefined, note: resolved.note };
  // 回退到品牌整体时，样本量也要换成品牌整体的——显示的样本必须与参数同源。
  const samples = resolved.source === 'BRAND_POOL' && brandPool ? { matureCustomers: brandPool.matureCustomers, firstCustomers: brandPool.firstCustomers } : { matureCustomers: project.matureCustomers, firstCustomers: project.firstCustomers };
  return { ...resolved.params, ...samples, usable: true, note: resolved.note, source: resolved.source };
};

export const brandLagParamsFrom = (raw?: RawBrandParameters | null): { lag1: LagParams; lag2: LagParams } | null => {
  if (!raw || (raw.lag1 == null && raw.lag2 == null)) return null;
  const empty = lagParamsFromRaw({ mature_customers: 0, first_customers: 0, first_amount: 0, repeat_customers: 0, repeat_amount: 0 });
  return { lag1: raw.lag1 ? lagParamsFromRaw(raw.lag1) : empty, lag2: raw.lag2 ? lagParamsFromRaw(raw.lag2) : empty };
};

/** 历史待转化客户分层。 */
export type PoolBand = {
  band: string;
  label: string;
  /** 该层的派单客户数，只用于展示池子规模。 */
  customers: number;
  /** 该层**尚未首次成交**的客户数：池子金额的基数（规格 4.3 只把未成交客户放进池子）。 */
  unconvertedCustomers?: number;
  /** true 表示网关没有给未成交数，金额基数退化成全部客户数——页面要标明会偏高。 */
  unconvertedEstimated?: boolean;
  /** 该层的条件成交率与客单价；样本不足时为 null。 */
  rate: number | null;
  ticket: number | null;
  matureCustomers: number;
};

export type PoolSnapshot = {
  bands: PoolBand[];
  /** 池子规模：各层派单客户数之和。 */
  totalCustomers: number;
  /** 金额基数：各层未成交客户数之和（缺失时退化为 totalCustomers，由 unconvertedEstimated 标注）。 */
  pendingCustomers?: number;
  /** 有未成交客户但缺参数的层，页面必须显式提示，不能静默当作 0。 */
  unresolvedBands: string[];
};

export type RawPoolBand = {
  band: string;
  /** 该层派单客户数（池子规模）。 */
  dispatch_customers: number;
  /**
   * 该层未成交客户数（金额基数）。网关暂时可能没有这个字段，
   * 缺失时按全部客户数估算并把 `unconvertedEstimated` 标出来——
   * 不能静默当成两者相等，那会让池子金额系统性地偏高而看不出来。
   */
  unconverted_customers?: number;
  mature_customers: number;
  first_customers: number;
  first_amount: number;
};

export const poolSnapshotFrom = (raw: RawPoolBand[], labels: Record<string, string>): PoolSnapshot => {
  const unresolvedBands: string[] = [];
  const bands: PoolBand[] = raw.map((item) => {
    const usable = item.mature_customers > 0 && item.first_customers > 0;
    const estimated = item.unconverted_customers == null;
    // 金额基数：优先未成交客户数；网关没给时退化为全部客户数并标注。
    const unconverted = estimated ? item.dispatch_customers : (item.unconverted_customers as number);
    if (unconverted > 0 && !usable) unresolvedBands.push(item.band);
    return {
      band: item.band,
      label: labels[item.band] ?? item.band,
      // payload 字段名沿用 customers，历史快照照常读得出来。
      customers: item.dispatch_customers,
      unconvertedCustomers: unconverted,
      unconvertedEstimated: estimated,
      rate: item.mature_customers > 0 && item.first_customers > 0 ? item.first_customers / item.mature_customers : null,
      ticket: item.first_customers > 0 ? item.first_amount / item.first_customers : null,
      matureCustomers: item.mature_customers,
    };
  });
  return {
    bands,
    totalCustomers: bands.reduce((sum, item) => sum + item.customers, 0),
    pendingCustomers: bands.reduce((sum, item) => sum + (item.unconvertedCustomers ?? item.customers), 0),
    unresolvedBands,
  };
};

/** 城市只作方向参考，不参与任何金额计算（规格第 5 节）。 */
export type CityRow = { city: string; dispatchCustomers: number; share: number; topProjects: string[] };

export type SnapshotPayload = {
  brand: string;
  baseMonth: string;
  dataCutoffMonth: string;
  modelVersion: string;
  projects: ProjectSnapshot[];
  pool: PoolSnapshot;
  cities: CityRow[];
  /** 生成过程中的数据质量提示，页面需要展示而不是吞掉。 */
  warnings: string[];
  /** 品牌整体池化参数：项目参数不够用时回退用，也便于页面解释「这条金额是哪来的」。 */
  brandParameters?: { lag1: LagParams; lag2: LagParams };
  /** 本次预测覆盖了多少派单量/项目——把「没算全」和「算不准」分开。 */
  coverage?: CoverageSnapshot;
  /**
   * 全周期项目产值。**不参与 lag 预测**，供「该派哪些项目」的决策地图使用。
   *
   * 与 `projects[].lag1/lag2` 的口径差异：这里不拆 lag、含全部成交（含第 3 个月及以后、
   * 含复购），因此**不能**拿它的 per_capita 去替代表里的「成交率 × 客单价」。
   * 缺失时不补 0，页面据此显示「该部分不可用」。
   */
  lifetime?: LifetimeProject[];
};

/** 网关 `totals` 里的覆盖计数（未含品牌整体回退）。 */
export type CoverageInput = { projectsTotal?: number; projectsWithUsableLag1?: number; projectsWithUsableLag2?: number };

/** 网关字段名 → 本层字段名。生成器只用这一处做映射，避免两处各写一遍。 */
export const coverageInputFrom = (totals?: { projects_total?: number; projects_with_usable_lag1?: number; projects_with_usable_lag2?: number } | null): CoverageInput => ({
  projectsTotal: totals?.projects_total,
  projectsWithUsableLag1: totals?.projects_with_usable_lag1,
  projectsWithUsableLag2: totals?.projects_with_usable_lag2,
});

const coverageOf = (projects: ProjectSnapshot[], input?: CoverageInput): CoverageSnapshot => {
  const total = projects.reduce((sum, item) => sum + item.dispatchCustomers, 0);
  const of = (lag: 'lag1' | 'lag2') => {
    const withParams = projects.filter((item) => item[lag].usable);
    const covered = withParams.reduce((sum, item) => sum + item.dispatchCustomers, 0);
    return { projects: withParams.length, customers: covered, share: total ? covered / total : 0 };
  };
  const lag1 = of('lag1');
  const lag2 = of('lag2');
  return {
    projectsTotal: input?.projectsTotal ?? projects.length,
    projectsWithUsableParams: { lag1: input?.projectsWithUsableLag1 ?? null, lag2: input?.projectsWithUsableLag2 ?? null },
    projectsWithParams: { lag1: lag1.projects, lag2: lag2.projects },
    projectsUsingBrandPool: {
      lag1: projects.filter((item) => item.lag1.source === 'BRAND_POOL').length,
      lag2: projects.filter((item) => item.lag2.source === 'BRAND_POOL').length,
    },
    dispatchCustomersTotal: total,
    dispatchCustomersWithParams: { lag1: lag1.customers, lag2: lag2.customers },
    share: { lag1: lag1.share, lag2: lag2.share },
  };
};

/**
 * 组装快照。任何一段缺失都记进 warnings 并让对应部分为空，
 * 但**不伪造数字**——页面据此显示「该部分不可用」。
 *
 * 参数在生成阶段就完成「项目 → 品牌整体」的回退并标明来源，
 * 页面与回测读到的是同一份已解析结果，不需要各自再判一次。
 */
export const buildSnapshot = (input: {
  brand: string;
  baseMonth: string;
  dataCutoffMonth: string;
  projects: RawProjectCohort[];
  pool: RawPoolBand[];
  poolLabels: Record<string, string>;
  cities: CityRow[];
  /** 品牌整体参数（网关 brand_parameters）；缺失时项目参数不够用就只能排除。 */
  brandParameters?: RawBrandParameters | null;
  /** 网关的覆盖计数，用于对账「本项目解决了多少覆盖缺口」。 */
  coverage?: CoverageInput;
  /** 全周期项目产值。回测链路不消费它，因此可选；缺失时不写进 payload。 */
  lifetime?: LifetimeProject[];
}): SnapshotPayload => {
  const brandParameters = brandLagParamsFrom(input.brandParameters);
  const projects = input.projects.map((raw) => {
    const draft = projectSnapshotFrom(raw);
    return {
      ...draft,
      lag1: resolveProjectLag(draft.lag1, brandParameters?.lag1),
      lag2: resolveProjectLag(draft.lag2, brandParameters?.lag2),
    };
  });
  const pool = poolSnapshotFrom(input.pool, input.poolLabels);

  const warnings: string[] = [];
  const unlabeled = projects.find((item) => item.project === '未标记项目');
  if (unlabeled && unlabeled.dispatchCustomers > 0) {
    warnings.push(`有 ${unlabeled.dispatchCustomers} 个派单客户的项目未能识别，已归入「未标记项目」`);
  }
  const fallbackLag1 = projects.filter((item) => item.lag1.source === 'BRAND_POOL').length;
  const fallbackLag2 = projects.filter((item) => item.lag2.source === 'BRAND_POOL').length;
  if (fallbackLag1 || fallbackLag2) {
    warnings.push(`有 ${fallbackLag1} / ${fallbackLag2}（第 1 / 第 2 月）个项目的自身样本不足，已回退到品牌整体参数：金额已计入，但这些项目的数字用的是品牌平均，不代表该项目自身水平`);
  }
  const excluded = projects.filter((item) => !item.lag1.usable || !item.lag2.usable);
  if (excluded.length) {
    warnings.push(`${excluded.length} 个项目的项目参数与品牌整体参数都不可用，其金额未计入`);
  }
  if (pool.unresolvedBands.length) {
    warnings.push(`历史待转化客户中有 ${pool.unresolvedBands.length} 个分层缺参数，合计金额暂不可用`);
  }
  if (!projects.length) {
    warnings.push('基准月没有可用的派单项目');
  }

  const coverage = coverageOf(projects, input.coverage);

  return {
    brand: input.brand,
    baseMonth: input.baseMonth,
    dataCutoffMonth: input.dataCutoffMonth,
    modelVersion: MODEL_VERSION,
    projects,
    pool,
    cities: input.cities,
    warnings,
    brandParameters: brandParameters ?? undefined,
    coverage,
    lifetime: input.lifetime?.length ? input.lifetime : undefined,
  };
};

/**
 * 对齐检查：各项目派单客户数之和必须等于基准月派单去重客户总数。
 *
 * **不一致时不得发布**（规格 3.2）。这里返回可判断的结果而不是抛异常，
 * 让生成器把两个数字都写进快照，页面能直接展示差在哪。
 */
export const reconcileSnapshot = (payload: SnapshotPayload, dispatchCustomersTotal: number) => {
  const projectTotal = payload.projects.reduce((sum, item) => sum + item.dispatchCustomers, 0);
  return {
    consistent: projectTotal === dispatchCustomersTotal,
    projectTotal,
    dispatchCustomersTotal,
    difference: projectTotal - dispatchCustomersTotal,
  };
};

/** 从队列结果直接算参数的辅助，供测试与回测复用。 */
export const lagParamsFromOutcomes = (outcomes: CohortOutcome[], lag: number, dataCutoffMonth: string): LagParams => {
  const rate = firstDealRate(outcomes, lag, dataCutoffMonth);
  const ticket = firstDealTicket(outcomes, lag, dataCutoffMonth);
  const usable = meetsSampleThreshold(rate) && ticket.ticket != null;
  return {
    firstRate: usable ? rate.rate : null,
    firstTicket: usable ? ticket.ticket : null,
    repeatRate: null,
    repeatTicket: null,
    matureCustomers: rate.matureCustomers,
    firstCustomers: rate.convertedCustomers,
    usable,
    note: usable ? '' : `样本不足（成熟 ${rate.matureCustomers}/30，成交 ${rate.convertedCustomers}/3）`,
  };
};
