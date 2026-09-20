import { describe, expect, it, vi } from 'vitest';
import {
  BacktestGatewayClient,
  backtestRecordsFor,
  defaultBacktestRange,
  monthsBetween,
  parseBacktestRange,
  runBacktest,
  summarizeRuns,
} from './backtest-runner';
import type { BacktestDataSource } from './backtest-runner';
import { accuracyView } from './forecast-view';
import type { ActualResponse, CohortsResponse } from './gateway-client';

/* ── 固定夹具：派单 1000 人，池化样本 3 万、新诊 300 人 / 600 万、复购 10 人 / 6 万 ──
 * 参数：首次成交率 300/30000 = 1%，客单价 6,000,000/300 = 20,000 → 200,000
 *       复购率 10/30000，复购客单价 60,000/10 = 6,000     → 2,000
 * 预测（每月，**含复购**）= 202,000；两月合计 404,000
 * 首次成交与复购是互斥划分，相加等于该 lag 的全部成交。
 */
const pooledLag = (multiplier = 1) => ({
  mature_customers: 30_000,
  first_customers: 300 * multiplier,
  first_amount: 6_000_000 * multiplier,
  repeat_customers: 10 * multiplier,
  repeat_amount: 60_000 * multiplier,
});

const cohortsFixture = (overrides: Partial<CohortsResponse> = {}): CohortsResponse => ({
  base_month: '2026-06',
  data_cutoff_month: '2026-06',
  base_dispatch: [{ project: '玻尿酸', dispatch_customers: 1000 }],
  parameters: [{ project: '玻尿酸', lag1: pooledLag(), lag2: pooledLag() }],
  totals: { dispatch_customers: 1000 },
  ...overrides,
});

type ActualOverrides = { lag1?: number | null; lag2?: number | null; repeat1?: number; repeat2?: number; maturity?: { lag1?: boolean; lag2?: boolean } };

/** 实际值：first_amount 是新诊、repeat_amount 是复购，两者相加才是全部成交。 */
const actualFixture = (overrides: ActualOverrides = {}): ActualResponse => {
  const lag1 = overrides.lag1 === undefined ? 210_000 : overrides.lag1;
  const lag2 = overrides.lag2 === undefined ? 205_000 : overrides.lag2;
  const repeat1 = overrides.repeat1 === undefined ? 9_000 : overrides.repeat1;
  const repeat2 = overrides.repeat2 === undefined ? 5_000 : overrides.repeat2;
  const block = (amount: number | null, repeat: number) => (amount == null ? null : { first_customers: 10, first_amount: amount, repeat_customers: 1, repeat_amount: repeat });
  const totalsBlock = (amount: number | null) => (amount == null ? null : { first_customers: 10, first_amount: amount });
  return {
    base_month: '2026-06',
    observed_through: '2026-08',
    maturity: { lag1: true, lag2: true, ...overrides.maturity },
    by_project: [{ project: '玻尿酸', dispatch_customers: 1000, lag1: block(lag1, repeat1), lag2: block(lag2, repeat2) }],
    // 与网关现状一致：totals 只累加首次成交，repeat 没进总量（所以要按 by_project 求和）
    totals: { dispatch_customers: 1000, lag1: totalsBlock(lag1), lag2: totalsBlock(lag2) },
  };
};

const sourceFixture = (options: { unitValue?: number | null; actual?: ActualResponse } = {}): BacktestDataSource & { calls: Array<{ kind: string; brand: string; baseMonth: string; dataCutoffMonth?: string }> } => {
  const calls: Array<{ kind: string; brand: string; baseMonth: string; dataCutoffMonth?: string }> = [];
  return {
    calls,
    cohorts: async (input) => { calls.push({ kind: 'cohorts', ...input }); return cohortsFixture({ base_month: input.baseMonth }); },
    actual: async (input) => { calls.push({ kind: 'actual', brand: input.brand, baseMonth: input.baseMonth }); return options.actual ?? actualFixture(); },
    brandUnitValue: async (input) => { calls.push({ kind: 'baseline', brand: input.brand, baseMonth: input.endMonth }); return options.unitValue === undefined ? 100 : options.unitValue; },
  };
};

