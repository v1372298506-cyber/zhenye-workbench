import { describe, expect, it } from 'vitest';
import { buildSnapshot, lagParamsFromOutcomes, poolSnapshotFrom, projectSnapshotFrom, reconcileSnapshot } from './snapshot';
import type { RawPoolBand, RawProjectCohort, RawLagStats } from './snapshot';

const lag = (overrides: Partial<RawLagStats> = {}): RawLagStats => ({
  mature_customers: 1000,
  first_customers: 10,
  first_amount: 200_000,
  repeat_customers: 5,
  repeat_amount: 50_000,
  ...overrides,
});

const project = (overrides: Partial<RawProjectCohort> = {}): RawProjectCohort => ({
  project: '玻尿酸',
  dispatch_customers: 4000,
  lag1: lag(),
  lag2: lag(),
  ...overrides,
});

describe('单项目参数', () => {
  it('样本达标时给出成交率、客单价与复购', () => {
    const result = projectSnapshotFrom(project());
    expect(result.lag1.usable).toBe(true);
    expect(result.lag1.firstRate).toBeCloseTo(0.01);
    expect(result.lag1.firstTicket).toBe(20_000);
    expect(result.lag1.repeatRate).toBeCloseTo(0.005);
    expect(result.lag1.repeatTicket).toBe(10_000);
  });

  it('样本不足时参数为 null，不给一个不该用的值', () => {
    const result = projectSnapshotFrom(project({ lag1: lag({ mature_customers: 20, first_customers: 2 }) }));
    expect(result.lag1.usable).toBe(false);
    expect(result.lag1.firstRate).toBeNull();
    expect(result.lag1.firstTicket).toBeNull();
    expect(result.lag1.note).toContain('样本不足');
    // 但样本量仍要带出来，页面才能说明为什么不可用
    expect(result.lag1.matureCustomers).toBe(20);
    expect(result.lag1.firstCustomers).toBe(2);
  });

  it('完全没有成熟队列时说明原因', () => {
    const result = projectSnapshotFrom(project({ lag1: lag({ mature_customers: 0, first_customers: 0, first_amount: 0 }) }));
    expect(result.lag1.usable).toBe(false);
    expect(result.lag1.note).toContain('无成熟队列样本');
  });

  it('有成熟客户但零成交时是真实的 0，不是缺失', () => {
    const result = projectSnapshotFrom(project({ lag1: lag({ first_customers: 0, first_amount: 0, repeat_customers: 0, repeat_amount: 0 }) }));
    // 成交率 0 本身是真实值，但未达样本门槛（成交客户 0 < 3），所以参数仍被清空
    expect(result.lag1.note).toContain('真实 0');
    expect(result.lag1.firstRate).toBeNull();
  });
});

describe('历史待转化分层', () => {
  const labels = { D0_30: '0—30 天', D365_PLUS: '365 天以上（沉睡客户）' };
  const band = (overrides: Partial<RawPoolBand> = {}): RawPoolBand => ({
    band: 'D0_30',
    dispatch_customers: 100,
    unconverted_customers: 100,
    mature_customers: 200,
    first_customers: 10,
    first_amount: 100_000,
    ...overrides,
  });

  it('给出各层的成交率与客单价', () => {
    const result = poolSnapshotFrom([band()], labels);
    expect(result.bands[0].label).toBe('0—30 天');
    expect(result.bands[0].rate).toBeCloseTo(0.05);
    expect(result.bands[0].ticket).toBe(10_000);
    expect(result.unresolvedBands).toEqual([]);
  });

  it('池子规模与金额基数是两个数：未成交客户数单独留下', () => {
    const result = poolSnapshotFrom([band({ dispatch_customers: 179, unconverted_customers: 174 })], labels);
    expect(result.bands[0].customers).toBe(179);
    expect(result.bands[0].unconvertedCustomers).toBe(174);
    expect(result.bands[0].unconvertedEstimated).toBe(false);
    expect(result.totalCustomers).toBe(179);
    expect(result.pendingCustomers).toBe(174);
  });

  it('网关没给未成交客户数时退化为全部客户数并标注，不静默当成相等', () => {
    const result = poolSnapshotFrom([band({ dispatch_customers: 179, unconverted_customers: undefined })], labels);
    expect(result.bands[0].unconvertedCustomers).toBe(179);
    expect(result.bands[0].unconvertedEstimated).toBe(true);
  });

  it('某层有未成交客户但缺参数时登记出来，不静默当作 0', () => {
    const result = poolSnapshotFrom([band(), band({ band: 'D365_PLUS', mature_customers: 0, first_customers: 0, first_amount: 0 })], labels);
    expect(result.unresolvedBands).toEqual(['D365_PLUS']);
    expect(result.bands[1].rate).toBeNull();
  });

  it('没有未成交客户的层缺参数不算问题', () => {
    const result = poolSnapshotFrom([band(), band({ band: 'D365_PLUS', dispatch_customers: 0, unconverted_customers: 0, mature_customers: 0, first_customers: 0 })], labels);
    expect(result.unresolvedBands).toEqual([]);
  });
});

