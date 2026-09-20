/**
 * Top10 参数回退层级（规格 4.2）。
 *
 * 个人细分参数可能样本不足——**即使品牌总样本很大也不能忽略这一点**：
 * 品牌整体成交率高，不代表某个成员在某个项目上的少量样本可信。
 * 因此按三级回退，并且必须把实际用了哪一级如实带出来给页面显示，
 * 否则用户会把「品牌平均」当成「这个人的真实水平」。
 *
 * 三级都用不上时返回 null 而不是 0：0 会被当成「转化率为零」真实参与金额计算。
 */

import { SAMPLE_THRESHOLDS, meetsSampleThreshold } from './cohort';
import type { RateResult } from './cohort';
import type { ProjectParams } from './formula';

export type ParamSource = 'PERSONAL' | 'TOP10_POOL' | 'BRAND';

export const paramSourceLabels: Record<ParamSource, string> = {
  PERSONAL: '个人参数',
  TOP10_POOL: 'Top10整体回退',
  BRAND: '品牌项目回退',
};

/** 一层候选参数：该层的样本量与其对应的参数值。 */
export type ParamCandidate = {
  rate: RateResult;
  ticket: number | null;
  repeatRate: number | null;
  repeatTicket: number | null;
};

export type ResolvedParams = {
  params: ProjectParams;
  /** 实际采用的层级；三层都不达标时为 null。 */
  source: ParamSource | null;
  /** 说明为什么回退，供页面展示，避免只给一个标签。 */
  note: string;
};

const toParams = (candidate: ParamCandidate): ProjectParams => ({
  firstRate: candidate.rate.rate,
  firstTicket: candidate.ticket,
  repeatRate: candidate.repeatRate,
  repeatTicket: candidate.repeatTicket,
});

/**
 * 按「个人 → Top10 整体 → 品牌项目」顺序取第一个达标的参数。
 * 达标条件同时看成熟派单客户数与首次成交客户数（规格 4.2）。
 */
export const resolveParams = (candidates: { personal?: ParamCandidate; top10Pool?: ParamCandidate; brand?: ParamCandidate }): ResolvedParams => {
  const order: Array<[ParamSource, ParamCandidate | undefined]> = [
    ['PERSONAL', candidates.personal],
    ['TOP10_POOL', candidates.top10Pool],
    ['BRAND', candidates.brand],
  ];

  const reasons: string[] = [];
  for (const [source, candidate] of order) {
    if (!candidate) continue;
    if (meetsSampleThreshold(candidate.rate)) {
      return { params: toParams(candidate), source, note: reasons.length ? reasons.join('；') : '样本达标，使用本层参数' };
    }
    reasons.push(
      `${paramSourceLabels[source]}样本不足（成熟派单 ${candidate.rate.matureCustomers}/${SAMPLE_THRESHOLDS.minMatureCustomers}，首次成交 ${candidate.rate.convertedCustomers}/${SAMPLE_THRESHOLDS.minFirstBuyers}）`,
    );
  }

  return {
    params: { firstRate: null, firstTicket: null, repeatRate: null, repeatTicket: null },
    source: null,
    note: `${reasons.join('；')}；三层均不达标，不给金额`,
  };
};

/* ── 项目维度：项目参数 → 品牌整体参数 ────────────────────────────────── */

/**
 * 项目维度的参数来源层级。
 *
 * 为什么不复用上面的 `ParamSource`：那里的 `BRAND` 指的是**品牌同项目**参数
 * （个人链的第三级），而这里的回退目标是**品牌整体**（所有项目池在一起）。
 * 两个不同的人群共用一个 token，标签在两条链里必然有一条是错的。
 */
export type ProjectParamSource = 'PROJECT' | 'BRAND_POOL';

export const projectParamSourceLabels: Record<ProjectParamSource, string> = {
  PROJECT: '项目参数',
  BRAND_POOL: '品牌整体回退',
};

export type ResolvedProjectParams = {
  params: ProjectParams;
  /** 实际采用的层级；项目与品牌整体都不达标时为 null（调用方据此排除该项目）。 */
  source: ProjectParamSource | null;
  note: string;
};

/** 一层候选：参数本身 + 是否达标 + 为什么。 */
export type ProjectParamCandidate = { params: ProjectParams; usable: boolean; note: string };

/**
 * 项目参数不够用时回退到品牌整体参数（同池化、同成熟边界、同互斥拆桶）。
 *
 * 这一步解决的是**覆盖缺口**：早期月份只有少数项目过样本门槛，其余项目若直接判缺失，
 * 就会被从总额里扣掉，形成系统性低估——而页面看起来只是「预估偏小」。
 * 回退把门槛外项目的派单量重新纳入，代价是这些项目用了品牌平均（可能高估或低估）。
 *
 * 只有**品牌整体也不可用**时才返回 null 来源，此时才排除并在页面上登记。
 */
export const resolveProjectParams = (candidates: { project?: ProjectParamCandidate; brandPool?: ProjectParamCandidate }): ResolvedProjectParams => {
  const project = candidates.project;
  if (project?.usable) return { params: project.params, source: 'PROJECT', note: project.note };

  const brandPool = candidates.brandPool;
  const missing = project ? project.note || '项目参数样本不足' : '该项目没有可用参数';
  if (brandPool?.usable) {
    return {
      params: brandPool.params,
      source: 'BRAND_POOL',
      // 标明样本来自品牌整体而不是这个项目——否则页面会把它读成该项目的真实水平
      note: `${missing}，已回退到品牌整体参数（样本为该品牌全部项目合计，不代表该项目的真实水平）`,
    };
  }
  return { params: { firstRate: null, firstTicket: null, repeatRate: null, repeatTicket: null }, source: null, note: `${missing}；品牌整体参数也不可用，不给金额` };
};

/**
 * 项目维度各回退层级各占多少。品牌整体回退占比越高，页面越不能把这些项目的数字
 * 当作该项目自身的水平——它们用的是品牌平均。
 */
export const summarizeProjectSources = (items: Array<{ source: ProjectParamSource | null }>) => {
  const counts: Record<string, number> = { PROJECT: 0, BRAND_POOL: 0, UNRESOLVED: 0 };
  for (const item of items) counts[item.source ?? 'UNRESOLVED'] += 1;
  const total = items.length;
  return {
    counts,
    brandPoolShare: total ? counts.BRAND_POOL / total : null,
    unresolvedShare: total ? counts.UNRESOLVED / total : null,
  };
};

/**
 * 统计一批项目里各回退层级各占多少（规格 6.2 的 TypeSafe 输入之一）。
 * 回退占比越高，结果越不能当作个人水平看。
 */
export const summarizeSources = (items: Array<{ source: ParamSource | null }>) => {
  const counts: Record<string, number> = { PERSONAL: 0, TOP10_POOL: 0, BRAND: 0, UNRESOLVED: 0 };
  for (const item of items) counts[item.source ?? 'UNRESOLVED'] += 1;
  const total = items.length;
  return {
    counts,
    personalShare: total ? counts.PERSONAL / total : null,
    fallbackShare: total ? (counts.TOP10_POOL + counts.BRAND) / total : null,
    unresolvedShare: total ? counts.UNRESOLVED / total : null,
  };
};
