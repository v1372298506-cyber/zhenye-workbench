/**
 * 滚动回测运行器（规格 10.1）。
 *
 * 回测 = 对每个历史基准月 M，拿「**当时能算出的预测**」比对「**后来实际发生的**」。
 * 整件事只有一个致命风险：**未来数据泄漏**。只要预测那一步看到了 M+1/M+2 的成交，
 * 回测就会准得离谱，而且从数字上完全看不出来——所以：
 *
 * 1. 预测调 `/v1/forecast-cohorts` 时**必须**带 `data_cutoff_month = M`。
 *    不传的话网关默认用「最后一个完整月」，参数就会包含预测窗口内的成交。
 *    `BacktestDataSource` 的入参把 cutoff 做成必填，不给「忘了传」留任何余地。
 * 2. **实际值只在 lag 成熟时才算数**：`maturity.lag1/lag2` 为 false 时字段是 0，
 *    那是「还没走完」而不是「实际为零」；该点直接跳过，不能记成「预测很准」。
 * 3. 基线（品牌整体池化人均 × 基准月派单客户数）只用截至 M 月末的池化历史，基线自己也不泄漏。
 * 4. **覆盖率必须与 WAPE 一起记录**：早期月份只有少数项目过样本门槛，
 *    「有 40% 派单量没算」和「模型不准」是两件事，回测必须能分开看。
 *
 * 串行执行：网关只有 3 个并发读槽，回测每月要打 2 次（预测 + 实际），并发只会撞限流。
 */

import { randomUUID } from 'node:crypto';
import { amountBias, summarizeBacktest, wape } from './backtest';
import type { BacktestPoint, BacktestSummary } from './backtest';
import { shiftMonth } from './cohort';
import { buildForecastView } from './forecast-view';
import { ForecastSnapshotClient, normalizeCohorts } from './gateway-normalize';
import type { ActualLag, ActualResponse, CohortsResponse } from './gateway-client';
import { MODEL_VERSION, buildSnapshot, coverageInputFrom } from './snapshot';
import type { ForecastBrand } from './scope';

/** 回测默认跨度与上限（规格 10.1 要求至少 6—12 个成熟月份）。 */
export const BACKTEST_DEFAULT_MONTHS = 12;
export const BACKTEST_MAX_MONTHS = 24;

export type BacktestRecord = {
  id: string;
  brand: ForecastBrand;
  modelVersion: string;
  /** 预测时点：当时可用的最后一个完整月，也就是被回测的基准月。 */
  asOfMonth: string;
  targetMonth: string;
  /** 1 / 2 对应第 1、2 个预测月；0 表示两月合计。 */
  lag: number;
  wape: number | null;
  amountBias: number | null;
  samples: number;
  baselineWape: number | null;
  /**
   * 这次预测覆盖了多少派单量（0—1）。**必须和 WAPE 一起看**：
   * 没有它，「有 40% 派单量没算」会被读成「模型误差 38%」，两件完全不同的事。
   */
  coverage: number | null;
};

export type SkippedPoint = { brand: ForecastBrand; baseMonth: string; lag: number; reason: string };

/* ── 月份工具 ──────────────────────────────────────────────────────────── */

export const monthsBetween = (from: string, to: string): string[] => {
  const months: string[] = [];
  for (let month = from; month <= to; month = shiftMonth(month, 1)) months.push(month);
  return months;
};

/**
 * 默认回测区间：截至「最后一个完整月」往前推两个月（M+2 必须已经走完），
 * 再取最近 12 个月。上限 24 个月，超过就拒绝而不是悄悄截断——
 * 悄悄截断会让人以为跑了自己要的那段。
 */
export const defaultBacktestRange = (cutoffMonth: string, months = BACKTEST_DEFAULT_MONTHS) => {
  const to = shiftMonth(cutoffMonth, -2);
  return { from: shiftMonth(to, -(months - 1)), to, months };
};

