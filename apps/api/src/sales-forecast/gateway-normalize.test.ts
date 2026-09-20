import { describe, expect, it, vi } from 'vitest';
import { buildSnapshot, projectSnapshotFrom, reconcileSnapshot } from './snapshot';
import { ForecastSnapshotClient, hasLagSample, normalizeCities, normalizeCohorts, normalizeLagStats, normalizePool, normalizePoolBand } from './gateway-normalize';
import type { CitiesResponse, CohortsResponse, PoolResponse } from './gateway-client';

/** 池化参数：样本是历史累计（3 万），与基准月派单数（4 千）不是同一批人。 */
const pooledLag = (overrides: Record<string, number> = {}) => ({
  mature_customers: 30_093,
  first_customers: 431,
  first_amount: 6_842_475.33,
  repeat_customers: 26,
  repeat_amount: 221_187.3,
  ...overrides,
});

const cohorts = (overrides: Partial<CohortsResponse> = {}): CohortsResponse => ({
  base_month: '2026-06',
  data_cutoff_month: '2026-08',
  base_dispatch: [{ project: '玻尿酸', dispatch_customers: 4032 }],
  parameters: [{ project: '玻尿酸', lag1: pooledLag(), lag2: pooledLag({ mature_customers: 26_208, first_customers: 166, first_amount: 2_742_789.9, repeat_customers: 44, repeat_amount: 406_122.75 }) }],
  totals: { dispatch_customers: 4032 },
  ...overrides,
});

