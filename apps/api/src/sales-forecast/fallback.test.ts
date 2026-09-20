import { describe, expect, it } from 'vitest';
import { paramSourceLabels, resolveParams, summarizeSources } from './fallback';
import type { ParamCandidate } from './fallback';

const candidate = (matureCustomers: number, convertedCustomers: number, ticket = 20_000): ParamCandidate => ({
  rate: { matureCustomers, convertedCustomers, rate: matureCustomers ? convertedCustomers / matureCustomers : null },
  ticket,
  repeatRate: null,
  repeatTicket: null,
});

const strong = () => candidate(100, 10);
const weak = () => candidate(10, 1);
const empty = (): ParamCandidate => ({ rate: { matureCustomers: 0, convertedCustomers: 0, rate: null }, ticket: null, repeatRate: null, repeatTicket: null });

describe('参数回退层级', () => {
  it('个人样本达标时用个人参数', () => {
    const result = resolveParams({ personal: strong(), top10Pool: strong(), brand: strong() });
    expect(result.source).toBe('PERSONAL');
    expect(result.params.firstRate).toBeCloseTo(0.1);
  });

  it('个人不足时回退到 Top10 整体', () => {
    const result = resolveParams({ personal: weak(), top10Pool: strong(), brand: strong() });
    expect(result.source).toBe('TOP10_POOL');
  });

  it('个人与 Top10 都不足时回退到品牌项目', () => {
    const result = resolveParams({ personal: weak(), top10Pool: weak(), brand: strong() });
    expect(result.source).toBe('BRAND');
  });

  it('品牌样本很大也不能让个人小样本通过', () => {
    // 个人只有 10 个成熟客户，即使品牌有 10000 个，也不能把品牌参数当个人参数用
    const result = resolveParams({ personal: weak(), top10Pool: weak(), brand: candidate(10_000, 1_000) });
    expect(result.source).toBe('BRAND');
  });

  it('三层都不达标时参数全为 null 并说明原因，绝不当成 0', () => {
    const result = resolveParams({ personal: weak(), top10Pool: weak(), brand: weak() });
    expect(result.source).toBeNull();
    expect(result.params.firstRate).toBeNull();
    expect(result.params.firstTicket).toBeNull();
    expect(result.params.firstRate).not.toBe(0);
    expect(result.note).toContain('不给金额');
  });

  it('说明文字带出各层的实际样本量，便于排查为什么回退', () => {
    const result = resolveParams({ personal: candidate(12, 1), top10Pool: strong() });
    expect(result.note).toContain('12/30');
  });

  it('层级标签齐全', () => {
    expect(paramSourceLabels.PERSONAL).toBe('个人参数');
    expect(paramSourceLabels.TOP10_POOL).toBe('Top10整体回退');
    expect(paramSourceLabels.BRAND).toBe('品牌项目回退');
  });
});

describe('回退占比统计', () => {
  it('回退占比越高，结果越不能当作个人水平', () => {
    const summary = summarizeSources([{ source: 'PERSONAL' }, { source: 'BRAND' }, { source: 'BRAND' }, { source: null }]);
    expect(summary.counts.PERSONAL).toBe(1);
    expect(summary.counts.UNRESOLVED).toBe(1);
    expect(summary.personalShare).toBeCloseTo(0.25);
    expect(summary.fallbackShare).toBeCloseTo(0.5);
    expect(summary.unresolvedShare).toBeCloseTo(0.25);
  });

  it('空集合返回 null 占比，不返回 0', () => {
    const summary = summarizeSources([]);
    expect(summary.personalShare).toBeNull();
    expect(summary.fallbackShare).toBeNull();
  });
});
