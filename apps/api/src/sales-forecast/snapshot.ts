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
import type { ProjectParams } from './formula';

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
};

/**
 * 组装快照。任何一段缺失都记进 warnings 并让对应部分为空，
 * 但**不伪造数字**——页面据此显示「该部分不可用」。
 */
export const buildSnapshot = (input: {
  brand: string;
  baseMonth: string;
  dataCutoffMonth: string;
  projects: RawProjectCohort[];
  pool: RawPoolBand[];
  poolLabels: Record<string, string>;
  cities: CityRow[];
}): SnapshotPayload => {
  const projects = input.projects.map(projectSnapshotFrom);
  const pool = poolSnapshotFrom(input.pool, input.poolLabels);

  const warnings: string[] = [];
  const unlabeled = projects.find((item) => item.project === '未标记项目');
  if (unlabeled && unlabeled.dispatchCustomers > 0) {
    warnings.push(`有 ${unlabeled.dispatchCustomers} 个派单客户的项目未能识别，已归入「未标记项目」`);
  }
  const unusable = projects.filter((item) => !item.lag1.usable || !item.lag2.usable);
  if (unusable.length) {
    warnings.push(`${unusable.length} 个项目的样本未达标，其金额将按回退层级或不予给出`);
  }
  if (pool.unresolvedBands.length) {
    warnings.push(`历史待转化客户中有 ${pool.unresolvedBands.length} 个分层缺参数，合计金额暂不可用`);
  }
  if (!projects.length) {
    warnings.push('基准月没有可用的派单项目');
  }

  return {
    brand: input.brand,
    baseMonth: input.baseMonth,
    dataCutoffMonth: input.dataCutoffMonth,
    modelVersion: MODEL_VERSION,
    projects,
    pool,
    cities: input.cities,
    warnings,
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
