import { describe, expect, it } from 'vitest';
import {
  BRAND_TARGET,
  accuracyView,
  asSnapshotDocument,
  buildForecastView,
  buildSprintView,
  channelParamSummary,
  channelRowsFrom,
  coverageView,
  formalTargetsFor,
  lagMaturityOf,
  latestPerTarget,
  lifetimeView,
  memberTarget,
  normalizeOverrides,
  paramCoverageOf,
  poolView,
  predictionMonthsOf,
  targetForecastSummaryOf,
  targetKeyOf,
  teamComparisonView,
  teamTarget,
  trialTargetView,
} from './forecast-view';
import type { SnapshotDocument } from './forecast-view';
import type { LagParams, ProjectSnapshot } from './snapshot';
import { forecastScopeFor } from './scope';
import type { ScopeActor, ScopeTeam } from './scope';

const lag = (overrides: Partial<LagParams> = {}): LagParams => ({
  firstRate: 0.01,
  firstTicket: 20_000,
  repeatRate: 0.005,
  repeatTicket: 10_000,
  matureCustomers: 1000,
  firstCustomers: 10,
  usable: true,
  note: '',
  ...overrides,
});

/** 没有可用参数的项目：参数是 null 而不是 0。 */
const unusableLag = (): LagParams => lag({ firstRate: null, firstTicket: null, repeatRate: null, repeatTicket: null, usable: false, matureCustomers: 12, firstCustomers: 1, note: '样本不足（成熟 12/30，成交 1/3）' });

const project = (overrides: Partial<ProjectSnapshot> = {}): ProjectSnapshot => ({ project: '玻尿酸', dispatchCustomers: 4000, lag1: lag(), lag2: lag(), ...overrides });

const document = (overrides: Partial<SnapshotDocument> = {}): SnapshotDocument => ({
  brand: 'ZHENYAN',
  baseMonth: '2026-06',
  dataCutoffMonth: '2026-08',
  modelVersion: 'v2.0.0',
  projects: [project()],
  pool: { bands: [], totalCustomers: 0, unresolvedBands: [] },
  cities: [],
  warnings: [],
  ...overrides,
});

describe('预测月份与成熟度', () => {
  it('第 1、2 预测月是基准月的后两个月', () => {
    expect(predictionMonthsOf('2026-06')).toEqual({ lag1: '2026-07', lag2: '2026-08' });
    expect(predictionMonthsOf('2026-12')).toEqual({ lag1: '2027-01', lag2: '2027-02' });
  });

  it('基准月取到数据截止月时两个 lag 都未成熟，页面必须能看出来', () => {
    expect(lagMaturityOf('2026-08', '2026-08')).toEqual({ lag1: { month: '2026-09', mature: false }, lag2: { month: '2026-10', mature: false } });
    expect(lagMaturityOf('2026-06', '2026-08')).toEqual({ lag1: { month: '2026-07', mature: true }, lag2: { month: '2026-08', mature: true } });
  });
});

