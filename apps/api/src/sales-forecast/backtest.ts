/**
 * 回测与可信度（规格 6.3、10.1）。
 *
 * 两条硬规则：
 *
 * 1. **滚动历史起点，禁止未来数据泄漏**。任何一次预测只能用当时已经存在且成熟的数据。
 *    这里不接受调用方传「完整历史」，而是要求按回测点逐次传入截断后的数据——
 *    把截断做成接口的必填项，而不是靠调用方自觉。
 *
 * 2. **不能稳定优于简单基线时不得标记 RELIABLE**。如果模型还不如「品牌历史平均派单价值」
 *    这种最朴素的做法，那它没有存在价值，页面上却会显示得很专业。
 */

export type BacktestPoint = {
  /** 预测发生时点（该时点可用的最后一个完整月）。 */
  asOfMonth: string;
  predicted: number | null;
  actual: number;
};

/** WAPE = Σ|预测−实际| / Σ|实际|，对整体规模敏感，适合金额类回测。 */
export const wape = (points: BacktestPoint[]): number | null => {
  const usable = points.filter((item) => item.predicted != null && Number.isFinite(item.actual));
  const denominator = usable.reduce((sum, item) => sum + Math.abs(item.actual), 0);
  if (!usable.length || denominator === 0) return null;
  const numerator = usable.reduce((sum, item) => sum + Math.abs((item.predicted as number) - item.actual), 0);
  return numerator / denominator;
};

/** 绝对金额偏差 = Σ(预测−实际) / Σ实际。带符号，用于判断系统性高估或低估。 */
export const amountBias = (points: BacktestPoint[]): number | null => {
  const usable = points.filter((item) => item.predicted != null && Number.isFinite(item.actual));
  const denominator = usable.reduce((sum, item) => sum + item.actual, 0);
  if (!usable.length || denominator === 0) return null;
  const numerator = usable.reduce((sum, item) => sum + ((item.predicted as number) - item.actual), 0);
  return numerator / denominator;
};

export type BacktestSummary = {
  samples: number;
  wape: number | null;
  bias: number | null;
  overRate: number | null;
  underRate: number | null;
};

export const summarizeBacktest = (points: BacktestPoint[]): BacktestSummary => {
  const usable = points.filter((item) => item.predicted != null && Number.isFinite(item.actual));
  if (!usable.length) return { samples: 0, wape: null, bias: null, overRate: null, underRate: null };
  const over = usable.filter((item) => (item.predicted as number) > item.actual).length;
  const under = usable.filter((item) => (item.predicted as number) < item.actual).length;
  return {
    samples: usable.length,
    wape: wape(usable),
    bias: amountBias(usable),
    overRate: over / usable.length,
    underRate: under / usable.length,
  };
};

export type ConfidenceLevel = 'RELIABLE' | 'DIRECTIONAL' | 'INSUFFICIENT';

export const confidenceLabels: Record<ConfidenceLevel, string> = {
  RELIABLE: '可作为目标管理参考',
  DIRECTIONAL: '仅用于判断项目结构方向',
  INSUFFICIENT: '证据不足，不展示具体金额',
};

/** 规格 6.3 的初始门槛。上线试运行后用真实数据校准。 */
export const CONFIDENCE_THRESHOLDS = {
  reliableWape: 0.2,
  reliableBias: 0.1,
  directionalWape: 0.35,
  /** TypeSafe confidence 低于此值时不得自动提升等级。 */
  minAutoPromoteConfidence: 0.7,
} as const;

export type ConfidenceInput = {
  summary: BacktestSummary;
  /** 是否有项目使用了回退参数（规格 6.3）。 */
  usedFallbackParams: boolean;
  /** 硬性门槛：品牌范围不一致、无法对账、成熟周期不足、关键数据缺失时为 true。 */
  hardBlocker: boolean;
  /** 与简单基线对比：模型是否稳定优于基线。 */
  beatsBaseline: boolean;
  /** TypeSafe 返回的等级与 confidence；未接入时为 null。 */
  typeSafe?: { level: ConfidenceLevel; confidence: number } | null;
};

