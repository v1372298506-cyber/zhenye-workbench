import { describe, expect, it } from 'vitest';
import {
  SAMPLE_THRESHOLDS,
  buildOutcomes,
  firstDealRate,
  firstDealTicket,
  isQueueMature,
  meetsSampleThreshold,
  monthDiff,
  monthOf,
  shiftMonth,
} from './cohort';
import type { QueueMember, ValidDeal } from './cohort';

const member = (customerId: string, queueMonth: string, project = '胸部整形', day = '05'): QueueMember => ({
  customerId,
  project,
  queueMonth,
  dispatchedAt: `${queueMonth}-${day}T02:00:00.000Z`,
});

const deal = (customerId: string, dealtAt: string, amount = 10_000): ValidDeal => ({ customerId, dealtAt, amount });

describe('月份运算', () => {
  it('跨年加减正确', () => {
    expect(shiftMonth('2026-08', 1)).toBe('2026-09');
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
  });

  it('整月差正确', () => {
    expect(monthDiff('2026-06', '2026-08')).toBe(2);
    expect(monthDiff('2026-08', '2026-08')).toBe(0);
    expect(monthDiff('2026-12', '2027-02')).toBe(2);
  });

  it('按北京时间取月份，不按 UTC', () => {
    // UTC 2026-07-31 23:00 == 北京 2026-08-01 07:00
    expect(monthOf('2026-07-31T23:00:00.000Z')).toBe('2026-08');
  });
});

describe('队列成熟度', () => {
  it('必须完整走完对应预测月才算成熟', () => {
    // 数据截止到 2026-08 月末
    expect(isQueueMature('2026-07', 1, '2026-08')).toBe(true); //  M+1=2026-08 已走完
    expect(isQueueMature('2026-07', 2, '2026-08')).toBe(false); // M+2=2026-09 还没开始
    expect(isQueueMature('2026-06', 2, '2026-08')).toBe(true); //  M+2=2026-08 已走完
    expect(isQueueMature('2026-08', 1, '2026-08')).toBe(false); // M+1=2026-09 还没开始
  });
});

describe('首次成交判定', () => {
  it('取派单之后的第一笔有效成交，后续成交不再计入', () => {
    const outcomes = buildOutcomes(
      [member('c1', '2026-06')],
      [deal('c1', '2026-07-10T00:00:00.000Z', 8000), deal('c1', '2026-08-10T00:00:00.000Z', 5000)],
    );
    expect(outcomes[0].offsetMonths).toBe(1);
    expect(outcomes[0].firstDealAmount).toBe(8000);
  });

  it('派单之前的成交不算入该队列', () => {
    const outcomes = buildOutcomes([member('c1', '2026-06')], [deal('c1', '2026-05-01T00:00:00.000Z')]);
    expect(outcomes[0].offsetMonths).toBeNull();
  });

  it('只统计金额大于零的有效成交', () => {
    const outcomes = buildOutcomes(
      [member('c1', '2026-06')],
      [deal('c1', '2026-07-01T00:00:00.000Z', 0), deal('c1', '2026-07-02T00:00:00.000Z', -100), deal('c1', '2026-07-20T00:00:00.000Z', 6000)],
    );
    expect(outcomes[0].offsetMonths).toBe(1);
    expect(outcomes[0].firstDealAmount).toBe(6000);
  });

  it('第 2 个月才首次成交的，第 1 个月不算它成交', () => {
    const outcomes = buildOutcomes([member('c1', '2026-06')], [deal('c1', '2026-08-10T00:00:00.000Z')]);
    expect(outcomes[0].offsetMonths).toBe(2);
    expect(firstDealRate(outcomes, 1, '2026-08').convertedCustomers).toBe(0);
    expect(firstDealRate(outcomes, 2, '2026-08').convertedCustomers).toBe(1);
  });
});