describe('当前结构客观预估', () => {
  it('按「派单客户 × 成交率 × 客单价」逐项计算，复购单独一层', () => {
    const view = buildForecastView(document());
    expect(view.lag1.totalAmount).toBe(1_000_000); // 800,000 首次 + 200,000 复购
    expect(view.lag1.firstAmount).toBe(800_000);
    expect(view.lag1.repeatAmount).toBe(200_000);
    expect(view.lag1.complete).toBe(true);
    expect(view.lines[0].lag1.forecast.totalAmount).toBe(1_000_000);
  });

  it('两个月可以直接相加，且合计带复购', () => {
    const view = buildForecastView(document());
    expect(view.combined.firstAmount).toBe(1_600_000);
    expect(view.combined.totalAmount).toBe(2_000_000);
    expect(view.combined.complete).toBe(true);
  });

  it('参数缺失的项目不给金额，也不算成 0，并登记进 excluded', () => {
    const view = buildForecastView(document({ projects: [project(), project({ project: '眼部整形', dispatchCustomers: 500, lag1: unusableLag(), lag2: unusableLag() })] }));
    expect(view.lag1.totalAmount).toBe(1_000_000); // 只有玻尿酸计入
    expect(view.lag1.complete).toBe(false);
    expect(view.lag1.excludedProjects).toEqual([{ project: '眼部整形', dispatchCustomers: 500 }]);
    expect(view.lag1.excludedCustomers).toBe(500);
    expect(view.notes.join('；')).toContain('缺少可用参数');
  });

  it('所有项目都缺参数时给 null 而不是 0：0 会被读成「预估为零」', () => {
    const view = buildForecastView(document({ projects: [project({ lag1: unusableLag(), lag2: unusableLag() })] }));
    expect(view.lag1.totalAmount).toBeNull();
    expect(view.lag2.firstAmount).toBeNull();
    expect(view.combined.totalAmount).toBeNull();
    expect(view.lag1.complete).toBe(false);
    // 覆盖率也随之为空，不会拿 0 去比目标
    expect(coverageView(view.lag1.totalAmount, view.lag2.totalAmount, { month1: 1, month2: 1, source: 'BRAND_GOAL', sourceLabel: '', note: '' })).toBeNull();
  });

  it('项目人数试算只影响本次结果，并保留原始人数用于对比', () => {
    const view = buildForecastView(document(), { 玻尿酸: 1000 });
    expect(view.overridden).toBe(true);
    expect(view.lines[0].dispatchCustomers).toBe(1000);
    expect(view.lines[0].baselineCustomers).toBe(4000);
    expect(view.lag1.totalAmount).toBe(250_000);
    expect(view.notes.join('；')).toContain('试算');
  });

  it('父类归并按派单客户数而不是项目条数', () => {
    const view = buildForecastView(document({
      projects: [project({ project: '面部轮廓整形', dispatchCustomers: 100 }), project({ project: '吸脂整形', dispatchCustomers: 100 }), project({ project: '胶原', dispatchCustomers: 900 })],
    }));
    expect(view.structure.parentGroups.map((group) => [group.group, group.dispatchCustomers])).toEqual([['微整注射', 900], ['三大项', 200], ['其他', 0]]);
  });

  it('未标记项目单列出来，不静默混进其他父类', () => {
    const view = buildForecastView(document({ projects: [project(), project({ project: '未标记项目', dispatchCustomers: 37 })] }));
    expect(view.structure.unlabeled).toMatchObject({ project: '未标记项目', dispatchCustomers: 37 });
  });
});

