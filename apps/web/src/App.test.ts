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

  it('学习库复用 LEARNING 权限，不新增编码', () => {
    // /learning 路由守卫用的就是 canViewFeature(user,'LEARNING')，
    // 因此打开权限即可同时进入学习地图与学习库，未开通则直达 URL 也会被重定向。
    const withLearning = user('OPERATOR', ['LEARNING', 'HOME_LEARNING']);
    expect(canViewFeature(withLearning, 'LEARNING')).toBe(true);
    expect(canViewHomeModule(withLearning, 'HOME_LEARNING')).toBe(true);
  });

  it('未开通 LEARNING 时学习入口与直达路由一并关闭', () => {
    const withoutLearning = user('OPERATOR', ['TASKS', 'HOME_PERSONAL_DIMENSIONS']);
    expect(canViewFeature(withoutLearning, 'LEARNING')).toBe(false);
  });

  it('超管不依赖 permissions 字段，始终可进入', () => {
    for (const role of ['SUPER_ADMIN', 'ZHENYAN_ADMIN', 'YEMEI_ADMIN'] as const) {
      expect(canViewFeature(user(role, []), 'LEARNING')).toBe(true);
    }
  });

  it('未配置权限时按角色默认值放行学习入口', () => {
    expect(canViewFeature(user('OPERATOR', []), 'LEARNING')).toBe(true);
    expect(canViewFeature(user('MANAGER', []), 'LEARNING')).toBe(true);
  });

  it('成交预估接入独立编码，组长和组员都可开通', () => {
    expect(managerFeatureOptions.find(item => item.value === 'SALES_FORECAST')?.label).toBe('成交预估');
    expect(operatorFeatureOptions.find(item => item.value === 'SALES_FORECAST')?.label).toBe('成交预估');
  });

  it('未开通成交预估时，菜单与直达路由一并关闭', () => {
    expect(canViewFeature(user('OPERATOR', ['TASKS', 'HOME_PERSONAL_DIMENSIONS']), 'SALES_FORECAST')).toBe(false);
    expect(canViewFeature(user('MANAGER', ['METRICS', 'HOME_TEAM_PROGRESS']), 'SALES_FORECAST')).toBe(false);
  });

  it('开通成交预估后按配置放行，且不依赖首页模块', () => {
    expect(canViewFeature(user('OPERATOR', ['SALES_FORECAST', 'HOME_PERSONAL_DIMENSIONS']), 'SALES_FORECAST')).toBe(true);
    expect(canViewFeature(user('MANAGER', ['SALES_FORECAST', 'HOME_TEAM_PROGRESS']), 'SALES_FORECAST')).toBe(true);
    // 成交预估没有首页模块编码：开通功能不等于新增首页卡片。
    expect(managerHomeModuleOptions.map(item => item.value)).not.toContain('HOME_SALES_FORECAST');
    expect(operatorHomeModuleOptions.map(item => item.value)).not.toContain('HOME_SALES_FORECAST');
  });

  it('成交预估与旧页面互不影响：超管始终可进，旧路由不依赖新编码', () => {
    // 新路由守卫用 SALES_FORECAST，旧路由 /sales-forecast 仍是 SUPER_ADMIN 角色判断，两者不共用编码。
    expect(canViewFeature(user('SUPER_ADMIN', []), 'SALES_FORECAST')).toBe(true);
    expect(canViewFeature(user('ZHENYAN_ADMIN', []), 'SALES_FORECAST')).toBe(true);
  });
});