describe('成交率：成熟度必须拦住未成熟队列', () => {
  const outcomes = buildOutcomes(
    [
      // 6 月队列：lag1、lag2 都已成熟
      member('a1', '2026-06'),
      member('a2', '2026-06'),
      member('a3', '2026-06'),
      member('a4', '2026-06'),
      // 7 月队列：只有 lag1 成熟
      member('b1', '2026-07'),
      member('b2', '2026-07'),
    ],
    [
      deal('a1', '2026-07-10T00:00:00.000Z'), // 6月队列 lag1 成交
      deal('a2', '2026-08-10T00:00:00.000Z'), // 6月队列 lag2 才成交
      deal('b1', '2026-08-10T00:00:00.000Z'), // 7月队列 lag1 成交
    ],
  );

  it('lag=1 时两个队列都成熟，分母为 6', () => {
    const result = firstDealRate(outcomes, 1, '2026-08');
    expect(result.matureCustomers).toBe(6);
    expect(result.convertedCustomers).toBe(2); // a1 与 b1
  });

  it('lag=2 时 7 月队列不成熟，必须被排除出分母', () => {
    const result = firstDealRate(outcomes, 2, '2026-08');
    // 只保留 6 月的 4 个客户；若把 7 月队列算进来会变成 6，成交率被系统性拉低
    expect(result.matureCustomers).toBe(4);
    expect(result.convertedCustomers).toBe(1); // 只有 a2
    expect(result.rate).toBeCloseTo(1 / 4);
  });

  it('第 1 月与第 2 月的成交客户不重叠（规格 10.2 场景 3）', () => {
    const lag1 = outcomes.filter((item) => item.offsetMonths === 1).map((item) => item.customerId);
    const lag2 = outcomes.filter((item) => item.offsetMonths === 2).map((item) => item.customerId);
    expect(lag1.filter((id) => lag2.includes(id))).toEqual([]);
  });
});

describe('无数据与零的区别', () => {
  it('没有成熟样本时返回 null，不返回 0', () => {
    const outcomes = buildOutcomes([member('c1', '2026-08')], []);
    const result = firstDealRate(outcomes, 1, '2026-08');
    expect(result.matureCustomers).toBe(0);
    expect(result.rate).toBeNull();
    expect(result.rate).not.toBe(0);
  });

  it('有成熟样本但无人成交时返回 0，这才是真的零', () => {
    const outcomes = buildOutcomes([member('c1', '2026-07')], []);
    const result = firstDealRate(outcomes, 1, '2026-08');
    expect(result.matureCustomers).toBe(1);
    expect(result.rate).toBe(0);
  });

  it('没有成交客户时客单价为 null，不返回 0', () => {
    const outcomes = buildOutcomes([member('c1', '2026-07')], []);
    expect(firstDealTicket(outcomes, 1, '2026-08').ticket).toBeNull();
  });
});

describe('成交客单价', () => {
  it('按成交客户数平均，一位客户只计一次', () => {
    const outcomes = buildOutcomes(
      [member('c1', '2026-06'), member('c2', '2026-06')],
      [deal('c1', '2026-07-05T00:00:00.000Z', 30_000), deal('c1', '2026-07-20T00:00:00.000Z', 99_999), deal('c2', '2026-07-06T00:00:00.000Z', 10_000)],
    );
    const result = firstDealTicket(outcomes, 1, '2026-08');
    // 只用首次成交金额 30000 与 10000，第二笔 99999 不计；分母是 2 个客户而非 3 笔
    expect(result.convertedCustomers).toBe(2);
    expect(result.totalAmount).toBe(40_000);
    expect(result.ticket).toBe(20_000);
  });

  it('未成熟队列的成交不计入该 lag 的客单价', () => {
    const outcomes = buildOutcomes(
      [member('c1', '2026-07'), member('c2', '2026-07')],
      [deal('c1', '2026-08-10T00:00:00.000Z', 50_000), deal('c2', '2026-09-10T00:00:00.000Z', 50_000)],
    );
    expect(firstDealTicket(outcomes, 2, '2026-08').convertedCustomers).toBe(0);
  });
});

describe('样本门槛（规格 4.2）', () => {
  it('成熟客户与成交客户都达标才算达标', () => {
    expect(meetsSampleThreshold({ matureCustomers: 30, convertedCustomers: 3, rate: 0.1 })).toBe(true);
    expect(meetsSampleThreshold({ matureCustomers: 29, convertedCustomers: 3, rate: 0.1 })).toBe(false);
    expect(meetsSampleThreshold({ matureCustomers: 100, convertedCustomers: 2, rate: 0.02 })).toBe(false);
  });

  it('门槛值与规格一致', () => {
    expect(SAMPLE_THRESHOLDS).toEqual({ minMatureCustomers: 30, minFirstBuyers: 3 });
  });
});