describe('参数覆盖度与空快照', () => {
  it('统计每个 lag 可用参数的项目数与客户数', () => {
    const coverage = paramCoverageOf(document({ projects: [project(), project({ project: '眼部整形', dispatchCustomers: 500, lag2: unusableLag() })] }));
    expect(coverage.projects).toBe(2);
    expect(coverage.lag1).toMatchObject({ usableProjects: 2, usableCustomers: 4500, totalCustomers: 4500, share: 1 });
    expect(coverage.lag2).toMatchObject({ usableProjects: 1, usableCustomers: 4000, totalCustomers: 4500 });
    expect(coverage.lag2.share).toBeCloseTo(4000 / 4500, 6);
    // 快照里没有覆盖率明细（旧快照）时为 null，而不是编一个 0
    expect(coverage.snapshot).toBeNull();
    expect(coverage.projectsUsingBrandPool).toEqual({ lag1: 0, lag2: 0 });
  });

  it('payload 结构不对时补成空文档而不是抛异常', () => {
    const empty = asSnapshotDocument(null);
    expect(empty.projects).toEqual([]);
    expect(empty.baseMonth).toBe('');
    const damaged = asSnapshotDocument({ brand: 'ZHENYAN', baseMonth: '2026-06', projects: 'oops' });
    expect(damaged.projects).toEqual([]);
    expect(damaged.pool.bands).toEqual([]);
  });

  /**
   * 解析器是白名单：往 payload 加字段却忘了同步这里，会表现成
   * 「库里明明有、页面却说没有」。lifetime 上线时就踩过一次，
   * 所以这条测试锁住「能原样带出来」，而不是只测「不抛异常」。
   */
  it('payload 里的全周期产值要原样带出来，不能被白名单丢掉', () => {
    const row = { project: '玻尿酸', dispatch_customers: 100, converted_customers: 5, conversion_rate: 0.05, amount: 80000, per_capita: 800 };
    const doc = asSnapshotDocument({ brand: 'ZHENYAN', baseMonth: '2026-08', lifetime: [row] });
    expect(doc.lifetime).toEqual([row]);
    // 缺失或结构不对时是 undefined（页面据此显示「不可用」），不能补成空数组冒充「没有产值」
    expect(asSnapshotDocument({ brand: 'ZHENYAN' }).lifetime).toBeUndefined();
    expect(asSnapshotDocument({ brand: 'ZHENYAN', lifetime: 'oops' }).lifetime).toBeUndefined();
  });

  it('全周期产值按「高于全体人均 / 高于占比中位」划四象限', () => {
    const view = lifetimeView(asSnapshotDocument({
      brand: 'ZHENYAN', baseMonth: '2026-08',
      lifetime: [
        { project: '主力', dispatch_customers: 300, converted_customers: 30, conversion_rate: 0.1, amount: 600000, per_capita: 2000 },
        { project: '值得验证', dispatch_customers: 100, converted_customers: 10, conversion_rate: 0.1, amount: 200000, per_capita: 2000 },
        { project: '基本面', dispatch_customers: 300, converted_customers: 9, conversion_rate: 0.03, amount: 150000, per_capita: 500 },
        { project: '优化空间', dispatch_customers: 100, converted_customers: 3, conversion_rate: 0.03, amount: 50000, per_capita: 500 },
      ],
    }));
    // 全体人均 = 1,000,000 / 800 = 1250；占比中位 = (0.125 + 0.375) / 2 = 0.25
    expect(view?.averagePerCapita).toBeCloseTo(1250, 6);
    expect(view?.medianShare).toBeCloseTo(0.25, 6);
    const quadrant = Object.fromEntries((view?.rows ?? []).map((r) => [r.project, r.quadrant]));
    expect(quadrant).toEqual({ 主力: 'CORE', 值得验证: 'VERIFY', 基本面: 'BASE', 优化空间: 'TRIM' });
  });
});

describe('渠道冲刺潜力', () => {
  const channels = channelRowsFrom([
    {
      channel_id: '42',
      channel_name: '渠道A',
      rank: 1,
      deal_amount: 9_000_000,
      period_deal_amount: 900_000,
      dispatch_customers: 3000,
      projects: [
        { project: '玻尿酸', dispatch_customers: 2000, share: 0.6667 },
        { project: '眼部整形', dispatch_customers: 1000, share: 0.3333 },
      ],
    },
  ]);

  it('渠道项目带上父类，占比直接来自网关', () => {
    expect(channels[0].projects[0]).toEqual({ project: '玻尿酸', parentGroup: '其他', dispatchCustomers: 2000, share: 0.6667 });
    expect(channelRowsFrom([{ channel_id: '7', channel_name: '渠道B', rank: 2, deal_amount: 1, period_deal_amount: 1, dispatch_customers: 1, projects: [{ project: '胶原', dispatch_customers: 1, share: 1 }] }])[0].projects[0].parentGroup).toBe('微整注射');
  });

  it('保持派单客户总量不变，按渠道结构重新分配，并标出参数来源', () => {
    const doc = document({ projects: [project(), project({ project: '眼部整形', dispatchCustomers: 500, lag1: unusableLag(), lag2: unusableLag() })] });
    const sprint = buildSprintView(doc, channels[0], 4500);
    expect(sprint.baselineCustomers).toBe(4500);
    expect(sprint.lag1.projects.map((row) => Math.round(row.simulatedCustomers * 100) / 100)).toEqual([3000.15, 1499.85]);
    expect(sprint.lag1.projects.reduce((sum, row) => sum + row.simulatedCustomers, 0)).toBeCloseTo(4500, 6);
    // 眼部整形的品牌参数样本不足：不给金额，也不能被标成个人参数
    expect(sprint.lag1.projects[1].totalAmount).toBeNull();
    expect(sprint.lag1.projects[1].source).toBeNull();
    expect(sprint.lag1.projects[1].sourceLabel).toBe('无可用参数');
    // 参数来自快照里已解析的层级：这个项目自身样本达标 → PROJECT
    expect(sprint.lag1.projects[0].source).toBe('PROJECT');
    expect(sprint.lag1.projects[0].sourceLabel).toBe('项目参数');
    expect(sprint.lag1.totalAmount).toBeCloseTo(750_037.5, 4);
    expect(sprint.lag1.complete).toBe(false);
    expect(sprint.notes.join('；')).toContain('快照');
  });

  it('模板要带参数来源：哪几个渠道项目能用品牌参数、哪几个不能用', () => {
    const doc = document({ projects: [project(), project({ project: '眼部整形', dispatchCustomers: 500, lag1: unusableLag(), lag2: unusableLag() })] });
    const summary = channelParamSummary(doc, channels[0]);
    expect(summary.lag1).toEqual({ projects: 2, usable: 1, brandPool: 0, unresolved: 1 });
    expect(summary.lag2).toEqual({ projects: 2, usable: 1, brandPool: 0, unresolved: 1 });
    expect(summary.labels.BRAND_POOL).toBe('品牌整体回退');
    expect(summary.note).toContain('品牌整体回退');
  });

  it('渠道项目在品牌结构里不存在时不给金额：是 null，不是 0', () => {
    const doc = document({ projects: [] });
    const sprint = buildSprintView(doc, channels[0], 1000);
    expect(sprint.lag1.totalAmount).toBeNull();
    expect(sprint.combined.totalAmount).toBeNull();
    expect(sprint.lag1.complete).toBe(false);
    expect(sprint.lag1.excludedProjects).toHaveLength(2);
  });
});

