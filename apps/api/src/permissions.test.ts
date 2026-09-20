import { describe, expect, it } from 'vitest';
import { configurablePermissionCodes, hasRequiredHomeModule, normalizedPermissions } from './permissions';

describe('可配置模块权限', () => {
  it('保留学习中心及所有首页模块编码', () => {
    expect([...configurablePermissionCodes]).toEqual(expect.arrayContaining([
      'LEARNING', 'HOME_LEARNING', 'HOME_TEAM_PROGRESS', 'HOME_ALERTS', 'HOME_REPORTS',
      'HOME_PERSONAL', 'HOME_PERSONAL_DIMENSIONS', 'HOME_PERSONAL_GOALS', 'HOME_PERSONAL_SALES',
    ]));
  });

  it('只保存允许的模块，并允许组员只展示学习地图首页', () => {
    const permissions = normalizedPermissions('OPERATOR', ['LEARNING', 'HOME_LEARNING', 'UNKNOWN']);
    expect(permissions).toEqual(['LEARNING', 'HOME_LEARNING']);
    expect(hasRequiredHomeModule('OPERATOR', permissions)).toBe(true);
  });

  it('成交预估使用独立编码，可由超管给组长和组员开通', () => {
    expect([...configurablePermissionCodes]).toContain('SALES_FORECAST');
    expect(normalizedPermissions('OPERATOR', ['SALES_FORECAST', 'UNKNOWN'])).toEqual(['SALES_FORECAST']);
    expect(normalizedPermissions('MANAGER', ['SALES_FORECAST', 'DATA_CENTER'])).toEqual(['SALES_FORECAST', 'DATA_CENTER']);
  });

  it('成交预估不占用首页模块编码，管理角色仍按角色放行', () => {
    // 规格第 1 节只要求功能入口，不要求首页卡片，因此不能出现 HOME_ 前缀的成交预估编码。
    expect([...configurablePermissionCodes].filter((code) => code.startsWith('HOME_') && code.includes('SALES_FORECAST'))).toEqual([]);
    // 超管的 permissions 数组会被清空（前端按角色放行），成交预估不依赖这个字段。
    expect(normalizedPermissions('SUPER_ADMIN', ['SALES_FORECAST'])).toEqual([]);
  });
});