describe('队列：派单结构与池化参数按项目配对', () => {
  it('派单客户数取自 base_dispatch，成交参数取自 parameters，两者不混用', () => {
    const { value } = normalizeCohorts(cohorts(), 'ZHENYAN', '2026-06');
    const paired = value.by_project![0];
    expect(paired.dispatch_customers).toBe(4032);
    // 分母是历史累计成熟样本 30093，不是基准月的 4032
    expect(paired.lag1.mature_customers).toBe(30_093);
    expect(projectSnapshotFrom(paired).lag1.firstRate).toBeCloseTo(431 / 30_093);
    expect(projectSnapshotFrom(paired).lag1.firstTicket).toBeCloseTo(6_842_475.33 / 431);
    // 按基准月派单数去除历史分子会得到完全不同的（错的）数字，这里钉住正确口径
    expect(projectSnapshotFrom(paired).lag1.firstRate).not.toBeCloseTo(431 / 4032);
  });

  it('每个项目各配各的参数，不会串到别的项目', () => {
    const response = cohorts({
      base_dispatch: [{ project: '玻尿酸', dispatch_customers: 3000 }, { project: '眼部整形', dispatch_customers: 500 }],
      parameters: [
        { project: '眼部整形', lag1: pooledLag({ mature_customers: 8000, first_customers: 80, first_amount: 1_600_000 }), lag2: null },
        { project: '玻尿酸', lag1: pooledLag(), lag2: pooledLag() },
      ],
    });
    const { value } = normalizeCohorts(response, 'ZHENYAN', '2026-06');
    const byProject = Object.fromEntries(value.by_project!.map((item) => [item.project, item]));
    expect(byProject['玻尿酸'].lag1.mature_customers).toBe(30_093);
    expect(byProject['眼部整形'].lag1.mature_customers).toBe(8000);
    expect(byProject['眼部整形'].dispatch_customers).toBe(500);
  });

  it('只在 base_dispatch 里的项目：结构保留、参数为空，不产生假数据', () => {
    const response = cohorts({ base_dispatch: [{ project: '玻尿酸', dispatch_customers: 4000 }, { project: '新项目', dispatch_customers: 60 }] });
    const { value, warnings } = normalizeCohorts(response, 'ZHENYAN', '2026-06');
    const fresh = value.by_project!.find((item) => item.project === '新项目')!;
    // 派单结构照常保留，金额算不出来（参数 null），而不是把成交率当成 0
    expect(fresh.dispatch_customers).toBe(60);
    expect(fresh.lag1).toEqual({ mature_customers: 0, first_customers: 0, first_amount: 0, repeat_customers: 0, repeat_amount: 0 });
    const params = projectSnapshotFrom(fresh);
    expect(params.lag1.firstRate).toBeNull();
    expect(params.lag1.firstTicket).toBeNull();
    expect(params.lag1.note).toContain('无成熟队列样本');
    // 只有这一个项目没样本，品牌整体仍有样本，因此不该报「整月没有成熟队列样本」
    expect(warnings).toEqual([]);
    expect(reconcileSnapshot(buildSnapshot({ brand: 'ZHENYAN', baseMonth: '2026-06', dataCutoffMonth: '2026-08', projects: value.by_project!, pool: [], poolLabels: {}, cities: [] }), 4060).consistent).toBe(true);
  });

  it('只在 parameters 里的项目：不进基准月结构，但不会被静默吞掉', () => {
    const response = cohorts({ parameters: [{ project: '玻尿酸', lag1: pooledLag(), lag2: pooledLag() }, { project: '老项目', lag1: pooledLag(), lag2: pooledLag() }] });
    const { value, notes } = normalizeCohorts(response, 'ZHENYAN', '2026-06');
    expect(value.by_project!.map((item) => item.project)).toEqual(['玻尿酸']);
    expect(notes.join('；')).toContain('老项目');
    expect(notes.join('；')).toContain('基准月没有派单客户');
  });

  it('未成熟的 lag 返回完整结构 + mature_customers: 0 时，落到「无成熟样本」而不是 0 成交率', () => {
    const response = cohorts({ parameters: [{ project: '玻尿酸', lag1: pooledLag({ mature_customers: 0, first_customers: 0, first_amount: 0, repeat_customers: 0, repeat_amount: 0 }), lag2: pooledLag() }] });
    const { value, warnings } = normalizeCohorts(response, 'ZHENYAN', '2026-08');
    expect(hasLagSample({ mature_customers: 0 })).toBe(true);
    const params = projectSnapshotFrom(value.by_project![0]);
    expect(params.lag1.matureCustomers).toBe(0);
    expect(params.lag1.firstRate).toBeNull();
    expect(params.lag1.note).toContain('无成熟队列样本');
    expect(warnings.join('；')).toContain('第 1 月');
    // 第 2 月有样本，不受影响
    expect(params.lag2.usable).toBe(true);
  });

  it('有成熟样本但零成交是真实的 0，与「没有样本」区分开', () => {
    const response = cohorts({ parameters: [{ project: '玻尿酸', lag1: pooledLag({ first_customers: 0, first_amount: 0 }), lag2: pooledLag() }] });
    const { value } = normalizeCohorts(response, 'ZHENYAN', '2026-06');
    const params = projectSnapshotFrom(value.by_project![0]);
    expect(params.lag1.matureCustomers).toBe(30_093);
    expect(params.lag1.note).toContain('真实 0');
    expect(params.lag1.firstRate).toBeNull();
  });

  it('缺字段、空数组、非数字都不会抛异常', () => {
    expect(normalizeCohorts({ base_month: '2026-06', data_cutoff_month: '2026-08', base_dispatch: [], parameters: [], totals: { dispatch_customers: 0 } }, 'ZHENYAN', '2026-06').value.by_project).toEqual([]);
    const damaged = normalizeCohorts({ base_month: '2026-06', data_cutoff_month: '2026-08', base_dispatch: [{ project: '玻尿酸', dispatch_customers: 'x' as never }], parameters: [{ project: '玻尿酸', lag1: 'oops' as never }], totals: { dispatch_customers: 0 } }, 'ZHENYAN', '2026-06');
    expect(damaged.value.by_project![0].dispatch_customers).toBe(0);
    expect(normalizeLagStats(undefined)).toEqual({ mature_customers: 0, first_customers: 0, first_amount: 0, repeat_customers: 0, repeat_amount: 0 });
  });

  it('网关仍返回旧字段名时也读得出来（灰度期间的兜底）', () => {
    expect(normalizeLagStats({ cohort_customers: 1000, first_customers: 10, first_amount: 200_000 } as never)).toMatchObject({ mature_customers: 1000, first_customers: 10 });
  });
});