describe('目标与覆盖率', () => {
  it('两个月合计只能对比两个月目标之和', () => {
    const coverage = coverageView(1_000_000, 1_000_000, { month1: 800_000, month2: 800_000, source: 'BRAND_GOAL', sourceLabel: '', note: '' });
    expect(coverage?.combined.target).toBe(1_600_000);
    expect(coverage?.combined.coverage).toBeCloseTo(1.25);
    expect(coverage?.month1.coverage).toBeCloseTo(1.25);
  });

  it('缺少任一月份的目标或金额时不给覆盖率，也不假设目标', () => {
    expect(coverageView(1_000_000, 1_000_000, { month1: 800_000, month2: null, source: 'NONE', sourceLabel: '', note: '' })).toBeNull();
    expect(coverageView(null, 1_000_000, { month1: 1, month2: 1, source: 'BRAND_GOAL', sourceLabel: '', note: '' })).toBeNull();
    expect(coverageView(1, 1, null)).toBeNull();
  });

  it('正式目标优先取品牌目标，再退到各团队目标之和，最后才用请求带入的值', () => {
    const base = { goals: [], brandGoals: [], brand: 'ZHENYAN' as const, months: { lag1: '2026-07', lag2: '2026-08' }, scope: { level: 'SELECTED_BRAND' as const, teamId: null }, actorId: 'u-sa', teamIdsInBrand: ['z-team-1'] };
    const brandGoals = [
      { month: '2026-07', brand: 'ZHENYAN', metricCode: 'gmv', target: 5_000_000 },
      { month: '2026-08', brand: 'ZHENYAN', metricCode: 'gmv', target: 4_800_000 },
    ];
    expect(formalTargetsFor({ ...base, brandGoals })).toMatchObject({ month1: 5_000_000, month2: 4_800_000, source: 'BRAND_GOAL' });

    const teamGoals = [
      { month: '2026-07', scope: 'TEAM', teamId: 'z-team-1', metricCode: 'gmv', target: 1000 },
      { month: '2026-08', scope: 'TEAM', teamId: 'z-team-1', metricCode: 'gmv', target: 2000 },
    ];
    expect(formalTargetsFor({ ...base, goals: teamGoals })).toMatchObject({ month1: 1000, month2: 2000, source: 'TEAM_GOAL_SUM' });
    expect(formalTargetsFor({ ...base, requested: { month1: 1234, month2: 1234 } })).toMatchObject({ month1: 1234, source: 'REQUEST' });
    expect(formalTargetsFor(base).source).toBe('NONE');
  });

  it('两个月目标来源不同时标成 MIXED，不假装是同一级', () => {
    const targets = formalTargetsFor({
      goals: [], brandGoals: [{ month: '2026-07', brand: 'ZHENYAN', metricCode: 'gmv', target: 5_000_000 }], brand: 'ZHENYAN',
      months: { lag1: '2026-07', lag2: '2026-08' }, scope: { level: 'SELECTED_BRAND', teamId: null }, actorId: 'u-sa', teamIdsInBrand: ['z-team-1'],
    });
    expect(targets.source).toBe('MIXED');
    expect(targets.note).toContain('未设置');
  });

  it('客资目标不能拿来对比成交金额，只有 gmv 参与', () => {
    const targets = formalTargetsFor({ goals: [{ month: '2026-07', scope: 'USER', userId: 'u-op', metricCode: 'valid_leads', target: 120 }], brandGoals: [], brand: 'ZHENYAN', months: { lag1: '2026-07', lag2: '2026-08' }, scope: { level: 'SELF', teamId: 'z-team-1' }, actorId: 'u-op', teamIdsInBrand: ['z-team-1'] });
    expect(targets.source).toBe('NONE');
  });

  it('组员看自己的目标，组长看本团队目标，且不会退到别人的目标', () => {
    const goals = [
      { month: '2026-07', scope: 'USER', userId: 'u-op', metricCode: 'gmv', target: 300_000 },
      { month: '2026-08', scope: 'USER', userId: 'u-op', metricCode: 'gmv', target: 300_000 },
      { month: '2026-07', scope: 'TEAM', teamId: 'z-team-1', metricCode: 'gmv', target: 900_000 },
      { month: '2026-08', scope: 'TEAM', teamId: 'z-team-1', metricCode: 'gmv', target: 900_000 },
    ];
    const months = { lag1: '2026-07', lag2: '2026-08' };
    expect(formalTargetsFor({ goals, brandGoals: [], brand: 'ZHENYAN', months, scope: { level: 'SELF', teamId: 'z-team-1' }, actorId: 'u-op', teamIdsInBrand: ['z-team-1'] })).toMatchObject({ month1: 300_000, source: 'USER_GOAL' });
    expect(formalTargetsFor({ goals, brandGoals: [], brand: 'ZHENYAN', months, scope: { level: 'TEAM', teamId: 'z-team-1' }, actorId: 'u-mgr', teamIdsInBrand: ['z-team-1'] })).toMatchObject({ month1: 900_000, source: 'TEAM_GOAL' });
    // 另一个团队的组长看不到本团队目标，也不会拿到别人的数字
    expect(formalTargetsFor({ goals, brandGoals: [], brand: 'ZHENYAN', months, scope: { level: 'TEAM', teamId: 'z-team-2' }, actorId: 'u-mgr-2', teamIdsInBrand: ['z-team-1', 'z-team-2'] }).source).toBe('NONE');
  });

  it('试算目标按每月同等金额处理，负数直接拒绝', () => {
    expect(trialTargetView(1_200_000)).toMatchObject({ month1: 1_200_000, month2: 1_200_000, source: 'TRIAL' });
    expect(trialTargetView('')).toBeNull();
    expect(trialTargetView(-1)).toBeNull();
    expect(trialTargetView('abc')).toBeNull();
  });
});

