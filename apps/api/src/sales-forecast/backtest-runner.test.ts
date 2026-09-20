import { describe, expect, it, vi } from 'vitest';
import {
  BacktestGatewayClient,
  backtestRecordsFor,
  brandUnitValueOf,
  defaultBacktestRange,
  monthsBetween,
  parseBacktestRange,
  runBacktest,
  summarizeRuns,
} from './backtest-runner';
import type { BacktestDataSource } from './backtest-runner';
import { accuracyView } from './forecast-view';
import type { ActualResponse, CohortsResponse } from './gateway-client';

/* ── 固定夹具：两个项目，让「逐项目的模型」与「品牌整体平均的基线」不重合 ──
 * 玻尿酸：派单 800，池化样本 3 万、新诊 300 人/600 万、复购 10 人/6 万
 *   模型 = 800 × (300/30000) × (6,000,000/300) + 800 × (10/30000) × (60,000/10) = 161,600
 * 眼部整形：派单 200，池化样本 1 万、新诊 100 人/100 万、无复购
 *   模型 = 200 × (100/10000) × (1,000,000/100) = 20,000
 * 模型两月各 181,600；基线人均 = (6,060,000 + 1,000,000) ÷ (30,000 + 10,000) = 176.5
 *   基线每月 = 1000 × 176.5 = 176,500（**与模型不同**，这正是对照的意义）
 */
const projectRow = (project: string, dispatch: number, lag: { mature: number; firstCustomers: number; firstAmount: number; repeatCustomers?: number; repeatAmount?: number }) => ({
  project,
  dispatch,
  lag1: { mature_customers: lag.mature, first_customers: lag.firstCustomers, first_amount: lag.firstAmount, repeat_customers: lag.repeatCustomers ?? 0, repeat_amount: lag.repeatAmount ?? 0 },
  lag2: { mature_customers: lag.mature, first_customers: lag.firstCustomers, first_amount: lag.firstAmount, repeat_customers: lag.repeatCustomers ?? 0, repeat_amount: lag.repeatAmount ?? 0 },
});

const cohortsWith = (rows: ReturnType<typeof projectRow>[]): CohortsResponse => ({
  base_month: '2026-06',
  data_cutoff_month: '2026-06',
  base_dispatch: rows.map((row) => ({ project: row.project, dispatch_customers: row.dispatch })),
  parameters: rows.map((row) => ({ project: row.project, lag1: row.lag1, lag2: row.lag2 })),
  totals: { dispatch_customers: rows.reduce((sum, row) => sum + row.dispatch, 0) },
});

const cohortsFixture = () => cohortsWith([
  projectRow('玻尿酸', 800, { mature: 30_000, firstCustomers: 300, firstAmount: 6_000_000, repeatCustomers: 10, repeatAmount: 60_000 }),
  projectRow('眼部整形', 200, { mature: 10_000, firstCustomers: 100, firstAmount: 1_000_000 }),
]);

/** 结构失衡的月份：低价值项目占了绝大多数派单量，品牌平均反而更接近该月实际。 */
const misweightedCohorts = () => cohortsWith([
  projectRow('玻尿酸', 900, { mature: 30_000, firstCustomers: 300, firstAmount: 6_000_000 }),
  projectRow('眼部整形', 100, { mature: 10_000, firstCustomers: 100, firstAmount: 4_000_000 }),
]);

type ActualOverrides = { lag1?: number | null; lag2?: number | null; repeat1?: number; repeat2?: number; maturity?: { lag1?: boolean; lag2?: boolean } };