export const parseBacktestRange = (input: { from?: string; to?: string; cutoffMonth: string }) => {
  const fallback = defaultBacktestRange(input.cutoffMonth);
  const from = input.from ?? fallback.from;
  const to = input.to ?? fallback.to;
  const months = monthsBetween(from, to);
  if (!months.length) return { ok: false as const, error: `起始月 ${from} 晚于结束月 ${to}` };
  if (months.length > BACKTEST_MAX_MONTHS) return { ok: false as const, error: `区间跨 ${months.length} 个月，超过上限 ${BACKTEST_MAX_MONTHS} 个月` };
  return { ok: true as const, months, from, to };
};

/* ── 取数接口 ──────────────────────────────────────────────────────────── */

/**
 * 回测的取数口。`cohorts` 的 `dataCutoffMonth` 是**必填**：
 * 回测里唯一不能出错的一件事就是它（规格 10.1 禁止未来数据泄漏）。
 *
 * 没有「查品牌累计口径」这一项：基线改成用 cohorts 已经取到的池化参数直接算
 * （见 `brandUnitValueOf`），既同源同口径，也省掉每月一次 `/v1/query`。
 */
export type BacktestDataSource = {
  cohorts(input: { brand: ForecastBrand; baseMonth: string; dataCutoffMonth: string }): Promise<CohortsResponse>;
  actual(input: { brand: ForecastBrand; baseMonth: string }): Promise<ActualResponse>;
};

/**
 * 基线的「品牌人均成交金额」：**池化历史参数整体平均**。
 *
 *   Σ(首次成交金额 + 复购金额) ÷ Σ 成熟派单客户数
 *
 * 三个要点：
 * 1. **同源同口径**：分子分母都来自 `/v1/forecast-cohorts` 在 `cutoff = M` 下池化出来的
 *    历史队列（数据库口径），与模型的输入是同一批数；不像旧做法那样
 *    「OA 口径的人均 × 数据库口径的派单数」——跨口径的乘积看着合理，其实是错的。
 * 2. **天然防泄漏**：池化本身只含已成熟的队列，基线不会看到预测窗口内的成交。
 * 3. **零额外取数**：不再调 `/v1/query`（旧做法用 2000-01-01 起的 26 年窗口，
 *    既撑不住客户端 8 秒超时，也把 OA 报表接口当成了累计口径的来源）。
 *
 * 与模型的关系：**模型逐项目算**（每个项目各自的成交率 × 客单价），
 * 基线只有**一条品牌整体平均**。两者必须不同才有对照意义——只有一个项目时它会与模型重合，
 * 那时基线退化成「模型的无结构版本」，可比但区分度低。
 */
export const brandUnitValueOf = (cohorts: CohortsResponse): number | null => {
  let amount = 0;
  let customers = 0;
  for (const entry of Array.isArray(cohorts?.parameters) ? cohorts.parameters : []) {
    for (const lag of ['lag1', 'lag2'] as const) {
      const block = entry?.[lag];
      if (!block || block.mature_customers == null) continue;
      customers += Number(block.mature_customers ?? 0);
      amount += Number(block.first_amount ?? 0) + Number(block.repeat_amount ?? 0);
    }
  }
  return customers > 0 ? amount / customers : null;
};

/* ── 纯计算：一个基准月产出哪些回测点 ──────────────────────────────────── */

/**
 * 实际侧金额：**首次成交 + 复购**，与预测侧同口径（见 `predictedAmountsOf`）。
 *
 * 取数顺序与「口径必须一致」绑在一起：
 * 1. `totals.lagN` 里同时有首次成交与复购时直取总量——这是网关补齐 repeat 之后的正道；
 * 2. 否则按 `by_project` 求和（项目级四个字段是齐的）。
 *    **绕行说明**：`/v1/forecast-actual` 的 `totals.lagN` 目前只累加首次成交、没有 repeat_*，
 *    所以现在走的是这条；网关把 repeat 也累进 totals 之后应改回第 1 条，少一次求和。
 * 3. 都没有就返回 null（该点跳过）。
 *
 * 只有 totals 的首次成交、没有复购时**不返回首次成交**：那会让实际值少一块，
 * 与含复购的预测不同口径，WAPE 会被凭空抬高——宁可跳过这个点。
 */
