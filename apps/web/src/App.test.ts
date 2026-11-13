import { describe, expect, it } from 'vitest';
import { canViewFeature, canViewHomeModule, managerFeatureOptions, managerHomeModuleOptions, newMemberRoleOptions, operatorFeatureOptions, operatorHomeModuleOptions } from './App';
import type { User } from './types';
import { hasOnlyRetiredFeature } from './app/access';
import { memberPermissionValues } from './features/organization/MemberPermissionFields';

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

  it('旧的参考权限不会出现在设置表单，也不会开放其他板块', () => {
    for (const role of ['MANAGER', 'OPERATOR'] as const) {
      const legacy = ['DISPATCH_REFERENCE', 'HOME_LEARNING'];
      expect(hasOnlyRetiredFeature(legacy)).toBe(true);
      expect(memberPermissionValues(role, legacy)).toEqual({pagePermissions: [], homeModules: ['HOME_LEARNING']});
      expect(canViewFeature(user(role, legacy), 'DISPATCH_REFERENCE')).toBe(false);
      expect(canViewFeature(user(role, legacy), 'DATA_CENTER')).toBe(false);
      expect(canViewHomeModule(user(role, legacy), 'HOME_LEARNING')).toBe(true);
      const withDataCenter = [...legacy, 'DATA_CENTER'];
      expect(hasOnlyRetiredFeature(withDataCenter)).toBe(false);
      expect(memberPermissionValues(role, withDataCenter).pagePermissions).toEqual(['DATA_CENTER']);
      expect(canViewFeature(user(role, withDataCenter), 'DATA_CENTER')).toBe(true);
    }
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
});

describe('新增成员身份选项', () => {
  it('全局超管看到两个名称明确且提交值不同的品牌超管选项', () => {
    const brandRoles = newMemberRoleOptions('SUPER_ADMIN').filter(option => option.label.endsWith('超管'));
    expect(brandRoles).toEqual([
      {value:'ZHENYAN_ADMIN',label:'帧颜超管'},
      {value:'YEMEI_ADMIN',label:'野美超管'},
    ]);
  });

  it('子超管和组长只看到可创建的岗位', () => {
    for (const role of ['ZHENYAN_ADMIN', 'YEMEI_ADMIN'] as const) {
      expect(newMemberRoleOptions(role).map(option => option.value)).toEqual(['OPERATOR','MANAGER']);
    }
    expect(newMemberRoleOptions('MANAGER').map(option => option.value)).toEqual(['OPERATOR']);
  });
});