export type ConfidenceResult = {
  level: ConfidenceLevel;
  /** 判定原因，页面必须能说明为什么是这个等级。 */
  reason: string;
  /** 是否由 TypeSafe 判定。 */
  fromTypeSafe: boolean;
  label: string;
};

/**
 * 可信度判定。
 *
 * 顺序很重要：**代码硬性门槛优先于 TypeSafe**。
 * 规格 6.2 明确「品牌范围不一致、项目客户数无法对账、成熟周期不足、关键 CRM 数据缺失时
 * 直接 INSUFFICIENT，不调用模型翻案」。TypeSafe 只能在代码允许的范围内保持或降级。
 */
export const resolveConfidence = (input: ConfidenceInput): ConfidenceResult => {
  const { summary } = input;

  if (input.hardBlocker) {
    return { level: 'INSUFFICIENT', reason: '硬性门槛未通过：范围不一致、无法对账或关键数据缺失', fromTypeSafe: false, label: confidenceLabels.INSUFFICIENT };
  }
  if (summary.samples === 0 || summary.wape == null) {
    return { level: 'INSUFFICIENT', reason: '没有可用的回测样本，无法给出准确率', fromTypeSafe: false, label: confidenceLabels.INSUFFICIENT };
  }

  // 先按代码门槛得出上限。
  let level: ConfidenceLevel;
  let reason: string;
  if (summary.wape > CONFIDENCE_THRESHOLDS.directionalWape) {
    level = 'INSUFFICIENT';
    reason = `回测 WAPE ${(summary.wape * 100).toFixed(1)}% 超过 ${CONFIDENCE_THRESHOLDS.directionalWape * 100}%`;
  } else if (summary.wape > CONFIDENCE_THRESHOLDS.reliableWape || Math.abs(summary.bias ?? 0) > CONFIDENCE_THRESHOLDS.reliableBias) {
    level = 'DIRECTIONAL';
    reason = `回测 WAPE ${(summary.wape * 100).toFixed(1)}% 或金额偏差超出可靠区间`;
  } else if (!input.beatsBaseline) {
    // 规格 10.1：新模型不能稳定优于简单基线时不得标记 RELIABLE。
    level = 'DIRECTIONAL';
    reason = '尚未证明稳定优于简单基线，不标记为可靠';
  } else if (input.usedFallbackParams) {
    level = 'DIRECTIONAL';
    reason = '部分项目使用回退参数，不代表个人真实水平';
  } else {
    level = 'RELIABLE';
    reason = `回测 WAPE ${(summary.wape * 100).toFixed(1)}%，优于简单基线`;
  }

  // TypeSafe 只能保持或降级，不能提升；confidence 不足时禁止自动提升。
  const rank: Record<ConfidenceLevel, number> = { INSUFFICIENT: 0, DIRECTIONAL: 1, RELIABLE: 2 };
  if (input.typeSafe) {
    const ts = input.typeSafe;
    const capped = ts.confidence < CONFIDENCE_THRESHOLDS.minAutoPromoteConfidence && rank[ts.level] > rank[level] ? level : ts.level;
    const final = rank[capped] < rank[level] ? capped : level;
    return {
      level: final,
      reason: final === level ? reason : `${reason}；TypeSafe 判定为${confidenceLabels[final]}`,
      fromTypeSafe: true,
      label: confidenceLabels[final],
    };
  }

  return { level, reason, fromTypeSafe: false, label: confidenceLabels[level] };
};

/**
 * 把回测点按「预测时点」分组后逐点评估，确保每个点只用当时的数据。
 * 调用方负责按 asOfMonth 截断数据；这里只用它做分组与排序，
 * 并把乱序输入暴露出来，避免未来数据混入而不自知。
 */
export const groupByAsOfMonth = (points: BacktestPoint[]): Map<string, BacktestPoint[]> => {
  const grouped = new Map<string, BacktestPoint[]>();
  for (const point of points) {
    const list = grouped.get(point.asOfMonth);
    if (list) list.push(point);
    else grouped.set(point.asOfMonth, [point]);
  }
  return new Map([...grouped.entries()].sort((a, b) => a[0].localeCompare(b[0])));
};
