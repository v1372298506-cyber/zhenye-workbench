import { describe, expect, it, vi } from 'vitest';
import { createSnapshotWriter, main, parseArgs, parseBacktestArgs } from './cli';
import { BRAND_TARGET, teamTarget } from './forecast-view';
import type { WorkbenchStore } from '../store';
import type { ForecastSnapshotClient } from './gateway-normalize';
import type { SnapshotPayload } from './snapshot';

const payload: SnapshotPayload = {
  brand: 'ZHENYAN',
  baseMonth: '2026-06',
  dataCutoffMonth: '2026-08',
  modelVersion: 'v2.0.0',
  projects: [],
  pool: { bands: [], totalCustomers: 0, unresolvedBands: [] },
  cities: [],
  warnings: ['原始警示'],
};

const storeStub = (previous: unknown = null) => {
  const written: any[] = [];
  return {
    written,
    lastSuccessfulSalesForecastSnapshot: vi.fn(async () => previous),
    upsertSalesForecastSnapshot: vi.fn(async (input: unknown) => { written.push(input); return undefined; }),
  };
};

const clientStub = () => ({
  channels: vi.fn(async () => ({ base_month: '2026-06', channels: [{ channel_id: '42', channel_name: '渠道A', rank: 1, deal_amount: 100, period_deal_amount: 10, dispatch_customers: 3, projects: [{ project: '玻尿酸', dispatch_customers: 3, share: 1 }] }] })),
  diagnosticsFor: vi.fn(() => ({ warnings: ['第 1 月队列尚未成熟'], notes: [] })),
});

const asStore = (stub: ReturnType<typeof storeStub>) => stub as unknown as WorkbenchStore;
const asClient = (stub: ReturnType<typeof clientStub>) => stub as unknown as ForecastSnapshotClient;

describe('CLI 参数', () => {
  it('默认基准月是上一个完整自然月，默认两个品牌分别生成', () => {
    const parsed = parseArgs([]);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.options.baseMonth).toMatch(/^\d{4}-\d{2}$/);
    expect(parsed.options.brands).toEqual(['ZHENYAN', 'YEMEI']);
  });

  it('支持 --base-month、--brand（含 = 写法与大小写）', () => {
    expect(parseArgs(['--base-month', '2026-06'])).toMatchObject({ ok: true, options: { baseMonth: '2026-06', brands: ['ZHENYAN', 'YEMEI'] } });
    expect(parseArgs(['--base-month=2026-06', '--brand', 'yemei'])).toMatchObject({ ok: true, options: { baseMonth: '2026-06', brands: ['YEMEI'] } });
  });

  it('拒绝 ALL：两个品牌必须分别生成', () => {
    const parsed = parseArgs(['--brand', 'ALL']);
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.error).toContain('ALL');
  });

  it('拒绝非法基准月与未知参数', () => {
    expect(parseArgs(['--base-month', '2026-13']).ok).toBe(false);
    expect(parseArgs(['--base-month', '26-6']).ok).toBe(false);
    expect(parseArgs(['--brand']).ok).toBe(false);
    expect(parseArgs(['--verbose']).ok).toBe(false);
  });
});

