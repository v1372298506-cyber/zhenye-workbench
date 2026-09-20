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
