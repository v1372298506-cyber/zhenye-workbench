import { describe, expect, it } from 'vitest';
import { projectForecast, sprintForecast, summarizeForecast, targetGap } from './formula';
import type { ProjectForecastInput } from './formula';

const params = (firstRate: number | null, firstTicket: number | null, repeatRate: number | null = null, repeatTicket: number | null = null) => ({
  firstRate,
  firstTicket,
  repeatRate,
  repeatTicket,
});

const project = (overrides: Partial<ProjectForecastInput> = {}): ProjectForecastInput => ({
  project: '胸部整形',
  dispatchCustomers: 100,
  params: params(0.1, 20_000),
  ...overrides,
});

describe('单项目预估', () => {
  it('金额 = 派单客户数 × 成交率 × 客单价', () => {
    const result = projectForecast(project());
    expect(result.firstAmount).toBe(200_000);
  });

  it('复购单独计算，不与首次成交混在同一个客单价里', () => {
    const result = projectForecast(project({ params: params(0.1, 20_000, 0.05, 5_000) }));
    expect(result.firstAmount).toBe(200_000);
    expect(result.repeatAmount).toBe(25_000);
    expect(result.totalAmount).toBe(225_000);
  });

  it('复购参数缺失时总额退化为首次成交，而不是变成 null', () => {
    const result = projectForecast(project({ params: params(0.1, 20_000, null, null) }));
    expect(result.repeatAmount).toBeNull();
    expect(result.totalAmount).toBe(200_000);
    expect(result.incomplete).toBe(false);
  });

  it('首次成交参数缺失时金额为 null，且标记为不完整', () => {
    const result = projectForecast(project({ params: params(null, 20_000) }));
    expect(result.firstAmount).toBeNull();
    expect(result.totalAmount).toBeNull();
    expect(result.incomplete).toBe(true);
  });

  it('真实的 0 与缺失不同：成交率为 0 时金额是 0，不是 null', () => {
    const result = projectForecast(project({ params: params(0, 20_000) }));
    expect(result.firstAmount).toBe(0);
    expect(result.incomplete).toBe(false);
  });
});

describe('汇总：绝不能把缺失项目当作 0', () => {
  it('全部齐全时 complete 为 true', () => {
    const total = summarizeForecast([projectForecast(project()), projectForecast(project({ project: '吸脂整形' }))]);
    expect(total.totalAmount).toBe(400_000);
    expect(total.complete).toBe(true);
    expect(total.excludedCustomers).toBe(0);
  });

  it('缺参数的项目被登记而不是当成 0 计入', () => {
    const total = summarizeForecast([
      projectForecast(project()),
      projectForecast(project({ project: '面部轮廓整形', dispatchCustomers: 50, params: params(null, null) })),
    ]);
    // 只汇总可算的那个项目
    expect(total.firstAmount).toBe(200_000);
    expect(total.complete).toBe(false);
    expect(total.excludedProjects).toEqual([{ project: '面部轮廓整形', dispatchCustomers: 50 }]);
    expect(total.excludedCustomers).toBe(50);
  });
});

describe('Top10 冲刺', () => {
  it('保持派单总量不变，只按标杆结构重新分配', () => {
    const result = sprintForecast(200, [
      { project: '胸部整形', share: 0.5, params: params(0.2, 30_000) },
      { project: '吸脂整形', share: 0.5, params: params(0.1, 10_000) },
    ]);
    // 模拟派单数之和守恒
    expect(result.projects.reduce((sum, item) => sum + item.simulatedCustomers, 0)).toBeCloseTo(200);
    expect(result.projects[0].firstAmount).toBe(100 * 0.2 * 30_000);
    expect(result.projects[1].firstAmount).toBe(100 * 0.1 * 10_000);
  });

  it('带出参数来源层级，供页面标明是个人参数还是回退', () => {
    const result = sprintForecast(100, [{ project: '胸部整形', share: 1, params: params(0.1, 10_000), source: 'BRAND' }]);
    expect(result.projects[0].source).toBe('BRAND');
  });
});

describe('目标缺口', () => {
  it('两个月合计只能对比两个月目标之和', () => {
    const gap = targetGap(1_000_000, 1_200_000, 900_000, 900_000);
    expect(gap.combined.target).toBe(1_800_000);
    expect(gap.combined.amount).toBe(2_200_000);
    expect(gap.combined.gap).toBe(400_000);
  });

  it('任一月金额缺失时合计缺口为 null，不给一个看起来正常的偏小数字', () => {
    const gap = targetGap(1_000_000, null, 900_000, 900_000);
    expect(gap.month1.gap).toBe(100_000);
    expect(gap.combined.gap).toBeNull();
    expect(gap.combined.coverage).toBeNull();
  });

  it('目标为 0 时覆盖率返回 null，不产生除零', () => {
    const gap = targetGap(100, 100, 0, 0);
    expect(gap.month1.coverage).toBeNull();
    expect(gap.combined.coverage).toBeNull();
  });
});