describe('对象维度生成', () => {
  const lagStats = { mature_customers: 30_000, first_customers: 300, first_amount: 6_000_000, repeat_customers: 0, repeat_amount: 0 };
  // 真实客户端（ForecastSnapshotClient）会把 base_dispatch 与 parameters 配对成 by_project，
  // 生成器消费的是它；这里按同一形状打桩，否则会对不上账。
  const cohortsPayload = {
    base_month: '2026-06',
    data_cutoff_month: '2026-06',
    base_dispatch: [{ project: '玻尿酸', dispatch_customers: 100 }],
    parameters: [{ project: '玻尿酸', lag1: lagStats, lag2: lagStats }],
    totals: { dispatch_customers: 100 },
    by_project: [{ project: '玻尿酸', dispatch_customers: 100, lag1: lagStats, lag2: lagStats }],
  };
  const snapshotClient = () => ({
    cohorts: vi.fn(async () => cohortsPayload),
    pool: vi.fn(async () => ({ as_of_month: '2026-06', bands: [] })),
    cities: vi.fn(async () => ({ base_month: '2026-06', cities: [] })),
    channels: vi.fn(async () => ({ base_month: '2026-06', channels: [] })),
    lifetime: vi.fn(async () => ({ data_cutoff_month: '2026-06', projects: [], totals: { dispatch_customers: 0, converted_customers: 0, amount: 0 } })),
    diagnosticsFor: vi.fn(() => ({ warnings: [], notes: [] })),
    dispatchCustomersTotalFor: vi.fn(() => 100),
  }) as unknown as ForecastSnapshotClient;

  const generatedStore = (written: any[]) => ({
    salesForecastRoster: vi.fn(async () => ({
      teams: [{ id: 'team-1', name: '增长一组', brand: 'ZHENYAN' }, { id: 'team-2', name: '增长二组', brand: 'ZHENYAN' }, { id: 'y-team', name: '野美一组', brand: 'YEMEI' }],
      members: [
        { id: 'u-op', name: '小帧', teamId: 'team-1', crmEmployeeId: '1001', active: true, employmentStatus: 'IN_SERVICE' },
        { id: 'u-mgr', name: '王组长', teamId: 'team-1', crmEmployeeId: '1002', active: true, employmentStatus: 'IN_SERVICE' },
        { id: 'u-unbound', name: '未绑定', teamId: 'team-2', crmEmployeeId: null, active: true, employmentStatus: 'IN_SERVICE' },
      ],
    })),
    upsertSalesForecastSnapshot: vi.fn(async (input: unknown) => { written.push(input); return undefined; }),
    lastSuccessfulSalesForecastSnapshot: vi.fn(async () => null),
    disconnect: vi.fn(async () => undefined),
  } as unknown as WorkbenchStore);

  it('--targets 解析：默认只有品牌，顺序固定', () => {
    expect(parseArgs([])).toMatchObject({ ok: true, options: { targets: ['BRAND'] } });
    expect(parseArgs(['--targets', 'MEMBER,TEAM'])).toMatchObject({ ok: true, options: { targets: ['TEAM', 'MEMBER'] } });
    expect(parseArgs(['generate', '--targets', 'BRAND,TEAM,MEMBER'])).toMatchObject({ ok: true, options: { targets: ['BRAND', 'TEAM', 'MEMBER'] } });
    expect(parseArgs(['--targets', 'PEOPLE']).ok).toBe(false);
    expect(parseArgs(['--targets', '']).ok).toBe(false);
  });

  it('团队与成员各生成一份，targetId 正确；未绑定 CRM 员工ID 的对象不生成', async () => {
    const written: any[] = [];
    const lines: string[] = [];
    const code = await main(['generate', '--brand', 'ZHENYAN', '--targets', 'BRAND,TEAM,MEMBER'], { store: generatedStore(written), client: snapshotClient(), log: (line) => lines.push(line) });

    expect(code).toBe(0);
    expect(written.map((row) => `${row.target.targetType}:${row.target.targetId}`)).toEqual(['BRAND:', 'TEAM:team-1', 'MEMBER:u-op', 'MEMBER:u-mgr']);
    // 团队级快照不带渠道榜（渠道榜只有品牌口径）
    expect(written.find((row) => row.target.targetType === 'TEAM')?.payload.channels).toBeUndefined();
    // 未绑定的成员与没有在册绑定成员的团队被跳过并记下来，而不是写成空快照
    expect(lines.join('\n')).toContain('未绑定 CRM 员工 ID');
    expect(lines.join('\n')).toContain('跳过 2 个对象');
    expect(lines.join('\n')).toContain('完成：成功 4，失败 0，跳过 2');
  });

  it('品牌级生成不读成员名册（保持原行为与调用量）', async () => {
    const written: any[] = [];
    const store = generatedStore(written);
    const code = await main([], { store, client: snapshotClient(), log: () => undefined });
    expect(code).toBe(0);
    expect(store.salesForecastRoster).not.toHaveBeenCalled();
    expect(written.every((row) => row.target.targetType === 'BRAND')).toBe(true);
  });
});