describe('历史待转化客户池', () => {
  it('参数齐的分层给金额，缺参数的分层不给，合计也不给', () => {
    const overview = poolView({
      totalCustomers: 300,
      unresolvedBands: ['D365_PLUS'],
      bands: [
        { band: 'D0_30', label: '0—30 天', customers: 200, rate: 0.05, ticket: 10_000, matureCustomers: 100 },
        { band: 'D365_PLUS', label: '365 天以上（沉睡客户）', customers: 100, rate: null, ticket: null, matureCustomers: 0 },
      ],
    });
    expect(overview.bands[0].estimate).toBe(100_000);
    expect(overview.bands[1].estimate).toBeNull();
    expect(overview.estimate).toBeNull();
    expect(overview.complete).toBe(false);
    expect(overview.note).toContain('365 天以上');
  });

  it('全部达标时给出合计', () => {
    const overview = poolView({ totalCustomers: 200, unresolvedBands: [], bands: [{ band: 'D0_30', label: '0—30 天', customers: 200, rate: 0.05, ticket: 10_000, matureCustomers: 100 }] });
    expect(overview.estimate).toBe(100_000);
    expect(overview.complete).toBe(true);
  });
});

describe('历史客户池的金额基数', () => {
  const band = (overrides: Record<string, unknown> = {}) => ({ band: 'D0_30', label: '0—30 天', customers: 200, unconvertedCustomers: 150, unconvertedEstimated: false, rate: 0.05, ticket: 10_000, matureCustomers: 100, ...overrides });

  it('金额基数用未成交客户数，不是该层全部派单客户数', () => {
    const overview = poolView({ totalCustomers: 200, pendingCustomers: 150, unresolvedBands: [], bands: [band() as never] });
    expect(overview.bands[0].estimate).toBe(75_000); // 150 × 0.05 × 10000
    expect(overview.totalCustomers).toBe(200);
    expect(overview.pendingCustomers).toBe(150);
    expect(overview.amountBaseEstimated).toBe(false);
    expect(overview.note).toContain('未成交客户数');
  });

  it('缺未成交数的层 用全部客户数兜底并标明会偏高，不静默当成相等', () => {
    const overview = poolView({ totalCustomers: 200, unresolvedBands: [], bands: [band({ unconvertedCustomers: undefined, unconvertedEstimated: true }) as never] });
    expect(overview.bands[0].estimate).toBe(100_000); // 回退到 200
    expect(overview.amountBaseEstimated).toBe(true);
    expect(overview.note).toContain('会偏高');
  });

  it('历史快照里根本没有这个字段时同样走兜底', () => {
    const legacy = { band: 'D0_30', label: '0—30 天', customers: 200, rate: 0.05, ticket: 10_000, matureCustomers: 100 } as never;
    const overview = poolView({ totalCustomers: 200, unresolvedBands: [], bands: [legacy] });
    expect(overview.bands[0].unconvertedCustomers).toBe(200);
    expect(overview.bands[0].unconvertedEstimated).toBe(true);
  });
});

