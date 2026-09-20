import { describe, expect, it } from 'vitest';
import { amountBias, groupByAsOfMonth, resolveConfidence, summarizeBacktest, wape } from './backtest';
import type { BacktestPoint, ConfidenceInput } from './backtest';

const point = (asOfMonth: string, predicted: number | null, actual: number): BacktestPoint => ({ asOfMonth, predicted, actual });

describe('WAPE', () => {
  it('按金额规模加权，等于绝对误差之和比实际之和', () => {
    expect(wape([point('2026-06', 110, 100), point('2026-07', 90, 100)])).toBeCloseTo(20 / 200);
  });

  it('没有样本时返回 null，不返回 0——0 会被读成「完美预测」', () => {
    expect(wape([])).toBeNull();
  });

  it('实际全为 0 时返回 null，不产生除零', () => {
    expect(wape([point('2026-06', 100, 0)])).toBeNull();
  });

  it('跳过没有预测值的样本，不把它当作误差 0', () => {
    expect(wape([point('2026-06', null, 100), point('2026-07', 100, 100)])).toBe(0);
  });
});

describe('金额偏差', () => {
  it('带符号，能区分系统性高估与低估', () => {
    expect(amountBias([point('2026-06', 120, 100)])).toBeCloseTo(0.2);
    expect(amountBias([point('2026-06', 80, 100)])).toBeCloseTo(-0.2);
  });
});

describe('回测汇总', () => {
  it('同时给出过高与过低比例', () => {
    const summary = summarizeBacktest([point('2026-06', 120, 100), point('2026-07', 80, 100), point('2026-08', 100, 100)]);
    expect(summary.samples).toBe(3);
    expect(summary.overRate).toBeCloseTo(1 / 3);
    expect(summary.underRate).toBeCloseTo(1 / 3);
  });
});

describe('可信度判定', () => {
  const base = (overrides: Partial<ConfidenceInput> = {}): ConfidenceInput => ({
    summary: summarizeBacktest([point('2026-06', 105, 100), point('2026-07', 95, 100)]),
    usedFallbackParams: false,
    hardBlocker: false,
    beatsBaseline: true,
    typeSafe: null,
    ...overrides,
  });

  it('回测达标且优于基线时标记为可靠', () => {
    const result = resolveConfidence(base());
    expect(result.level).toBe('RELIABLE');
  });

  it('硬性门槛未通过时直接 INSUFFICIENT，即使回测数字很漂亮', () => {
    const result = resolveConfidence(base({ hardBlocker: true, summary: summarizeBacktest([point('2026-06', 100, 100)]) }));
    expect(result.level).toBe('INSUFFICIENT');
    expect(result.reason).toContain('硬性门槛');
  });

  it('不能稳定优于简单基线时不得标记为可靠（规格 10.1）', () => {
    const result = resolveConfidence(base({ beatsBaseline: false }));
    expect(result.level).toBe('DIRECTIONAL');
    expect(result.reason).toContain('基线');
  });

  it('WAPE 超过 35% 时判定证据不足', () => {
    const result = resolveConfidence(base({ summary: summarizeBacktest([point('2026-06', 150, 100)]) }));
    expect(result.level).toBe('INSUFFICIENT');
  });

  it('WAPE 在 20%–35% 之间时只作方向参考', () => {
    const result = resolveConfidence(base({ summary: summarizeBacktest([point('2026-06', 125, 100)]) }));
    expect(result.level).toBe('DIRECTIONAL');
  });

  it('使用回退参数时降级为方向参考', () => {
    const result = resolveConfidence(base({ usedFallbackParams: true }));
    expect(result.level).toBe('DIRECTIONAL');
    expect(result.reason).toContain('回退参数');
  });

  it('没有回测样本时证据不足', () => {
    const result = resolveConfidence(base({ summary: summarizeBacktest([]) }));
    expect(result.level).toBe('INSUFFICIENT');
  });

  it('TypeSafe 只能保持或降级，不能把 DIRECTIONAL 提成 RELIABLE', () => {
    // 使用回退参数时代码已给出 DIRECTIONAL；TypeSafe 即使高置信度要提级也不被采纳
    const result = resolveConfidence(base({ usedFallbackParams: true, typeSafe: { level: 'RELIABLE', confidence: 0.95 } }));
    expect(result.level).toBe('DIRECTIONAL');
  });

  it('TypeSafe confidence 低于 0.70 时不得自动提升等级', () => {
    const result = resolveConfidence(base({ usedFallbackParams: true, typeSafe: { level: 'RELIABLE', confidence: 0.5 } }));
    expect(result.level).toBe('DIRECTIONAL');
    expect(result.fromTypeSafe).toBe(true);
  });

  it('TypeSafe 可以降级代码给出的等级', () => {
    const result = resolveConfidence(base({ typeSafe: { level: 'INSUFFICIENT', confidence: 0.9 } }));
    expect(result.level).toBe('INSUFFICIENT');
  });

  it('每个等级都带可读说明，页面能解释为什么', () => {
    expect(resolveConfidence(base()).reason).toBeTruthy();
    expect(resolveConfidence(base()).label).toBe('可作为目标管理参考');
  });
});

describe('按预测时点分组', () => {
  it('按月份排序，便于逐点核对是否只用了当时的数据', () => {
    const grouped = groupByAsOfMonth([point('2026-07', 1, 1), point('2026-06', 1, 1), point('2026-07', 2, 2)]);
    expect([...grouped.keys()]).toEqual(['2026-06', '2026-07']);
    expect(grouped.get('2026-07')).toHaveLength(2);
  });
});