describe('历史客户池：分层键与已成交客户', () => {
  it('网关的「0-30」等分层键换算成 D0_30，标签才命中', () => {
    expect(normalizePoolBand('0-30')).toBe('D0_30');
    expect(normalizePoolBand('365+')).toBe('D365_PLUS');
    expect(normalizePoolBand('D0_30')).toBe('D0_30');
  });

  const poolResponse: PoolResponse = {
    as_of_month: '2026-08',
    bands: [{ band: '0-30', dispatch_customers: 100, unconverted_customers: 96, mature_customers: 80, first_customers: 4, first_amount: 80_000 }],
  };

  it('分层人数与未成交客户数分别接住，键换算成 D0_30', () => {
    const { value, warnings, reconcile } = normalizePool({ ...poolResponse, totals: { dispatch_customers: 100, unconverted_customers: 96 } }, 'ZHENYAN');
    expect(value.bands?.[0]).toMatchObject({ band: 'D0_30', dispatch_customers: 100, unconverted_customers: 96, mature_customers: 80, first_customers: 4, first_amount: 80_000 });
    expect(warnings).toEqual([]);
    expect(reconcile).toMatchObject({ consistent: true, bandTotal: 96, totalsTotal: 96, difference: 0 });
  });

  it('各层未成交数之和与总量对不上时必须报警，池子金额不可信', () => {
    const { warnings, notes, reconcile } = normalizePool({ ...poolResponse, totals: { dispatch_customers: 100, unconverted_customers: 90 } }, 'ZHENYAN');
    expect(reconcile).toMatchObject({ consistent: false, bandTotal: 96, totalsTotal: 90, difference: 6 });
    expect(warnings.join('；')).toContain('不一致');
    expect(notes.join('；')).toContain('对账失败');
  });

  it('网关还没给未成交数时保留缺失状态并留警示语，不当成相等', () => {
    const legacy = { as_of_month: '2026-08', bands: [{ band: '0-30', dispatch_customers: 55, mature_customers: 40, first_customers: 2, first_amount: 20_000 }] } as unknown as PoolResponse;
    const { value, warnings } = normalizePool(legacy, 'ZHENYAN');
    // 缺失就保持缺失，由快照层退化并标注，而不是在这里悄悄补一个数
    expect(value.bands?.[0]).toMatchObject({ dispatch_customers: 55 });
    expect(value.bands?.[0].unconverted_customers).toBeUndefined();
    expect(warnings.join('；')).toContain('未返回分层未成交客户数');
  });

  it('totals 里也没有未成交数时无法对账：consistent 为 null，不假装对得上', () => {
    const { reconcile, warnings } = normalizePool({ as_of_month: '2026-08', bands: [{ band: '0-30', dispatch_customers: 55, mature_customers: 40, first_customers: 2, first_amount: 20_000 }] }, 'ZHENYAN');
    expect(reconcile.consistent).toBeNull();
    expect(reconcile.totalsTotal).toBeNull();
    expect(warnings.join('；')).toContain('未返回分层未成交客户数');
  });
});