describe('滚动回测', () => {
  it('没有回测记录时返回空并说明，不返回 0', () => {
    const view = accuracyView([]);
    expect(view.available).toBe(false);
    expect(view.rows).toEqual([]);
    expect(view.overall).toBeNull();
    expect(view.reason).toContain('没有滚动回测记录');
    expect(view.confidence.provisional).toBe(true);
    expect(view.confidence.level).toBe('INSUFFICIENT');
  });

  it('按样本量加权汇总 WAPE 与金额偏差，并与简单基线比较', () => {
    const view = accuracyView([
      { asOfMonth: '2026-04', targetMonth: '2026-05', lag: 1, wape: 0.1, amountBias: 0.05, samples: 30, baselineWape: 0.3 },
      { asOfMonth: '2026-05', targetMonth: '2026-06', lag: 1, wape: 0.2, amountBias: 0.15, samples: 10, baselineWape: 0.25 },
    ]);
    expect(view.available).toBe(true);
    expect(view.byLag[0]).toMatchObject({ lag: 1, samples: 40, modelBetterRows: 2, modelWorseRows: 0, beatsBaseline: true });
    expect(view.byLag[0].wape).toBeCloseTo(0.125);
    expect(view.overall?.baselineWape).toBeCloseTo(0.2875);
    // WAPE 12.5% ≤ 20%、偏差 7.5% ≤ 10%，且优于基线，才允许标为可靠
    expect(view.confidence.level).toBe('RELIABLE');
    expect(view.confidence.reason).toContain('优于简单基线');
  });

  it('WAPE 超过 35% 直接判为证据不足', () => {
    const view = accuracyView([{ asOfMonth: '2026-04', targetMonth: '2026-05', lag: 1, wape: 0.62, amountBias: 0.4, samples: 30, baselineWape: 0.5 }]);
    expect(view.confidence.level).toBe('INSUFFICIENT');
    expect(view.confidence.reason).toContain('62.0%');
  });

  it('没有基线记录时不得标记为可靠', () => {
    const view = accuracyView([{ asOfMonth: '2026-04', targetMonth: '2026-05', lag: 2, wape: 0.05, amountBias: 0.01, samples: 30, baselineWape: null }]);
    expect(view.byLag[0].baselineWape).toBeNull();
    expect(view.confidence.level).not.toBe('RELIABLE');
    expect(view.notes.join('；')).toContain('简单基线');
  });

  it('没有回测记录时不撒谎：置信度是「待确认」而不是准确', () => {
    const view = accuracyView([]);
    expect(view.confidence.note).toContain('可信度待确认');
  });
});

