import { describe, expect, it } from 'vitest';
import { canViewFeature, canViewHomeModule, managerFeatureOptions, managerHomeModuleOptions, operatorFeatureOptions, operatorHomeModuleOptions } from './App';
import type { User } from './types';

const user = (role: User['role'], permissions: string[]): User => ({
  id: 'test-user', name: '测试成员', username: 'tester', crmEmployeeId: null, role, teamId: 'team-1', active: true,
  mustChangePassword: false, joinedAt: '2026-09-01T00:00:00.000Z', joinedAtSource: 'MANUAL', employmentStatus: 'IN_SERVICE', leftAt: null, managerAssignedAt: null, permissions,
});

describe('工作台模块配置', () => {
  it('组长和组员都可由超管配置学习入口及首页学习模块', () => {
    expect(managerFeatureOptions.map(item => item.value)).toContain('LEARNING');
    expect(managerHomeModuleOptions.map(item => item.value)).toContain('HOME_LEARNING');
    expect(operatorFeatureOptions.map(item => item.value)).toContain('LEARNING');
    expect(operatorHomeModuleOptions.map(item => item.value)).toContain('HOME_LEARNING');
  });

  it('关闭功能时，导航和首页入口一并隐藏', () => {
    const operator = user('OPERATOR', ['TASKS', 'HOME_PERSONAL_DIMENSIONS']);
    expect(canViewFeature(operator, 'APPS')).toBe(false);
    expect(canViewFeature(operator, 'DATA_CENTER')).toBe(false);
    expect(canViewHomeModule(operator, 'HOME_LEARNING')).toBe(false);
  });
});
