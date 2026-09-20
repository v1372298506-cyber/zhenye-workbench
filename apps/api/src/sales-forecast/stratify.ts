/**
 * 历史未成交客户分层（规格 4.3）。
 *
 * 全部历史未成交客户都保留在潜力池里，但**不能全部套用新派单客户的成交率**：
 * 派单 400 天没成交的客户，与刚派单 10 天的客户，转化概率不是一个量级。
 * 因此按距最近有效派单时间分层，每层用各自的成交率与客单价。
 *
 * 两条容易漏的规则：
 * 1. 客户在基准月重新派单时，必须从旧池移入新队列，否则同一客户被算两次。
 * 2. 365 天以上单列为「沉睡客户」——仍计入潜力池，但要用它自己那一层的参数。
 */

/** 分层边界，单位为「距最近有效派单的天数」。 */
export const AGE_BANDS = [
  { key: 'D0_30', label: '0—30 天', minDays: 0, maxDays: 30 },
  { key: 'D31_60', label: '31—60 天', minDays: 31, maxDays: 60 },
  { key: 'D61_90', label: '61—90 天', minDays: 61, maxDays: 90 },
  { key: 'D91_180', label: '91—180 天', minDays: 91, maxDays: 180 },
  { key: 'D181_365', label: '181—365 天', minDays: 181, maxDays: 365 },
  { key: 'D365_PLUS', label: '365 天以上（沉睡客户）', minDays: 366, maxDays: Number.POSITIVE_INFINITY },
] as const;

export type AgeBandKey = (typeof AGE_BANDS)[number]['key'];

export const bandOf = (days: number): AgeBandKey => {
  if (!Number.isFinite(days) || days < 0) return 'D0_30';
  const band = AGE_BANDS.find((item) => days >= item.minDays && days <= item.maxDays);
  return (band?.key ?? 'D365_PLUS') as AgeBandKey;
};

/** 距最近一次有效派单的天数（按北京时间自然日）。 */
export const daysSince = (lastDispatchedAt: string, asOf: string): number => {
  const dayOf = (iso: string) =>
    new Date(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso)).replace(/\//g, '-') + 'T00:00:00Z').getTime();
  return Math.max(0, Math.round((dayOf(asOf) - dayOf(lastDispatchedAt)) / 86_400_000));
};

export type HistoricalCustomer = {
  customerId: string;
  lastDispatchedAt: string;
};

export type BandParams = {
  /** 该层的历史条件成交率；null 表示样本不足，不可用。 */
  rate: number | null;
  /** 该层的成交客单价；null 表示样本不足，不可用。 */
  ticket: number | null;
};

export type BandResult = {
  key: AgeBandKey;
  label: string;
  customers: number;
  /** 该层预估金额；参数不可用时为 null。 */
  amount: number | null;
  /** 是否为沉睡客户层，页面需要单独提示。 */
  dormant: boolean;
};

/**
 * 按层计算历史待转化客户的潜力金额。
 *
 * `reDispatchedCustomerIds` 是在基准月重新派单的客户——他们已进入新队列，
 * 必须从历史池中排除，否则同一客户会同时贡献「基准月队列」与「历史池」两份金额。
 */
export const stratifyPotential = (
  customers: HistoricalCustomer[],
  paramsByBand: Partial<Record<AgeBandKey, BandParams>>,
  options: { asOf: string; reDispatchedCustomerIds?: Iterable<string> },
): { bands: BandResult[]; totalAmount: number | null; excludedCustomers: number } => {
  const reDispatched = new Set(options.reDispatchedCustomerIds ?? []);
  const kept = customers.filter((item) => !reDispatched.has(item.customerId));
  const excludedCustomers = customers.length - kept.length;

  const counts = new Map<AgeBandKey, number>();
  for (const item of kept) {
    const key = bandOf(daysSince(item.lastDispatchedAt, options.asOf));
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  let unresolved = false;
  const bands: BandResult[] = AGE_BANDS.map((band) => {
    const count = counts.get(band.key) ?? 0;
    const params = paramsByBand[band.key];
    const usable = count > 0 && params?.rate != null && params.ticket != null;
    if (count > 0 && !usable) unresolved = true;
    return {
      key: band.key,
      label: band.label,
      customers: count,
      amount: usable ? count * (params!.rate as number) * (params!.ticket as number) : null,
      dormant: band.key === 'D365_PLUS',
    };
  });

  // 任何一层有客户但缺参数，总额便不完整，返回 null 由页面说明缺少哪一层，
  // 而不是把该层当作 0 静默低估。
  const totalAmount = unresolved ? null : bands.reduce((sum, band) => sum + (band.amount ?? 0), 0);
  return { bands, totalAmount, excludedCustomers };
};

/**
 * 把「基准月队列贡献」与「历史待转化客户贡献」合成合计潜力。
 * 规格要求页面上三者分开展示，避免把存量复购误认为新派单直接产出。
 */
export const combinePotential = (queueAmount: number | null, historicalAmount: number | null) => ({
  queueAmount,
  historicalAmount,
  totalAmount: queueAmount == null || historicalAmount == null ? null : queueAmount + historicalAmount,
  complete: queueAmount != null && historicalAmount != null,
});