const lagActualAmount = (actual: ActualResponse, lag: 1 | 2): number | null => {
  const key = lag === 1 ? 'lag1' : 'lag2';
  if (actual.maturity?.[key] !== true) return null;

  const totals = actual.totals?.[key];
  if (totals?.repeat_amount != null && totals?.first_amount != null) return Number(totals.first_amount) + Number(totals.repeat_amount);

  const blocks = (actual.by_project ?? []).map((item) => item[key]).filter((block) => block != null) as ActualLag[];
  if (blocks.length) {
    return blocks.reduce((sum, block) => sum + Number(block.first_amount ?? 0) + Number(block.repeat_amount ?? 0), 0);
  }
  return null;
};

/**
 * 预测侧：用 `formula.ts` 的口径算第 1、2 月与两月合计。
 *
 * **取含复购总潜力**（首次成交 + 复购），与页面首屏展示的数字同口径。
 * 为什么不按更省事的「只评首次成交」：可信度标签说的是页面上那个金额，
 * 而首屏核心数字之一就是两月含复购总潜力——用一个不含复购的 WAPE 去推它，
 * 用户看到「可靠」时会以为标签管的是含复购那个数。**标签必须覆盖它标注的东西。**
 *
 * 前提是网关已把 `first_*`（deal_type=0 新诊）与 `repeat_*`（deal_type=1 复购）
 * 拆成互斥的两块（相加等于该 lag 全部成交），否则这里的相加会把复购算两次——
 * 详见 `formula.ts` 里 `totalAmount` 的说明。
 * 与之配对的是 `lagActualAmount`：两侧必须同口径，改一处就要改另一处。
 */
export const predictedAmountsOf = (cohorts: CohortsResponse, baseMonth: string, dataCutoffMonth: string, brand: ForecastBrand) => {
  // 正常路径下 by_project 已由适配层配好对；万一拿到的是网关原始结构（没有走适配层，
  // 或者以后有人直接调网关客户端），这里再配一次，避免静默算出「没有可用预测」。
  const projects = cohorts.by_project?.length ? cohorts.by_project : normalizeCohorts(cohorts, brand, baseMonth).value.by_project ?? [];
  const document = buildSnapshot({
    brand,
    baseMonth,
    dataCutoffMonth,
    projects,
    pool: [],
    poolLabels: {},
    cities: [],
    // 品牌整体参数与覆盖计数同样要带上：回退决定「算了多少」，覆盖率把它说清楚。
    brandParameters: cohorts.brand_parameters,
    coverage: coverageInputFrom(cohorts.totals),
  });
  const view = buildForecastView(document);
  // totalAmount = 首次成交 + 复购（两者互斥，见 formula.ts）。
  return {
    lag1: view.lag1.totalAmount,
    lag2: view.lag2.totalAmount,
    /** 本次预测覆盖的派单量占比（含品牌整体回退之后）。 */
    coverage: { lag1: document.coverage?.share.lag1 ?? null, lag2: document.coverage?.share.lag2 ?? null },
  };
};

const pointOf = (predicted: number | null, actual: number | null): BacktestPoint[] =>
  predicted == null || actual == null ? [] : [{ asOfMonth: '', predicted, actual }];

/**
 * 一个基准月产出 1—3 条记录（lag1 / lag2 / lag0 两月合计）。
 * 任何一侧缺数就跳过该点并说明原因，**不记 0、不记「预测很准」**。
 */