describe('预测必须带基准月的数据截止上界（防未来数据泄漏）', () => {
  it('逐月回测时，每个月的预测请求都以该月作为 cutoff', async () => {
    const source = sourceFixture();
    await runBacktest({ brands: ['ZHENYAN'], months: ['2026-01', '2026-02', '2026-03'], source, write: async () => undefined });
    const cohortsCalls = source.calls.filter((call) => call.kind === 'cohorts');
    expect(cohortsCalls.map((call) => call.baseMonth)).toEqual(['2026-01', '2026-02', '2026-03']);
    expect(cohortsCalls.map((call) => call.dataCutoffMonth)).toEqual(['2026-01', '2026-02', '2026-03']);
    // 漏传就退回默认的「最后一个完整月」，回测会因为看到未来成交而准得离谱
    expect(cohortsCalls.every((call) => call.dataCutoffMonth === call.baseMonth)).toBe(true);
  });

  it('真正打网关时，请求体里也必须带 data_cutoff_month = base_month', async () => {
    const previous = { url: process.env.CRM_GATEWAY_URL, token: process.env.CRM_GATEWAY_TOKEN };
    process.env.CRM_GATEWAY_URL = 'https://gateway.test';
    process.env.CRM_GATEWAY_TOKEN = 'test-token';
    const bodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: { body: string }) => {
      bodies.push(JSON.parse(init.body) as Record<string, unknown>);
      return { ok: true, json: async () => cohortsFixture() };
    }) as unknown as typeof fetch);
    try {
      const client = new BacktestGatewayClient();
      await client.cohorts({ brand: 'ZHENYAN', baseMonth: '2026-03', dataCutoffMonth: '2026-03' });
      expect(bodies[0]).toEqual({ brand: 'ZHENYAN', base_month: '2026-03', data_cutoff_month: '2026-03' });
    } finally {
      vi.unstubAllGlobals();
      if (previous.url === undefined) delete process.env.CRM_GATEWAY_URL; else process.env.CRM_GATEWAY_URL = previous.url;
      if (previous.token === undefined) delete process.env.CRM_GATEWAY_TOKEN; else process.env.CRM_GATEWAY_TOKEN = previous.token;
    }
  });

  it('串行执行：每个月的预测、实际、基线顺序发生，不做并发', async () => {
    const source = sourceFixture();
    await runBacktest({ brands: ['ZHENYAN'], months: ['2026-01'], source, write: async () => undefined });
    expect(source.calls.map((call) => call.kind)).toEqual(['cohorts', 'actual', 'baseline']);
  });
});

