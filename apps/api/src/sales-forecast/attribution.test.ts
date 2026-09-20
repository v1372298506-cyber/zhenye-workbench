import { describe, expect, it } from 'vitest';
import {
  UNLABELED_PROJECT,
  attributeDispatchProjects,
  inMonth,
  parentGroupOf,
  reconcileProjectTally,
  tallyByParentGroup,
  tallyByProject,
} from './attribution';
import type { DispatchRecord } from './attribution';

const rec = (overrides: Partial<DispatchRecord> & { customerId: string; dispatchedAt: string }): DispatchRecord => ({
  project: '胸部整形',
  dispatchId: 'd1',
  projectDetailId: 'i1',
  ...overrides,
});

describe('月份归属', () => {
  it('按北京时间自然日归属，不按 UTC', () => {
    // 北京时间 2026-08-01 07:00 == UTC 2026-07-31 23:00，必须算进 8 月
    expect(inMonth('2026-07-31T23:00:00.000Z', '2026-08')).toBe(true);
    // 北京时间 2026-09-01 07:00 == UTC 2026-08-31 23:00，必须不算 8 月
    expect(inMonth('2026-08-31T23:00:00.000Z', '2026-09')).toBe(true);
    expect(inMonth('2026-08-31T23:00:00.000Z', '2026-08')).toBe(false);
  });
});

describe('项目归因与去重', () => {
  it('同一客户同月多次派单只计一次，取最早那条的项目', () => {
    const result = attributeDispatchProjects(
      [
        rec({ customerId: 'c1', dispatchedAt: '2026-08-20T02:00:00.000Z', project: '面部轮廓整形', dispatchId: 'd2' }),
        rec({ customerId: 'c1', dispatchedAt: '2026-08-05T02:00:00.000Z', project: '胸部整形', dispatchId: 'd1' }),
      ],
      '2026-08',
    );
    expect(result).toHaveLength(1);
    expect(result[0].project).toBe('胸部整形');
  });

  it('同一时间按派单 ID 稳定排序，结果不随输入顺序变化', () => {
    const a = rec({ customerId: 'c1', dispatchedAt: '2026-08-05T02:00:00.000Z', project: 'A项目', dispatchId: 'd2', projectDetailId: 'i1' });
    const b = rec({ customerId: 'c1', dispatchedAt: '2026-08-05T02:00:00.000Z', project: 'B项目', dispatchId: 'd1', projectDetailId: 'i1' });
    expect(attributeDispatchProjects([a, b], '2026-08')[0].project).toBe('B项目');
    expect(attributeDispatchProjects([b, a], '2026-08')[0].project).toBe('B项目');
  });

  it('派单 ID 也相同时按项目明细 ID 排序', () => {
    const a = rec({ customerId: 'c1', dispatchedAt: '2026-08-05T02:00:00.000Z', project: 'A项目', dispatchId: 'd1', projectDetailId: 'i2' });
    const b = rec({ customerId: 'c1', dispatchedAt: '2026-08-05T02:00:00.000Z', project: 'B项目', dispatchId: 'd1', projectDetailId: 'i1' });
    expect(attributeDispatchProjects([a, b], '2026-08')[0].project).toBe('B项目');
  });

  it('未识别项目归入「未标记项目」，不静默丢弃', () => {
    const result = attributeDispatchProjects(
      [
        rec({ customerId: 'c1', dispatchedAt: '2026-08-05T02:00:00.000Z', project: null }),
        rec({ customerId: 'c2', dispatchedAt: '2026-08-06T02:00:00.000Z', project: '   ' }),
      ],
      '2026-08',
    );
    expect(result.map((item) => item.project)).toEqual([UNLABELED_PROJECT, UNLABELED_PROJECT]);
  });

  it('非基准月的派单记录被排除', () => {
    const result = attributeDispatchProjects(
      [
        rec({ customerId: 'c1', dispatchedAt: '2026-07-15T02:00:00.000Z' }),
        rec({ customerId: 'c2', dispatchedAt: '2026-09-15T02:00:00.000Z' }),
        rec({ customerId: 'c3', dispatchedAt: '2026-08-15T02:00:00.000Z' }),
      ],
      '2026-08',
    );
    expect(result.map((item) => item.customerId)).toEqual(['c3']);
  });

  it('不同客户归入各自项目，互不影响', () => {
    const result = attributeDispatchProjects(
      [
        rec({ customerId: 'c1', dispatchedAt: '2026-08-05T02:00:00.000Z', project: '胸部整形' }),
        rec({ customerId: 'c2', dispatchedAt: '2026-08-06T02:00:00.000Z', project: '吸脂整形' }),
        rec({ customerId: 'c3', dispatchedAt: '2026-08-07T02:00:00.000Z', project: '胸部整形' }),
      ],
      '2026-08',
    );
    expect(tallyByProject(result)).toEqual([
      { project: '胸部整形', dispatchCustomers: 2, share: 2 / 3 },
      { project: '吸脂整形', dispatchCustomers: 1, share: 1 / 3 },
    ]);
  });
});

