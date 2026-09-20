import { describe, expect, it } from 'vitest';
import { planGenerationJobs } from './generate-plan';
import type { RosterMember, RosterTeam } from './generate-plan';

const teams: RosterTeam[] = [
  { id: 'team-1', name: '增长一组', brand: 'ZHENYAN' },
  { id: 'team-2', name: '增长二组', brand: 'ZHENYAN' },
  { id: 'team-empty', name: '新组建组', brand: 'ZHENYAN' },
  { id: 'y-team', name: '野美一组', brand: 'YEMEI' },
];

const members: RosterMember[] = [
  { id: 'u-op', name: '小帧', teamId: 'team-1', crmEmployeeId: '1001', active: true, employmentStatus: 'IN_SERVICE' },
  { id: 'u-mgr', name: '王组长', teamId: 'team-1', crmEmployeeId: '1002', active: true, employmentStatus: 'IN_SERVICE' },
  { id: 'u-unbound', name: '未绑定', teamId: 'team-2', crmEmployeeId: null, active: true, employmentStatus: 'IN_SERVICE' },
  { id: 'u-left', name: '已离职', teamId: 'team-2', crmEmployeeId: '1003', active: true, employmentStatus: 'LEFT' },
  { id: 'u-yemei', name: '野美成员', teamId: 'y-team', crmEmployeeId: '2001', active: true, employmentStatus: 'IN_SERVICE' },
  { id: 'u-admin', name: '总超管', teamId: null, crmEmployeeId: '1009', active: true, employmentStatus: 'IN_SERVICE' },
];

describe('对象维度生成计划', () => {
  it('默认只生成品牌级，行为与以前一致', () => {
    const plan = planGenerationJobs({ brands: ['ZHENYAN', 'YEMEI'], teams, members, targets: ['BRAND'] });
    expect(plan.jobs.map((job) => `${job.target.targetType}:${job.target.targetId}`)).toEqual(['BRAND:', 'BRAND:']);
    expect(plan.jobs.every((job) => job.crmEmployeeIds === undefined)).toBe(true);
    expect(plan.skipped).toEqual([]);
  });

  it('团队级：每个团队一份，targetId 是团队 ID，员工 ID 只含该团队在册且已绑定的成员', () => {
    const plan = planGenerationJobs({ brands: ['ZHENYAN'], teams, members, targets: ['TEAM'] });
    // team-2 只有未绑定（u-unbound）与离职（u-left）的成员 → 它不生成，只入跳过清单
    expect(plan.jobs.map((job) => [job.targetType, job.targetId])).toEqual([['TEAM', 'team-1']]);
    expect(plan.jobs[0].crmEmployeeIds).toEqual(['1001', '1002']);
    expect(plan.jobs[0].target.targetType).toBe('TEAM');
    expect(plan.skipped.map((item) => [item.targetType, item.targetId])).toEqual([['TEAM', 'team-2'], ['TEAM', 'team-empty']]);
    expect(plan.skipped.every((item) => item.reason.includes('没有绑定 CRM 员工 ID'))).toBe(true);
  });

  it('成员级：每个在册成员一份，targetId 是成员 ID，只用本人的一个员工 ID', () => {
    const plan = planGenerationJobs({ brands: ['ZHENYAN'], teams, members, targets: ['MEMBER'] });
    expect(plan.jobs.map((job) => [job.targetType, job.targetId, job.crmEmployeeIds])).toEqual([
      ['MEMBER', 'u-op', ['1001']],
      ['MEMBER', 'u-mgr', ['1002']],
    ]);
    // 未绑定的成员跳过并记下来；离职成员不进名册也不刷屏
    expect(plan.skipped.map((item) => item.targetId)).toEqual(['u-unbound']);
    expect(plan.skipped[0].reason).toContain('不是业绩为零');
  });

  it('品牌隔离：野美的团队与成员不会出现在帧颜的计划里', () => {
    const plan = planGenerationJobs({ brands: ['ZHENYAN'], teams, members, targets: ['BRAND', 'TEAM', 'MEMBER'] });
    const ids = plan.jobs.map((job) => job.targetId);
    expect(ids).not.toContain('y-team');
    expect(ids).not.toContain('u-yemei');
    expect(plan.jobs.some((job) => job.brand === 'YEMEI')).toBe(false);
  });

  it('顺序固定为 品牌 → 团队 → 成员（中途被打断时先落地覆盖面最大的）', () => {
    const plan = planGenerationJobs({ brands: ['ZHENYAN'], teams, members, targets: ['BRAND', 'TEAM', 'MEMBER'] });
    expect(plan.jobs.map((job) => job.targetType)).toEqual(['BRAND', 'TEAM', 'MEMBER', 'MEMBER']);
  });

  it('没有团队的成员（例如总超管）不会进任何品牌的成员计划', () => {
    const plan = planGenerationJobs({ brands: ['ZHENYAN', 'YEMEI'], teams, members, targets: ['MEMBER'] });
    expect(plan.jobs.map((job) => job.targetId)).toEqual(['u-op', 'u-mgr', 'u-yemei']);
  });
});
