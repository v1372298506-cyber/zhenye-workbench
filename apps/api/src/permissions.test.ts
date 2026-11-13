import { describe, expect, it } from 'vitest';
import { configurablePermissionCodes, hasRequiredHomeModule, normalizedPermissions, updatedMemberPermissions } from './permissions';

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

  it('仅在编辑旧参考专用账号时保留原来的空功能范围', () => {
    const legacy = ['DISPATCH_REFERENCE', 'HOME_LEARNING'];
    expect(normalizedPermissions('OPERATOR', legacy)).toEqual(['HOME_LEARNING']);
    expect(updatedMemberPermissions('OPERATOR', ['HOME_LEARNING'], legacy)).toEqual(['HOME_LEARNING', 'DISPATCH_REFERENCE']);
    expect(updatedMemberPermissions('OPERATOR', ['HOME_LEARNING', 'DATA_CENTER'], legacy)).toEqual(['HOME_LEARNING', 'DATA_CENTER']);
  });
});