describe('对账：各项目之和必须等于实际派单去重客户总数', () => {
  it('正常数据对账通过', () => {
    const result = attributeDispatchProjects(
      [
        rec({ customerId: 'c1', dispatchedAt: '2026-08-05T02:00:00.000Z', project: 'A' }),
        rec({ customerId: 'c2', dispatchedAt: '2026-08-06T02:00:00.000Z', project: 'B' }),
      ],
      '2026-08',
    );
    expect(reconcileProjectTally(result)).toEqual({ consistent: true, projectTotal: 2, customerTotal: 2, difference: 0 });
  });

  it('空数据也对账通过，不产生伪造的差额', () => {
    expect(reconcileProjectTally([])).toEqual({ consistent: true, projectTotal: 0, customerTotal: 0, difference: 0 });
  });

  it('把差额同时暴露出来，便于页面展示而不是只说一句对不上', () => {
    // 人为构造重复客户，验证对账函数确实能发现不一致
    const duplicated = [
      { customerId: 'c1', project: 'A', firstDispatchedAt: '2026-08-05T02:00:00.000Z' },
      { customerId: 'c1', project: 'B', firstDispatchedAt: '2026-08-05T02:00:00.000Z' },
    ];
    const result = reconcileProjectTally(duplicated);
    expect(result.consistent).toBe(false);
    expect(result.projectTotal).toBe(2);
    expect(result.customerTotal).toBe(1);
    expect(result.difference).toBe(1);
  });
});

describe('父类归并', () => {
  it('三大项、微整注射、其他按名称归并', () => {
    expect(parentGroupOf('胸部整形')).toBe('三大项');
    expect(parentGroupOf('面部轮廓整形')).toBe('三大项');
    expect(parentGroupOf('吸脂整形')).toBe('三大项');
    expect(parentGroupOf('微整注射')).toBe('微整注射');
    expect(parentGroupOf('未标记项目')).toBe('其他');
  });

  it('三个父类之和等于总客户数，不重不漏', () => {
    const customers = [
      { customerId: 'c1', project: '胸部整形', firstDispatchedAt: '2026-08-01T00:00:00.000Z' },
      { customerId: 'c2', project: '微整注射', firstDispatchedAt: '2026-08-01T00:00:00.000Z' },
      { customerId: 'c3', project: '未标记项目', firstDispatchedAt: '2026-08-01T00:00:00.000Z' },
      { customerId: 'c4', project: '胸部整形', firstDispatchedAt: '2026-08-01T00:00:00.000Z' },
    ];
    const groups = tallyByParentGroup(customers);
    expect(groups.reduce((sum, item) => sum + item.dispatchCustomers, 0)).toBe(customers.length);
    // 排序按派单客户数，不按成交金额
    expect(groups[0]).toEqual({ group: '三大项', dispatchCustomers: 2, share: 0.5 });
  });
});