describe('取数客户端：数据截止上界与分层客户数别名', () => {
  const withStubbedGateway = async (run: (client: ForecastSnapshotClient, calls: Array<{ url: string; body: Record<string, unknown> }>) => Promise<void>) => {
    const previous = { url: process.env.CRM_GATEWAY_URL, token: process.env.CRM_GATEWAY_TOKEN };
    process.env.CRM_GATEWAY_URL = 'https://gateway.test';
    process.env.CRM_GATEWAY_TOKEN = 'test-token';
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const payload = { base_month: '2026-06', data_cutoff_month: '2026-07', as_of_month: '2026-06', base_dispatch: [], parameters: [], bands: [{ band: '0-30', dispatch_customers: 7, unconverted_customers: 6, mature_customers: 5, first_customers: 1, first_amount: 100 }], cities: [], totals: { dispatch_customers: 0 } };
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: { body: string }) => {
      calls.push({ url: String(url), body: JSON.parse(init.body) as Record<string, unknown> });
      return { ok: true, json: async () => payload };
    }) as unknown as typeof fetch);
    try {
      await run(new ForecastSnapshotClient(), calls);
    } finally {
      vi.unstubAllGlobals();
      if (previous.url === undefined) delete process.env.CRM_GATEWAY_URL; else process.env.CRM_GATEWAY_URL = previous.url;
      if (previous.token === undefined) delete process.env.CRM_GATEWAY_TOKEN; else process.env.CRM_GATEWAY_TOKEN = previous.token;
    }
  };

  it('给了截止月就透传；没给就不出现在请求体里（由网关走默认）', async () => {
    await withStubbedGateway(async (client, calls) => {
      await client.cohorts({ brand: 'ZHENYAN' }, '2026-06', '2026-07');
      await client.pool({ brand: 'ZHENYAN' }, '2026-06');
      await client.cohorts({ brand: 'ZHENYAN' }, '2026-06');
      expect(calls[0].body).toMatchObject({ base_month: '2026-06', data_cutoff_month: '2026-07' });
      expect(calls[1].body).not.toHaveProperty('data_cutoff_month');
      expect(calls[2].body).not.toHaveProperty('data_cutoff_month');
    });
  });

  it('回测可以在客户端上设定默认截止月，生成器不用改', async () => {
    await withStubbedGateway(async (_client, calls) => {
      // 构造时给定期限，本次生成的所有队列与历史池请求都被截断
      const backtestClient = new ForecastSnapshotClient('2026-05');
      await backtestClient.cohorts({ brand: 'YEMEI' }, '2026-06');
      await backtestClient.pool({ brand: 'YEMEI' }, '2026-06');
      await backtestClient.cities({ brand: 'YEMEI' }, '2026-06');
      expect(calls[0].body.data_cutoff_month).toBe('2026-05');
      expect(calls[1].body.data_cutoff_month).toBe('2026-05');
      // 城市端点没有这个参数，不要凭空多传
      expect(calls[2].body).not.toHaveProperty('data_cutoff_month');
    });
  });

  it('客户端原样透传分层字段：快照层的入口就是 dispatch_customers，没有多余别名', async () => {
    await withStubbedGateway(async (client) => {
      const pool = await client.pool({ brand: 'ZHENYAN' }, '2026-06');
      expect(pool.bands[0]).toMatchObject({ dispatch_customers: 7, unconverted_customers: 6 });
      expect(pool.bands[0]).not.toHaveProperty('customers');
    });
  });
});

describe('城市：字段名与占比口径', () => {
  it('dispatch_customers 与 0–1 的 share 直接采用，不再做百分数换算', () => {
    const response = {
      base_month: '2026-06',
      cities: [{ city: '北京市', dispatch_customers: 500, dispatches: 520, share: 0.535 }, { city: '城市待确认', dispatch_customers: 10, dispatches: 10, share: 0.0107 }],
      totals: { dispatch_customers: 934, cities: 2, unresolved_customers: 10 },
    } as CitiesResponse;
    const { value, warnings, notes } = normalizeCities(response);
    expect(value.cities?.[0]).toEqual({ city: '北京市', dispatch_customers: 500, dispatches: 520, share: 0.535, top_projects: [] });
    expect(notes).toEqual([]);
    expect(warnings.join('；')).toContain('城市待确认');
    expect(warnings.join('；')).toContain('不参与预估金额');
  });

  it('占比大于 1 时如实记一条说明，而不是替对面猜百分数', () => {
    const response = { base_month: '2026-06', cities: [{ city: '北京市', dispatch_customers: 500, share: 53.5 }] } as CitiesResponse;
    const { value, notes } = normalizeCities(response);
    expect(value.cities?.[0].share).toBe(53.5);
    expect(notes.join('；')).toContain('大于 1');
  });
});
