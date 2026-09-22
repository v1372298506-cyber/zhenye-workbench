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
});