describe('团队对比：聚合可以，明细不行', () => {
  const teams: ScopeTeam[] = [
    { id: 'z-team-1', name: '增长一组', brand: 'ZHENYAN' },
    { id: 'z-team-2', name: '增长二组', brand: 'ZHENYAN' },
  ];
  const manager: ScopeActor = { id: 'u-mgr', role: 'MANAGER', teamId: 'z-team-1' };

  it('组长看到同品牌其他团队的聚合与目标，但拿不到团队成员明细入口', () => {
    const view = teamComparisonView({
      brand: 'ZHENYAN',
      actor: manager,
      scope: forecastScopeFor(manager, teams, 'ZHENYAN'),
      teams,
      memberCounts: { 'z-team-1': 6, 'z-team-2': 8 },
      targets: { 'z-team-2': { month1: 900_000, month2: 900_000, source: 'TEAM_GOAL', sourceLabel: '团队正式目标', note: '' } },
      brandAggregate: { baseMonth: '2026-06', dataCutoffMonth: '2026-08', dispatchCustomers: 7400, lag1Month: '2026-07', lag2Month: '2026-08', lag1TotalAmount: 2_000_000, lag2TotalAmount: 1_800_000 },
    });
    const other = view.teams.find((team) => team.teamId === 'z-team-2')!;
    expect(other.canSeeAggregate).toBe(true);
    expect(other.canSeeMemberDetail).toBe(false);
    expect(other.memberCount).toBe(8);
    expect(other.target?.month1).toBe(900_000);
    // 团队级金额还没有独立快照：如实给 null 加原因，不做等比拆分
    expect(other.forecast).toBeNull();
    expect(other.forecastUnavailableReason).toContain('不能拆算成团队');
    expect(view.teams.find((team) => team.teamId === 'z-team-1')!.isOwnTeam).toBe(true);
  });

  it('有团队级快照时给出该团队自己的数字；没生成的团队仍然是未生成', () => {
    const view = teamComparisonView({
      brand: 'ZHENYAN',
      actor: manager,
      scope: forecastScopeFor(manager, teams, 'ZHENYAN'),
      teams,
      memberCounts: { 'z-team-1': 6, 'z-team-2': 8 },
      targets: {},
      teamForecasts: { 'z-team-2': targetForecastSummaryOf({ baseMonth: '2026-06', dataCutoffMonth: '2026-08', generatedAt: new Date('2026-09-20T00:00:00Z'), status: 'SUCCESS', payload: { ...document(), projects: [{ ...project(), dispatchCustomers: 900 }] } }) },
      brandAggregate: null,
    });
    expect(view.teams.find((team) => team.teamId === 'z-team-2')!.forecast).toMatchObject({ dispatchCustomers: 900, lag1TotalAmount: 225_000 });
    expect(view.teams.find((team) => team.teamId === 'z-team-1')!.forecast).toBeNull();
  });

  it('没有品牌快照时团队对比整体不可用', () => {
    const view = teamComparisonView({ brand: 'ZHENYAN', actor: manager, scope: forecastScopeFor(manager, teams, 'ZHENYAN'), teams, memberCounts: {}, targets: {}, brandAggregate: null });
    expect(view.available).toBe(false);
    expect(view.note).toContain('还没有可用的成功快照');
  });
});

