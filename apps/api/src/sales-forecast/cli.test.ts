import { describe, expect, it, vi } from 'vitest';
import { createSnapshotWriter, parseArgs } from './cli';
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