describe('backtest 子命令', () => {
  it('解析区间与品牌，缺省交给默认区间', () => {
    expect(parseBacktestArgs(['--from', '2025-08', '--to', '2026-06'])).toEqual({ ok: true, options: { from: '2025-08', to: '2026-06', brands: ['ZHENYAN', 'YEMEI'] } });
    expect(parseBacktestArgs(['--from=2025-08', '--brand', 'yemei'])).toMatchObject({ ok: true, options: { from: '2025-08', to: null, brands: ['YEMEI'] } });
    expect(parseBacktestArgs([])).toEqual({ ok: true, options: { from: null, to: null, brands: ['ZHENYAN', 'YEMEI'] } });
  });

  it('拒绝 ALL、非法月份与未知参数', () => {
    expect(parseBacktestArgs(['--brand', 'ALL']).ok).toBe(false);
    expect(parseBacktestArgs(['--from', '2025-13']).ok).toBe(false);
    expect(parseBacktestArgs(['--months', '12']).ok).toBe(false);
  });

  it('走子命令时逐月回测并把记录写库', async () => {
    const written: any[] = [];
    const store = {
      upsertSalesForecastBacktest: vi.fn(async (input: unknown) => { written.push(input); return undefined; }),
      disconnect: vi.fn(async () => undefined),
    } as unknown as WorkbenchStore;
    const calls: Array<{ baseMonth: string; dataCutoffMonth: string }> = [];
    const source = {
      cohorts: async (input: { brand: 'ZHENYAN' | 'YEMEI'; baseMonth: string; dataCutoffMonth: string }) => { calls.push(input); return { base_month: input.baseMonth, data_cutoff_month: input.dataCutoffMonth, base_dispatch: [{ project: '玻尿酸', dispatch_customers: 1000 }], parameters: [{ project: '玻尿酸', lag1: { mature_customers: 30_000, first_customers: 300, first_amount: 6_000_000, repeat_customers: 0, repeat_amount: 0 }, lag2: { mature_customers: 30_000, first_customers: 300, first_amount: 6_000_000, repeat_customers: 0, repeat_amount: 0 } }], totals: { dispatch_customers: 1000 } }; },
      actual: async () => ({ base_month: '2026-06', maturity: { lag1: true, lag2: true }, by_project: [], totals: { dispatch_customers: 1000, lag1: { first_customers: 10, first_amount: 210_000, repeat_customers: 0, repeat_amount: 0 }, lag2: { first_customers: 10, first_amount: 205_000, repeat_customers: 0, repeat_amount: 0 } } }),
    };
    const lines: string[] = [];
    const code = await main(['backtest', '--from', '2026-06', '--to', '2026-06', '--brand', 'ZHENYAN'], { store, source, log: (line) => lines.push(line) });
    expect(code).toBe(0);
    expect(calls).toEqual([{ brand: 'ZHENYAN', baseMonth: '2026-06', dataCutoffMonth: '2026-06' }]);
    expect(written.map((record) => record.lag).sort()).toEqual([0, 1, 2]);
    expect(lines.join('\n')).toContain('汇总');
    // 覆盖率必须可见：这是把「没算全」和「算不准」分开的关键
    expect(lines.join('\n')).toContain('覆盖');
    expect(written.every((record) => record.coverage != null)).toBe(true);
    expect(lines.join('\n')).toContain('已写入 SalesForecastBacktest：3 条');
    // 只打印聚合值：输出里不应出现任何客户级标识
    expect(lines.join('\n')).not.toMatch(/customer_id|customerId|客户ID/);
  });

  it('参数错误时退出码为 2，且不去打网关', async () => {
    const store = { disconnect: vi.fn(async () => undefined) } as unknown as WorkbenchStore;
    const lines: string[] = [];
    const code = await main(['backtest', '--brand', 'ALL'], { store, log: (line) => lines.push(line) });
    expect(code).toBe(2);
    expect(lines.join('\n')).toContain('参数错误');
  });
});