export const backtestRecordsFor = (input: {
  brand: ForecastBrand;
  baseMonth: string;
  modelVersion?: string;
  predicted: { lag1: number | null; lag2: number | null };
  actual: ActualResponse | null;
  /** 该基准月的基线预测（单月窗口）；取不到时为 null。 */
  baseline: number | null;
  /** 本次预测的两个 lag 各覆盖了多少派单量（0—1）；读不到时为 null。 */
  coverage?: { lag1: number | null; lag2: number | null };
  idFor?: () => string;
}): { records: BacktestRecord[]; skipped: SkippedPoint[]; points: Array<{ lag: number; point: BacktestPoint }>; baselinePoints: Array<{ lag: number; point: BacktestPoint }> } => {
  const modelVersion = input.modelVersion ?? MODEL_VERSION;
  const month1 = shiftMonth(input.baseMonth, 1);
  const month2 = shiftMonth(input.baseMonth, 2);
  const skipped: SkippedPoint[] = [];
  const records: BacktestRecord[] = [];
  const points: Array<{ lag: number; point: BacktestPoint }> = [];
  const baselinePoints: Array<{ lag: number; point: BacktestPoint }> = [];
  const samples = Number(input.actual?.totals?.dispatch_customers ?? 0);

  const coverageOfLag = (lag: number) => (lag === 1 ? input.coverage?.lag1 ?? null : lag === 2 ? input.coverage?.lag2 ?? null : null);

  const push = (lag: number, targetMonth: string, predicted: number | null, actual: number | null, baseline: number | null, skipReason: string) => {
    if (actual == null) {
      skipped.push({ brand: input.brand, baseMonth: input.baseMonth, lag, reason: skipReason });
      return;
    }
    const usable = pointOf(predicted, actual);
    if (!usable.length) {
      skipped.push({ brand: input.brand, baseMonth: input.baseMonth, lag, reason: '该月没有可用预测（参数或派单结构缺失），无法评分' });
      return;
    }
    points.push({ lag, point: { ...usable[0], asOfMonth: input.baseMonth } });
    if (baseline != null) baselinePoints.push({ lag, point: { asOfMonth: input.baseMonth, predicted: baseline, actual } });
    records.push({
      id: input.idFor?.() ?? randomUUID(),
      brand: input.brand,
      modelVersion,
      asOfMonth: input.baseMonth,
      targetMonth,
      lag,
      wape: wape(usable),
      amountBias: amountBias(usable),
      samples,
      baselineWape: baseline == null ? null : wape([{ asOfMonth: input.baseMonth, predicted: baseline, actual }]),
      // 两月合计取两个 lag 里较小的覆盖率：任一月没算全，合计量就不是全量。
      coverage: lag === 0
        ? (input.coverage?.lag1 == null || input.coverage?.lag2 == null ? null : Math.min(input.coverage.lag1, input.coverage.lag2))
        : coverageOfLag(lag),
    });
  };

  const actual1 = input.actual ? lagActualAmount(input.actual, 1) : null;
  const actual2 = input.actual ? lagActualAmount(input.actual, 2) : null;
  const immature = (lag: 1 | 2) => input.actual != null && input.actual.maturity?.[lag === 1 ? 'lag1' : 'lag2'] !== true;

  push(1, month1, input.predicted.lag1, actual1, input.baseline, immature(1) ? '第 1 月队列尚未成熟（数据还没走完，不是实际为零）' : '网关未返回第 1 月实际成交');
  push(2, month2, input.predicted.lag2, actual2, input.baseline, immature(2) ? '第 2 月队列尚未成熟（数据还没走完，不是实际为零）' : '网关未返回第 2 月实际成交');

  // 两月合计：两个 lag 都成熟才有意义，否则合计量会被未成熟的那一半压低。
  // 基线的合计量按单月基线的两倍：模型这边也是两个月相加，两边必须同一个窗口，
  // 否则基线只预测了一个月的量，模型会永远「优于基线」，那条可靠门槛就失效了。
  const combinedSkip = immature(1) || immature(2) ? '两月合计里有 lag 尚未成熟' : '两月合计缺实际成交';
  if (actual1 != null && actual2 != null) {
    push(0, `${month1}~${month2}`, input.predicted.lag1 == null || input.predicted.lag2 == null ? null : input.predicted.lag1 + input.predicted.lag2, actual1 + actual2, input.baseline == null ? null : input.baseline * 2, combinedSkip);
  } else {
    skipped.push({ brand: input.brand, baseMonth: input.baseMonth, lag: 0, reason: combinedSkip });
  }

  return { records, skipped, points, baselinePoints };
};

export type BacktestSummaryRow = {
  brand: ForecastBrand;
  lag: number;
  model: BacktestSummary;
  baseline: BacktestSummary | null;
  /** 该品牌该 lag 的平均覆盖率（按回测样本量加权）；没有覆盖率记录时为 null。 */
  coverage: number | null;
};