/** 实际值：first_amount 是新诊、repeat_amount 是复购，两者相加才是全部成交。 */
const actualFixture = (overrides: ActualOverrides = {}): ActualResponse => {
  const lag1 = overrides.lag1 === undefined ? 190_000 : overrides.lag1;
  const lag2 = overrides.lag2 === undefined ? 185_000 : overrides.lag2;
  const repeat1 = overrides.repeat1 === undefined ? 8_000 : overrides.repeat1;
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

const sourceFixture = (options: { cohorts?: CohortsResponse; actual?: ActualResponse } = {}): BacktestDataSource & { calls: Array<{ kind: string; brand: string; baseMonth: string; dataCutoffMonth?: string }> } => {
  const calls: Array<{ kind: string; brand: string; baseMonth: string; dataCutoffMonth?: string }> = [];
  return {
    calls,
    cohorts: async (input) => { calls.push({ kind: 'cohorts', ...input }); return options.cohorts ?? cohortsFixture(); },
    actual: async (input) => { calls.push({ kind: 'actual', brand: input.brand, baseMonth: input.baseMonth }); return options.actual ?? actualFixture(); },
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

  it('每月只打网关两次（预测 + 实际），基线不再单独取数', async () => {
    const source = sourceFixture();
    await runBacktest({ brands: ['ZHENYAN'], months: ['2026-03'], source, write: async () => undefined });
    expect(source.calls.map((call) => call.kind)).toEqual(['cohorts', 'actual']);
  });
});

describe('基线：品牌整体池化人均 × 基准月派单客户数', () => {
  it('人均 = Σ(首次成交 + 复购) ÷ Σ成熟样本，且只用已成熟的池化历史', () => {
    // (6,000,000 + 60,000 + 1,000,000 + 0) ÷ (30,000 + 10,000) = 176.5
    expect(brandUnitValueOf(cohortsFixture())).toBeCloseTo(176.5, 6);
    // 没有成熟样本时给 null，不拿 0 当人均
    expect(brandUnitValueOf(cohortsWith([projectRow('玻尿酸', 100, { mature: 0, firstCustomers: 0, firstAmount: 0 })]) )).toBeNull();
    expect(brandUnitValueOf({ base_month: '2026-06', data_cutoff_month: '2026-06', base_dispatch: [], parameters: [], totals: { dispatch_customers: 0 } })).toBeNull();
  });

  it('基线与模型在数值上必须不同：模型逐项目，基线是一条品牌整体平均', async () => {
    const source = sourceFixture();
    const result = await runBacktest({ brands: ['ZHENYAN'], months: ['2026-06'], source, write: async () => undefined });
    const [entry] = result.timeline;
    // 模型：玻尿酸 161,600 + 眼部整形 20,000（各月）
    expect(entry.predicted).toMatchObject({ lag1: 181_600, lag2: 181_600 });
    // 基线：1000 × 176.5
    expect(entry.baseline).toBeCloseTo(176_500, 6);
    expect(entry.baseline).not.toBeCloseTo(entry.predicted.lag1 as number, 6);
    // 两月合计的基线还是单月的两倍（同窗口才可比）
    const combined = result.records.find((record) => record.lag === 0)!;
    expect(combined.baselineWape).toBeCloseTo(Math.abs(353_000 - 388_000) / 388_000, 6);
  });

  it('没有成熟样本时不编基线：baseline 与 baselineWape 都是 null', async () => {
    const empty = cohortsWith([projectRow('玻尿酸', 1000, { mature: 0, firstCustomers: 0, firstAmount: 0 })]);
    const source = sourceFixture({ cohorts: empty });
    const result = await runBacktest({ brands: ['ZHENYAN'], months: ['2026-06'], source, write: async () => undefined });
    expect(result.timeline[0].baseline).toBeNull();
    // 没有可用预测的点全部跳过，所以也不会有记录
    expect(result.records).toEqual([]);
  });
});

describe('覆盖率：把「没算全」和「算不准」分开', () => {
  const coldProject = projectRow('冷门项目', 200, { mature: 5, firstCustomers: 1, firstAmount: 5_000 });
  const bigProject = projectRow('玻尿酸', 800, { mature: 30_000, firstCustomers: 300, firstAmount: 6_000_000, repeatCustomers: 10, repeatAmount: 60_000 });
  const brandPool = { lag1: { mature_customers: 61_290, first_customers: 862, first_amount: 13_640_206.13, repeat_customers: 34, repeat_amount: 627_306.07 }, lag2: { mature_customers: 61_290, first_customers: 862, first_amount: 13_640_206.13, repeat_customers: 34, repeat_amount: 627_306.07 } };

  it('项目样本不足且没有品牌整体参数时，覆盖率如实低于 1', async () => {
    const source = sourceFixture({ cohorts: cohortsWith([bigProject, coldProject]) });
    const result = await runBacktest({ brands: ['ZHENYAN'], months: ['2026-06'], source, write: async () => undefined });
    // 1000 人里 200 人（冷门项目）没算进来
    expect(result.timeline[0].predicted.coverage).toMatchObject({ lag1: 0.8, lag2: 0.8 });
    // 每条记录都带上覆盖率；两月合计取两者的较小值
    expect(result.records.map((record) => record.coverage)).toEqual([0.8, 0.8, 0.8]);
    // 汇总里也能看到平均覆盖率
    expect(result.summary.find((row) => row.lag === 1)!.coverage).toBeCloseTo(0.8, 6);
  });

  it('有品牌整体参数时回退把覆盖缺口补上，覆盖率回到 1，金额也随之变大', async () => {
    const withoutPool = await runBacktest({ brands: ['ZHENYAN'], months: ['2026-06'], source: sourceFixture({ cohorts: cohortsWith([bigProject, coldProject]) }), write: async () => undefined });
    const withPool = await runBacktest({ brands: ['ZHENYAN'], months: ['2026-06'], source: sourceFixture({ cohorts: { ...cohortsWith([bigProject, coldProject]), brand_parameters: brandPool } }), write: async () => undefined });

    expect(withPool.timeline[0].predicted.coverage).toMatchObject({ lag1: 1, lag2: 1 });
    expect(withPool.records.every((record) => record.coverage === 1)).toBe(true);
    // 回退把冷门项目那 200 人的金额也算了进来（这正是覆盖缺口造成的低估）
    expect(withPool.timeline[0].predicted.lag1!).toBeGreaterThan(withoutPool.timeline[0].predicted.lag1!);
  });

  it('记录里写入覆盖率，供 /accuracy 与页面并排展示', async () => {
    const written: Array<{ lag: number; coverage: number | null }> = [];
    const source = sourceFixture({ cohorts: { ...cohortsWith([bigProject, coldProject]), brand_parameters: brandPool } });
    await runBacktest({ brands: ['ZHENYAN'], months: ['2026-06'], source, write: async (record) => { written.push(record); } });
    expect(written).toHaveLength(3);
    expect(written.every((record) => record.coverage === 1)).toBe(true);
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
    const built = backtestRecordsFor({ brand: 'ZHENYAN', baseMonth: '2026-06', predicted: { lag1: 202_000, lag2: 202_000 }, actual: actualFixture({ lag1: 210_000, lag2: 205_000, repeat1: 9_000 }), baseline: 100_000 });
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
    const built = backtestRecordsFor({ brand: 'ZHENYAN', baseMonth: '2026-06', predicted, actual: actualFixture({ lag1: 210_000, lag2: 205_000, repeat1: 9_000 }), baseline: 100_000 });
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
    withTotalsRepeat.totals!.lag1 = { first_customers: 10, first_amount: 190_000, repeat_customers: 1, repeat_amount: 8_000 };
    withTotalsRepeat.by_project = [];
    const fromTotals = backtestRecordsFor({ brand: 'ZHENYAN', baseMonth: '2026-06', predicted: { lag1: 202_000, lag2: 202_000 }, actual: withTotalsRepeat, baseline: 100_000 });
    expect(fromTotals.points[0].point.actual).toBe(198_000);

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
});

describe('汇总与基线对照', () => {
  it('模型明显优于基线时可以进入可靠区间', async () => {
    // 模型 181,600/月、基线 176,500/月，实际 198,000 / 190,000
    const source = sourceFixture();
    const result = await runBacktest({ brands: ['ZHENYAN'], months: ['2026-06'], source, write: async () => undefined });
    expect(result.records).toHaveLength(3);
    const rows = result.records.map((record) => ({ asOfMonth: record.asOfMonth, targetMonth: record.targetMonth, lag: record.lag, wape: record.wape, amountBias: record.amountBias, samples: record.samples, baselineWape: record.baselineWape }));
    const view = accuracyView(rows);
    expect(view.overall?.beatsBaseline).toBe(true);
    expect(view.confidence.level).toBe('RELIABLE');
  });

  it('模型不如基线时 beatsBaseline 为 false，可信度不得为 RELIABLE', async () => {
    // 结构失衡的月份：模型 220,000/月，品牌平均基线 250,000/月，实际 240,000/月
    // 模型 WAPE 8.3%（在可靠区间内），基线 4.2% → 模型不优于基线
    const source = sourceFixture({ cohorts: misweightedCohorts(), actual: actualFixture({ lag1: 240_000, lag2: 240_000, repeat1: 0, repeat2: 0 }) });
    const result = await runBacktest({ brands: ['ZHENYAN'], months: ['2026-06'], source, write: async () => undefined });
    const rows = result.records.map((record) => ({ asOfMonth: record.asOfMonth, targetMonth: record.targetMonth, lag: record.lag, wape: record.wape, amountBias: record.amountBias, samples: record.samples, baselineWape: record.baselineWape }));
    const view = accuracyView(rows);
    expect(view.overall?.beatsBaseline).toBe(false);
    // 注意是「不优于基线」这条理由拦下的，不是 WAPE/偏差超标
    expect(view.confidence.reason).toContain('不标记为可靠');
    expect(view.confidence.level).not.toBe('RELIABLE');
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
    const base = sourceFixture();
    const source: BacktestDataSource = {
      cohorts: async (input) => { if (input.baseMonth === '2026-02') throw new Error('网关 503'); return base.cohorts(input); },
      actual: async (input) => base.actual(input),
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