describe('快照写入', () => {
  it('成功时把渠道榜与取数警示一起写进快照', async () => {
    const store = storeStub();
    const client = clientStub();
    const write = createSnapshotWriter({ store: asStore(store), client: asClient(client), log: () => undefined });

    await write({ id: 'run-1', brand: 'ZHENYAN', baseMonth: '2026-06', dataCutoffMonth: '2026-08', modelVersion: 'v2.0.0', status: 'SUCCESS', error: null, payload, durationMs: 1000 });

    expect(store.upsertSalesForecastSnapshot).toHaveBeenCalledTimes(1);
    const saved = store.written[0];
    expect(saved.status).toBe('SUCCESS');
    expect(saved.payload.channels[0].channelId).toBe('42');
    expect(saved.payload.warnings).toEqual(['原始警示', '第 1 月队列尚未成熟']);
    // 默认写品牌级那一行：没有对象维度就会和团队级快照互相覆盖
    expect(saved.target).toEqual(BRAND_TARGET);
  });

  it('按对象写入：团队级快照不覆盖品牌级，也不带渠道榜', async () => {
    const store = storeStub();
    const client = clientStub();
    const write = createSnapshotWriter({ store: asStore(store), client: asClient(client), log: () => undefined, target: teamTarget('z-team-1') });

    await write({ id: 'run-team', brand: 'ZHENYAN', baseMonth: '2026-06', dataCutoffMonth: '2026-08', modelVersion: 'v2.0.0', status: 'SUCCESS', error: null, payload, durationMs: 500 });

    const saved = store.written[0];
    expect(saved.target).toEqual({ targetType: 'TEAM', targetId: 'z-team-1' });
    expect(saved.payload.channels).toBeUndefined();
    // 渠道榜只有品牌口径，团队级不该去问
    expect(client.channels).not.toHaveBeenCalled();
  });

  it('失败时保留上一版成功快照，不让一次失败抹掉可用数据', async () => {
    const previous = { ...payload, baseMonth: '2026-05', warnings: [] };
    const store = storeStub({ payload: previous, dataCutoffMonth: '2026-07' });
    const client = clientStub();
    const write = createSnapshotWriter({ store: asStore(store), client: asClient(client), log: () => undefined });

    await write({ id: 'run-2', brand: 'ZHENYAN', baseMonth: '2026-06', dataCutoffMonth: '2026-08', modelVersion: 'v2.0.0', status: 'FAILED', error: '网关 502', payload: {}, durationMs: 300 });

    expect(store.lastSuccessfulSalesForecastSnapshot).toHaveBeenCalledWith({ brand: 'ZHENYAN', target: BRAND_TARGET });
    const saved = store.written[0];
    expect(saved.status).toBe('FAILED');
    expect(saved.error).toBe('网关 502');
    expect(saved.payload.baseMonth).toBe('2026-05');
    expect(saved.payload.warnings.join('；')).toContain('本次生成失败：网关 502');
    // 数据截止月跟着上一版走，页面显示的过期状态才不会自相矛盾
    expect(saved.dataCutoffMonth).toBe('2026-07');
    // 失败时不查渠道榜：网关已经不可用了
    expect(client.channels).not.toHaveBeenCalled();
  });

  it('第一次生成就失败时落一条空 payload 的失败记录', async () => {
    const store = storeStub(null);
    const write = createSnapshotWriter({ store: asStore(store), client: asClient(clientStub()), log: () => undefined });

    await write({ id: 'run-3', brand: 'YEMEI', baseMonth: '2026-06', dataCutoffMonth: '2026-06', modelVersion: 'v2.0.0', status: 'FAILED', error: '网关未配置', payload: {}, durationMs: 10 });

    const saved = store.written[0];
    expect(saved.status).toBe('FAILED');
    expect(saved.payload).toEqual({});
    expect(saved.dataCutoffMonth).toBe('2026-06');
  });
});