describe('快照组装', () => {
  const build = () =>
    buildSnapshot({
      brand: 'ZHENYAN',
      baseMonth: '2026-06',
      dataCutoffMonth: '2026-08',
      projects: [project()],
      pool: [],
      poolLabels: {},
      cities: [],
    });

  it('带上版本与数据截止月，回测时才能还原当时能用的数据', () => {
    const payload = build();
    expect(payload.dataCutoffMonth).toBe('2026-08');
    expect(payload.modelVersion).toBeTruthy();
  });

  it('未识别项目要出警告而不是静默丢弃', () => {
    const payload = buildSnapshot({
      brand: 'ZHENYAN',
      baseMonth: '2026-06',
      dataCutoffMonth: '2026-08',
      projects: [project({ project: '未标记项目', dispatch_customers: 30 })],
      pool: [],
      poolLabels: {},
      cities: [],
    });
    expect(payload.warnings.join()).toContain('未能识别');
  });

  it('项目参数与品牌整体都不可用时才排除，并明确报出来', () => {
    const payload = buildSnapshot({
      brand: 'ZHENYAN',
      baseMonth: '2026-06',
      dataCutoffMonth: '2026-08',
      projects: [project({ lag1: lag({ mature_customers: 5, first_customers: 1 }) })],
      pool: [],
      poolLabels: {},
      cities: [],
    });
    expect(payload.warnings.join()).toContain('项目参数与品牌整体参数都不可用');
    expect(payload.projects[0].lag1.usable).toBe(false);
  });

  it('项目样本不足时回退到品牌整体参数，金额照算但标明来源与样本', () => {
    const payload = buildSnapshot({
      brand: 'ZHENYAN',
      baseMonth: '2026-06',
      dataCutoffMonth: '2026-08',
      projects: [project({
        project: '冷门项目',
        dispatch_customers: 500,
        // 原始统计：成熟样本只有 5 个，过不了 30/3 的门槛
        lag1: lag({ mature_customers: 5, first_customers: 1, first_amount: 5_000 }),
        lag2: lag({ mature_customers: 5, first_customers: 1, first_amount: 5_000 }),
      })],
      pool: [],
      poolLabels: {},
      cities: [],
      // 品牌整体参数：成熟 6 万、成交 862 人 / 1364 万 + 复购 34 人 / 62.7 万
      brandParameters: { lag1: { mature_customers: 61_290, first_customers: 862, first_amount: 13_640_206.13, repeat_customers: 34, repeat_amount: 627_306.07 }, lag2: null },
    });

    const line = payload.projects[0];
    expect(line.lag1.usable).toBe(true);
    expect(line.lag1.source).toBe('BRAND_POOL');
    // 参数与样本都必须换成品牌整体的——显示的样本要和参数同源
    expect(line.lag1.firstRate).toBeCloseTo(862 / 61_290, 6);
    expect(line.lag1.firstTicket).toBeCloseTo(13_640_206.13 / 862, 6);
    expect(line.lag1.matureCustomers).toBe(61_290);
    expect(line.lag1.note).toContain('品牌整体参数');
    expect(line.lag1.note).toContain('不代表该项目的真实水平');
    // 第 2 月没有品牌整体参数 → 仍然不可用，绝不用 0 顶替
    expect(line.lag2.usable).toBe(false);
    expect(payload.warnings.join()).toContain('已回退到品牌整体参数');
  });

  it('覆盖率把「算进去了多少」写清楚：项目数、派单量与回退项目数', () => {
    const payload = buildSnapshot({
      brand: 'ZHENYAN',
      baseMonth: '2026-06',
      dataCutoffMonth: '2026-08',
      projects: [
        project({ project: '大项目', dispatch_customers: 800 }),
        project({ project: '冷门项目', dispatch_customers: 200, lag1: lag({ mature_customers: 5, first_customers: 1, first_amount: 5_000 }), lag2: lag({ mature_customers: 5, first_customers: 1, first_amount: 5_000 }) }),
      ],
      pool: [],
      poolLabels: {},
      cities: [],
      brandParameters: { lag1: { mature_customers: 61_290, first_customers: 862, first_amount: 13_640_206.13, repeat_customers: 34, repeat_amount: 627_306.07 } },
      coverage: { projectsTotal: 39, projectsWithUsableLag1: 17, projectsWithUsableLag2: 11 },
    });

    const coverage = payload.coverage!;
    expect(coverage.projectsTotal).toBe(39);
    expect(coverage.projectsWithUsableParams).toEqual({ lag1: 17, lag2: 11 });
    // 回退之后第 1 月覆盖到全部派单量；第 2 月没有品牌整体参数，只剩大项目
    expect(coverage.share.lag1).toBe(1);
    expect(coverage.share.lag2).toBeCloseTo(800 / 1000, 6);
    expect(coverage.projectsUsingBrandPool).toEqual({ lag1: 1, lag2: 0 });
    expect(coverage.projectsWithParams).toEqual({ lag1: 2, lag2: 1 });
    expect(coverage.dispatchCustomersWithParams.lag1).toBe(1000);
    expect(coverage.dispatchCustomersWithParams.lag2).toBe(800);
  });

  it('没有项目时明确报出来，而不是产出一个空壳快照', () => {
    const payload = buildSnapshot({ brand: 'ZHENYAN', baseMonth: '2026-06', dataCutoffMonth: '2026-08', projects: [], pool: [], poolLabels: {}, cities: [] });
    expect(payload.warnings.join()).toContain('没有可用的派单项目');
  });
});