describe('成熟度：未走完的队列不能当成实际为零', () => {
  it('lag2 未成熟时该点被跳过，也不计入两月合计', () => {
    const built = backtestRecordsFor({ brand: 'ZHENYAN', baseMonth: '2026-06', predicted: { lag1: 200_000, lag2: 200_000 }, actual: actualFixture({ maturity: { lag1: true, lag2: false }, lag2: 0 }), baseline: 100_000 });
    expect(built.records.map((record) => record.lag)).toEqual([1]);
    expect(built.points.map((item) => item.lag)).toEqual([1]);
    expect(built.skipped.map((item) => item.lag)).toEqual([2, 0]);
    expect(built.skipped[0].reason).toContain('尚未成熟');
    expect(built.skipped[1].reason).toContain('两月合计');
    // 未成熟的 0 绝不能进 WAPE
    expect(built.records.some((record) => record.wape === 0)).toBe(false);
  });

  it('整个基准月都不成熟时一条都不记，只留跳过原因', () => {
    const built = backtestRecordsFor({ brand: 'ZHENYAN', baseMonth: '2026-06', predicted: { lag1: 200_000, lag2: 200_000 }, actual: actualFixture({ maturity: { lag1: false, lag2: false }, lag1: 0, lag2: 0 }), baseline: 100_000 });
    expect(built.records).toEqual([]);
    expect(built.points).toEqual([]);
    expect(built.skipped).toHaveLength(3);
  });

  it('两个 lag 都成熟时给出三条：第 1 月、第 2 月、两月合计', () => {
    // 预测（含复购）202,000/月；实际（首次 210,000 + 复购 9,000）219,000
    const built = backtestRecordsFor({ brand: 'ZHENYAN', baseMonth: '2026-06', predicted: { lag1: 202_000, lag2: 202_000 }, actual: actualFixture(), baseline: 100_000 });
    expect(built.records.map((record) => [record.lag, record.targetMonth])).toEqual([[1, '2026-07'], [2, '2026-08'], [0, '2026-07~2026-08']]);
    const [lag1, lag2, combined] = built.records;
    expect(lag1.wape).toBeCloseTo(Math.abs(202_000 - 219_000) / 219_000, 6);
    expect(lag2.wape).toBeCloseTo(Math.abs(202_000 - 210_000) / 210_000, 6);
    expect(combined.wape).toBeCloseTo(Math.abs(404_000 - 429_000) / 429_000, 6);
    expect(combined.samples).toBe(1000);
    // 基线：单月 100,000，两月合计 200,000
    expect(lag1.baselineWape).toBeCloseTo(Math.abs(100_000 - 219_000) / 219_000, 6);
    expect(combined.baselineWape).toBeCloseTo(Math.abs(200_000 - 429_000) / 429_000, 6);
  });

  it('预测与实际都取含复购口径：任一侧退回首次成交都会让这两个数对不上', () => {
    const predicted = { lag1: 202_000, lag2: 202_000 }; // 200,000 首次 + 2,000 复购
    const built = backtestRecordsFor({ brand: 'ZHENYAN', baseMonth: '2026-06', predicted, actual: actualFixture(), baseline: 100_000 });
    const [lag1] = built.points;
    // 实际 = 首次 210,000 + 复购 9,000
    expect(lag1.point).toMatchObject({ predicted: 202_000, actual: 219_000 });
    // 只要哪一侧退回「只算首次成交」，这两个断言就会失败
    expect(lag1.point.predicted).not.toBe(200_000);
    expect(lag1.point.actual).not.toBe(210_000);
    expect(built.records[0].wape).toBeCloseTo(17_000 / 219_000, 6);
  });

  it('实际值取数：totals 齐了直取总量，只有 by_project 时求和，两处都缺才跳过', () => {
    // 1) totals 带 repeat（网关补齐后的正道）
    const withTotalsRepeat = actualFixture();
    withTotalsRepeat.totals!.lag1 = { first_customers: 10, first_amount: 210_000, repeat_customers: 1, repeat_amount: 9_000 };
    withTotalsRepeat.by_project = [];
    const fromTotals = backtestRecordsFor({ brand: 'ZHENYAN', baseMonth: '2026-06', predicted: { lag1: 202_000, lag2: 202_000 }, actual: withTotalsRepeat, baseline: 100_000 });
    expect(fromTotals.points[0].point.actual).toBe(219_000);

    // 2) totals 只有首次成交、没有 repeat：不能只拿首次成交充数（会导致口径不一致），跳过该点
    const totalsOnly = actualFixture();
    totalsOnly.by_project = [];
    const skipped = backtestRecordsFor({ brand: 'ZHENYAN', baseMonth: '2026-06', predicted: { lag1: 202_000, lag2: 202_000 }, actual: totalsOnly, baseline: 100_000 });
    expect(skipped.points).toEqual([]);
    expect(skipped.records).toEqual([]);
    expect(skipped.skipped.map((item) => item.lag)).toEqual([1, 2, 0]);
  });

  it('没有可用预测（参数缺失）时跳过，不把缺失当成 0', () => {
    const built = backtestRecordsFor({ brand: 'ZHENYAN', baseMonth: '2026-06', predicted: { lag1: null, lag2: 200_000 }, actual: actualFixture(), baseline: 100_000 });
    // 第 1 月没有可用预测，两月合计也随之算不出来，两个点都跳过
    expect(built.records.map((record) => record.lag)).toEqual([2]);
    expect(built.skipped.map((item) => item.lag).sort()).toEqual([0, 1]);
    expect(built.skipped[0].reason).toContain('没有可用预测');
  });

  it('基线取不到时不给基线误差，而不是拿 0 当基线', () => {
    const built = backtestRecordsFor({ brand: 'ZHENYAN', baseMonth: '2026-06', predicted: { lag1: 200_000, lag2: 200_000 }, actual: actualFixture(), baseline: null });
    expect(built.records.every((record) => record.baselineWape === null)).toBe(true);
    expect(built.baselinePoints).toEqual([]);
  });
});