/** 各品牌各 lag 的汇总：WAPE、金额偏差、样本数与基线对照（用 backtest.ts 的现成函数）。 */
export const summarizeRuns = (
  points: Array<{ brand: ForecastBrand; lag: number; point: BacktestPoint }>,
  baselinePoints: Array<{ brand: ForecastBrand; lag: number; point: BacktestPoint }>,
  coveragePoints: Array<{ brand: ForecastBrand; lag: number; coverage: number | null; weight: number }> = [],
): BacktestSummaryRow[] => {
  const keys = [...new Set(points.map((item) => `${item.brand}:${item.lag}`))].sort();
  return keys.map((key) => {
    const [brand, lag] = key.split(':');
    const model = summarizeBacktest(points.filter((item) => `${item.brand}:${item.lag}` === key).map((item) => item.point));
    const baseline = baselinePoints.filter((item) => `${item.brand}:${item.lag}` === key);
    // 覆盖率按样本量加权：样本越大，那个月的覆盖情况越该被听见。
    const covers = coveragePoints.filter((item) => `${item.brand}:${item.lag}` === key && item.coverage != null);
    const weight = covers.reduce((sum, item) => sum + item.weight, 0);
    return {
      brand: brand as ForecastBrand,
      lag: Number(lag),
      model,
      baseline: baseline.length ? summarizeBacktest(baseline.map((item) => item.point)) : null,
      coverage: covers.length && weight ? covers.reduce((sum, item) => sum + (item.coverage as number) * item.weight, 0) / weight : null,
    };
  });
};

/* ── 运行 ──────────────────────────────────────────────────────────────── */

export type BacktestRunResult = {
  records: BacktestRecord[];
  skipped: SkippedPoint[];
  /** 取数失败的月份；CLI 据此决定退出码，但已经算出来的月份照常汇总。 */
  failures: Array<{ brand: ForecastBrand; baseMonth: string; reason: string }>;
  summary: BacktestSummaryRow[];
  /** 每个基准月的预测/实际/基线，供 CLI 打印进度与排查。 */
  timeline: Array<{
    brand: ForecastBrand;
    baseMonth: string;
    predicted: ReturnType<typeof predictedAmountsOf>;
    actual: { lag1: number | null; lag2: number | null };
    baseline: number | null;
    mature: { lag1: boolean; lag2: boolean };
  }>;
};

export const runBacktest = async (input: {
  brands: ForecastBrand[];
  months: string[];
  source: BacktestDataSource;
  write: (record: BacktestRecord) => Promise<unknown>;
  log?: (line: string) => void;
  modelVersion?: string;
  /** 数据截止月，用于判断区间是否已经走完；缺省按最后一个月的 M+2 处理。 */
  cutoffMonth?: string;
}): Promise<BacktestRunResult> => {
  const log = input.log ?? (() => undefined);
  const result: BacktestRunResult = { records: [], skipped: [], failures: [], summary: [], timeline: [] };
  const flatPoints: Array<{ brand: ForecastBrand; lag: number; point: BacktestPoint }> = [];
  const flatBaselines: Array<{ brand: ForecastBrand; lag: number; point: BacktestPoint }> = [];
  const flatCoverage: Array<{ brand: ForecastBrand; lag: number; coverage: number | null; weight: number }> = [];
  const total = input.brands.length * input.months.length;
  let index = 0;

  for (const brand of input.brands) {
    for (const baseMonth of input.months) {
      index += 1;
      try {
        // 关键：cutoff 就是基准月本身。预测只能看到当时已经成熟的队列。
        const cohorts = await input.source.cohorts({ brand, baseMonth, dataCutoffMonth: baseMonth });
        const predicted = predictedAmountsOf(cohorts, baseMonth, baseMonth, brand);
        const actual = await input.source.actual({ brand, baseMonth });
        // 基线：品牌整体池化人均成交金额 × 基准月派单客户数（同源同口径，见 brandUnitValueOf）。
        const unitValue = brandUnitValueOf(cohorts);
        const dispatchCustomers = Number(cohorts.totals?.dispatch_customers ?? 0);
        const baseline = unitValue == null ? null : dispatchCustomers * unitValue;

        const built = backtestRecordsFor({ brand, baseMonth, predicted, actual, baseline, coverage: predicted.coverage, modelVersion: input.modelVersion });
        for (const record of built.records) await input.write(record);
        result.records.push(...built.records);
        result.skipped.push(...built.skipped);
        flatPoints.push(...built.points.map((item) => ({ brand, ...item })));
        flatBaselines.push(...built.baselinePoints.map((item) => ({ brand, ...item })));
        for (const record of built.records) flatCoverage.push({ brand, lag: record.lag, coverage: record.coverage, weight: record.samples });
        const mature = { lag1: actual?.maturity?.lag1 === true, lag2: actual?.maturity?.lag2 === true };
        const actualAmounts = { lag1: actual ? lagActualAmount(actual, 1) : null, lag2: actual ? lagActualAmount(actual, 2) : null };
        result.timeline.push({ brand, baseMonth, predicted, actual: actualAmounts, baseline, mature });

        const money = (value: number | null) => (value == null ? '—' : Math.round(value).toLocaleString('en-US'));
        const cover = predicted.coverage.lag1 == null || predicted.coverage.lag2 == null
          ? ''
          : `，覆盖 ${Math.round(predicted.coverage.lag1 * 100)}% / ${Math.round(predicted.coverage.lag2 * 100)}% 派单量`;
        log(`[${index}/${total}] ${brand} ${baseMonth}：预测 ${money(predicted.lag1)} / ${money(predicted.lag2)}，实际 ${money(actualAmounts.lag1)} / ${money(actualAmounts.lag2)}，基线 ${money(baseline)}${cover}${mature.lag1 ? '' : '（第 1 月未成熟，跳过）'}${mature.lag2 ? '' : '（第 2 月未成熟，跳过）'}`);
      } catch (error) {
        // 单月失败不中断整段回测：网关偶发 503 时，丢掉一个月比丢掉整段好。
        // 已经写入的行按唯一键幂等，重跑这一段会把缺的补齐。
        const reason = error instanceof Error ? error.message : String(error);
        result.failures.push({ brand, baseMonth, reason });
        result.skipped.push({ brand, baseMonth, lag: 1, reason: `取数失败：${reason}` }, { brand, baseMonth, lag: 2, reason: `取数失败：${reason}` });
        log(`[${index}/${total}] ${brand} ${baseMonth}：取数失败，跳过（${reason}）`);
      }
    }
  }

  result.summary = summarizeRuns(flatPoints, flatBaselines, flatCoverage);
  return result;
};