describe('对账：不一致时不得发布', () => {
  it('各项目之和等于总数时通过', () => {
    const payload = buildSnapshot({
      brand: 'ZHENYAN',
      baseMonth: '2026-06',
      dataCutoffMonth: '2026-08',
      projects: [project({ dispatch_customers: 4000 }), project({ project: '再生/胶原', dispatch_customers: 3407 })],
      pool: [],
      poolLabels: {},
      cities: [],
    });
    expect(reconcileSnapshot(payload, 7407)).toEqual({ consistent: true, projectTotal: 7407, dispatchCustomersTotal: 7407, difference: 0 });
  });

  it('对不上时把两个数字都暴露出来', () => {
    const payload = buildSnapshot({
      brand: 'ZHENYAN',
      baseMonth: '2026-06',
      dataCutoffMonth: '2026-08',
      projects: [project({ dispatch_customers: 7000 })],
      pool: [],
      poolLabels: {},
      cities: [],
    });
    const result = reconcileSnapshot(payload, 7407);
    expect(result.consistent).toBe(false);
    expect(result.difference).toBe(-407);
  });
});

describe('回测复用同一套参数计算', () => {
  it('从队列结果直接得到参数，口径与线上一致', () => {
    const outcomes = Array.from({ length: 100 }, (_, index) => ({
      customerId: `c${index}`,
      project: '玻尿酸',
      queueMonth: '2026-06',
      offsetMonths: index < 10 ? 1 : index < 15 ? 2 : null,
      firstDealAmount: index < 15 ? 20_000 : null,
    }));
    const result = lagParamsFromOutcomes(outcomes, 1, '2026-08');
    expect(result.matureCustomers).toBe(100);
    expect(result.firstCustomers).toBe(10);
    expect(result.firstRate).toBeCloseTo(0.1);
    expect(result.usable).toBe(true);
  });
});