describe('汇总与基线对照', () => {
  it('模型不如基线时 beatsBaseline 为 false，可信度不得为 RELIABLE', async () => {
    // 基线 = 1000 人 × 207 元/人 = 207,000（贴近实际），模型预测 200,000 → 模型更差
    const source = sourceFixture({ unitValue: 207 });
    const written: Array<{ lag: number; baselineWape: number | null }> = [];
    const result = await runBacktest({ brands: ['ZHENYAN'], months: ['2026-06'], source, write: async (record) => { written.push(record); } });
    expect(result.records).toHaveLength(3);

    const rows = result.records.map((record) => ({ asOfMonth: record.asOfMonth, targetMonth: record.targetMonth, lag: record.lag, wape: record.wape, amountBias: record.amountBias, samples: record.samples, baselineWape: record.baselineWape }));
    const view = accuracyView(rows);
    expect(view.overall?.beatsBaseline).toBe(false);
    expect(view.confidence.level).not.toBe('RELIABLE');
    expect(view.confidence.reason).toContain('不标记为可靠');
    // 汇总里也要能看出「不优于基线」
    const summary = summarizeRuns(result.records.map((record) => ({ brand: 'ZHENYAN' as const, lag: record.lag, point: { asOfMonth: record.asOfMonth, predicted: 200_000, actual: 210_000 } })), []);
    expect(summary.length).toBeGreaterThan(0);
  });

  it('模型明显优于基线时可以进入可靠区间', async () => {
    // 基线 = 1000 × 100 = 100,000，离实际很远；模型预测 200,000 更接近
    const source = sourceFixture({ unitValue: 100 });
    const result = await runBacktest({ brands: ['ZHENYAN'], months: ['2026-06'], source, write: async () => undefined });
    const rows = result.records.map((record) => ({ asOfMonth: record.asOfMonth, targetMonth: record.targetMonth, lag: record.lag, wape: record.wape, amountBias: record.amountBias, samples: record.samples, baselineWape: record.baselineWape }));
    const view = accuracyView(rows);
    expect(view.overall?.beatsBaseline).toBe(true);
    expect(view.confidence.level).toBe('RELIABLE');
  });

  it('汇总按品牌与 lag 分开，样本量带上', async () => {
    const source = sourceFixture();
    const result = await runBacktest({ brands: ['ZHENYAN', 'YEMEI'], months: ['2026-05', '2026-06'], source, write: async () => undefined });
    expect(result.summary.map((row) => `${row.brand}:${row.lag}`)).toEqual(['YEMEI:0', 'YEMEI:1', 'YEMEI:2', 'ZHENYAN:0', 'ZHENYAN:1', 'ZHENYAN:2']);
    const zhenyanLag1 = result.summary.find((row) => row.brand === 'ZHENYAN' && row.lag === 1)!;
    expect(zhenyanLag1.model.samples).toBe(2);
    expect(zhenyanLag1.baseline?.samples).toBe(2);
  });

  it('单月取数失败不中断整段回测，失败月份单独记下来', async () => {
    const source: BacktestDataSource = {
      cohorts: async (input) => { if (input.baseMonth === '2026-02') throw new Error('网关 503'); return cohortsFixture({ base_month: input.baseMonth }); },
      actual: async () => actualFixture(),
      brandUnitValue: async () => 100,
    };
    const result = await runBacktest({ brands: ['ZHENYAN'], months: ['2026-01', '2026-02', '2026-03'], source, write: async () => undefined });
    expect(result.failures.map((item) => item.baseMonth)).toEqual(['2026-02']);
    expect(result.records.filter((record) => record.asOfMonth === '2026-01')).toHaveLength(3);
    expect(result.records.filter((record) => record.asOfMonth === '2026-03')).toHaveLength(3);
    expect(result.skipped.some((item) => item.reason.includes('取数失败'))).toBe(true);
  });

  it('写库调用与记录数一致（幂等键由 store 负责）', async () => {
    const source = sourceFixture();
    const written: Array<{ brand: string; lag: number; targetMonth: string }> = [];
    const result = await runBacktest({ brands: ['ZHENYAN'], months: ['2026-05', '2026-06'], source, write: async (record) => { written.push(record); } });
    expect(written).toHaveLength(result.records.length);
    expect(written.map((record) => record.lag).sort()).toEqual([0, 0, 1, 1, 2, 2]);
  });
});

describe('区间', () => {
  it('默认区间是最近 12 个已成熟月份（M+2 必须已经走完）', () => {
    const range = defaultBacktestRange('2026-08');
    expect(range.to).toBe('2026-06');
    expect(range.from).toBe('2025-07');
    expect(monthsBetween(range.from, range.to)).toHaveLength(12);
  });

  it('超过 24 个月直接拒绝，不悄悄截断', () => {
    expect(parseBacktestRange({ from: '2024-01', to: '2026-06', cutoffMonth: '2026-08' })).toMatchObject({ ok: false });
    expect(parseBacktestRange({ from: '2025-07', to: '2026-06', cutoffMonth: '2026-08' })).toMatchObject({ ok: true });
  });

  it('起始晚于结束时报错', () => {
    expect(parseBacktestRange({ from: '2026-06', to: '2026-01', cutoffMonth: '2026-08' })).toMatchObject({ ok: false });
  });
});