/* ── 生产环境的取数实现 ────────────────────────────────────────────────── */

const percent = (value: number | null) => (value == null ? '无样本' : `${(value * 100).toFixed(1)}%`);

export const formatSummary = (rows: BacktestSummaryRow[]): string[] =>
  rows.map((row) => {
    const baseline = row.baseline;
    const better = row.model.wape != null && baseline?.wape != null ? (row.model.wape < baseline.wape ? '优于基线' : '不优于基线') : '无法与基线比较';
    // summarizeBacktest 的 samples 是「参与评分的回测点数」，不是客户数，标签要说清楚。
    const coverage = row.coverage == null ? '覆盖率未知' : `覆盖 ${(row.coverage * 100).toFixed(0)}% 派单量`;
    return `  ${row.brand} lag=${row.lag}：WAPE ${percent(row.model.wape)}，金额偏差 ${percent(row.model.bias)}，回测点 ${row.model.samples} 个，${coverage}，基线 WAPE ${percent(baseline?.wape ?? null)}（${better}）`;
  });

/**
 * 实际的取数实现。两个调用都是串行的，调用方不要再加并发。
 * 预测走 `ForecastSnapshotClient`（它已经把 base_dispatch 与 parameters 配好对）。
 */
export class BacktestGatewayClient implements BacktestDataSource {
  constructor(private readonly forecast = new ForecastSnapshotClient()) {}

  async cohorts(input: { brand: ForecastBrand; baseMonth: string; dataCutoffMonth: string }): Promise<CohortsResponse> {
    return this.forecast.cohorts({ brand: input.brand }, input.baseMonth, input.dataCutoffMonth);
  }

  async actual(input: { brand: ForecastBrand; baseMonth: string }): Promise<ActualResponse> {
    return this.forecast.actual({ brand: input.brand }, input.baseMonth);
  }

  /** 预测取数留下的警示语（例如整月没有成熟样本），回测时一并播报。 */
  warningsFor(brand: ForecastBrand, baseMonth: string): string[] {
    return this.forecast.diagnosticsFor(brand, baseMonth).warnings;
  }
}
