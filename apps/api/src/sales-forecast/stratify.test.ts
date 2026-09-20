import { describe, expect, it } from 'vitest';
import { AGE_BANDS, bandOf, combinePotential, daysSince, stratifyPotential } from './stratify';
import type { BandParams } from './stratify';

const band = (rate = 0.1, ticket = 10_000): BandParams => ({ rate, ticket });
const allBands = () => Object.fromEntries(AGE_BANDS.map((item) => [item.key, band()])) as Record<string, BandParams>;

describe('分层边界', () => {
  it('六个层级覆盖全部天数，边界不含糊', () => {
    expect(bandOf(0)).toBe('D0_30');
    expect(bandOf(30)).toBe('D0_30');
    expect(bandOf(31)).toBe('D31_60');
    expect(bandOf(365)).toBe('D181_365');
    expect(bandOf(366)).toBe('D365_PLUS');
    expect(bandOf(5000)).toBe('D365_PLUS');
  });

  it('层与层之间不重叠也不留空隙', () => {
    for (let d = 0; d <= 400; d += 1) {
      expect(bandOf(d)).toBeTruthy();
    }
    expect(bandOf(60)).toBe('D31_60');
    expect(bandOf(61)).toBe('D61_90');
    expect(bandOf(180)).toBe('D91_180');
    expect(bandOf(181)).toBe('D181_365');
  });
});

describe('距最近派单天数', () => {
  it('按北京时间自然日计算', () => {
    expect(daysSince('2026-08-01T02:00:00.000Z', '2026-08-31T02:00:00.000Z')).toBe(30);
    expect(daysSince('2026-08-01T02:00:00.000Z', '2026-08-01T02:00:00.000Z')).toBe(0);
  });

  it('未来时间返回 0 而不是负数', () => {
    expect(daysSince('2026-09-01T02:00:00.000Z', '2026-08-01T02:00:00.000Z')).toBe(0);
  });
});

describe('分层潜力', () => {
  const customers = [
    { customerId: 'c1', lastDispatchedAt: '2026-08-20T02:00:00.000Z' }, // 11 天 → D0_30
    { customerId: 'c2', lastDispatchedAt: '2026-07-20T02:00:00.000Z' }, // 42 天 → D31_60
    { customerId: 'c3', lastDispatchedAt: '2025-01-01T02:00:00.000Z' }, // 沉睡
  ];

  it('各层分别用各自的参数，不把新派单成交率套到全池', () => {
    const params = allBands();
    params.D0_30 = { rate: 0.3, ticket: 10_000 };
    params.D31_60 = { rate: 0.05, ticket: 10_000 };
    params.D365_PLUS = { rate: 0.01, ticket: 10_000 };
    const result = stratifyPotential(customers, params, { asOf: '2026-08-31T02:00:00.000Z' });
    const byKey = Object.fromEntries(result.bands.map((item) => [item.key, item]));
    expect(byKey.D0_30.amount).toBe(1 * 0.3 * 10_000);
    expect(byKey.D31_60.amount).toBe(1 * 0.05 * 10_000);
    expect(byKey.D365_PLUS.amount).toBe(1 * 0.01 * 10_000);
    expect(byKey.D365_PLUS.dormant).toBe(true);
  });

  it('沉睡客户仍计入潜力池，只是用它那一层的参数', () => {
    const result = stratifyPotential(customers, allBands(), { asOf: '2026-08-31T02:00:00.000Z' });
    const dormant = result.bands.find((item) => item.key === 'D365_PLUS');
    expect(dormant?.customers).toBe(1);
    expect(dormant?.amount).not.toBeNull();
  });

  it('基准月重新派单的客户必须从历史池移出，避免同一客户算两次', () => {
    const result = stratifyPotential(customers, allBands(), { asOf: '2026-08-31T02:00:00.000Z', reDispatchedCustomerIds: ['c1'] });
    expect(result.excludedCustomers).toBe(1);
    const total = result.bands.reduce((sum, item) => sum + item.customers, 0);
    expect(total).toBe(2);
  });

  it('某层有客户但缺参数时总额为 null，而不是把该层当 0 静默低估', () => {
    const params = { ...allBands() };
    delete (params as Record<string, unknown>).D365_PLUS;
    const result = stratifyPotential(customers, params, { asOf: '2026-08-31T02:00:00.000Z' });
    expect(result.totalAmount).toBeNull();
    expect(result.bands.find((item) => item.key === 'D365_PLUS')?.amount).toBeNull();
  });

  it('没有客户的层不影响总额完整性', () => {
    const params = { D0_30: band() };
    const result = stratifyPotential([customers[0]], params, { asOf: '2026-08-31T02:00:00.000Z' });
    expect(result.totalAmount).toBe(1 * 0.1 * 10_000);
  });
});

describe('合计潜力', () => {
  it('基准月队列贡献与历史客户贡献分开展示，且合计数不重复', () => {
    const combined = combinePotential(100_000, 30_000);
    expect(combined.queueAmount).toBe(100_000);
    expect(combined.historicalAmount).toBe(30_000);
    expect(combined.totalAmount).toBe(130_000);
    expect(combined.complete).toBe(true);
  });

  it('任一部分缺失时合计为 null', () => {
    const combined = combinePotential(100_000, null);
    expect(combined.totalAmount).toBeNull();
    expect(combined.complete).toBe(false);
  });
});