describe('快照的对象维度', () => {
  it('品牌级的 targetId 是空串，团队级与成员级各自成行', () => {
    expect(BRAND_TARGET).toEqual({ targetType: 'BRAND', targetId: '' });
    expect(teamTarget('z-team-1')).toEqual({ targetType: 'TEAM', targetId: 'z-team-1' });
    expect(memberTarget('u-op')).toEqual({ targetType: 'MEMBER', targetId: 'u-op' });
    // 缺省就是品牌级：品牌视图不会误写到团队行上
    expect(targetKeyOf()).toEqual({ targetType: 'BRAND', targetId: '' });
    expect(targetKeyOf(teamTarget('z-team-1'))).toEqual({ targetType: 'TEAM', targetId: 'z-team-1' });
  });

  it('同一批行里每个对象只取最新一条，团队与品牌不会互相顶掉', () => {
    const rows = [
      { targetType: 'TEAM', targetId: 'a', generatedAt: '2026-09-01T00:00:00.000Z', id: 1 },
      { targetType: 'TEAM', targetId: 'a', generatedAt: '2026-09-20T00:00:00.000Z', id: 2 },
      { targetType: 'TEAM', targetId: 'b', generatedAt: '2026-09-10T00:00:00.000Z', id: 3 },
      { targetType: 'BRAND', targetId: '', generatedAt: '2026-09-21T00:00:00.000Z', id: 4 },
    ];
    const latest = latestPerTarget(rows);
    expect(latest.get('TEAM:a')?.id).toBe(2);
    expect(latest.get('TEAM:b')?.id).toBe(3);
    expect(latest.get('BRAND:')?.id).toBe(4);
  });

  it('对象摘要读的是该对象自己的 payload，没有结构时是 null 而不是 0', () => {
    const summary = targetForecastSummaryOf({ baseMonth: '2026-06', dataCutoffMonth: '2026-08', generatedAt: new Date('2026-09-20T00:00:00Z'), status: 'SUCCESS', payload: document() });
    expect(summary).toMatchObject({ baseMonth: '2026-06', dispatchCustomers: 4000, lag1TotalAmount: 1_000_000, lag2TotalAmount: 1_000_000, stale: false });
    expect(targetForecastSummaryOf({ baseMonth: '2026-06', dataCutoffMonth: '2026-08', generatedAt: new Date(), status: 'FAILED', payload: {} })).toBeNull();
    expect(targetForecastSummaryOf({ baseMonth: '2026-06', dataCutoffMonth: '2026-08', generatedAt: new Date(), status: 'FAILED', payload: document() })?.stale).toBe(true);
  });
});

describe('项目人数试算入参', () => {
  const allowed = ['玻尿酸', '眼部整形'];
  it('接受 {项目: 人数} 与数组两种写法', () => {
    expect(normalizeOverrides({ 玻尿酸: 100 }, allowed)).toEqual({ ok: true, value: { 玻尿酸: 100 } });
    expect(normalizeOverrides([{ project: '玻尿酸', dispatchCustomers: 100 }], allowed)).toEqual({ ok: true, value: { 玻尿酸: 100 } });
    expect(normalizeOverrides(null, allowed)).toEqual({ ok: true, value: {} });
  });

  it('拼错项目名或负数一律报错，不静默少算', () => {
    expect(normalizeOverrides({ 玻尿酸x: 1 }, allowed)).toEqual({ ok: false, error: 'UNKNOWN_PROJECT' });
    expect(normalizeOverrides({ 玻尿酸: -1 }, allowed)).toEqual({ ok: false, error: 'INVALID_PROJECT_OVERRIDES' });
    expect(normalizeOverrides({ 玻尿酸: 'abc' }, allowed)).toEqual({ ok: false, error: 'INVALID_PROJECT_OVERRIDES' });
  });
});
