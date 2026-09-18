import { describe, expect, it } from 'vitest';
import {
  actorBrand,
  canManageSharedResource,
  canReadResource,
  canReviewResource,
  readableBrandScopes,
  readableResourceFilter,
  teamBrand,
  writableBrandScope,
} from './visibility';
import type { LibraryActor, LibraryResourceLike, LibraryTeam } from './visibility';

const teams: LibraryTeam[] = [
  { id: 't-zy', brand: 'ZHENYAN' },
  { id: 't-ym', brand: 'YEMEI' },
  { id: 't-legacy' },
];

const superAdmin: LibraryActor = { id: 'sa', role: 'SUPER_ADMIN', teamId: null };
const zhenyanAdmin: LibraryActor = { id: 'za', role: 'ZHENYAN_ADMIN', teamId: null };
const yemeiAdmin: LibraryActor = { id: 'ya', role: 'YEMEI_ADMIN', teamId: null };
const zhenyanOperator: LibraryActor = { id: 'zo', role: 'OPERATOR', teamId: 't-zy' };
const yemeiOperator: LibraryActor = { id: 'yo', role: 'OPERATOR', teamId: 't-ym' };
const zhenyanManager: LibraryActor = { id: 'zm', role: 'MANAGER', teamId: 't-zy' };
const legacyOperator: LibraryActor = { id: 'lo', role: 'OPERATOR', teamId: 't-legacy' };
const homelessOperator: LibraryActor = { id: 'ho', role: 'OPERATOR', teamId: null };

const resource = (
  brandScope: LibraryResourceLike['brandScope'],
  status: LibraryResourceLike['status'],
  authorId = 'someone-else',
  publishedRevisionId: string | null = status === 'PUBLISHED' ? 'v1' : null,
): LibraryResourceLike => ({ id: `r-${brandScope}-${status}`, authorId, brandScope, status, publishedRevisionId });

describe('团队品牌兜底', () => {
  it('历史团队没有 brand 时按帧颜处理，避免老数据整片漏掉', () => {
    expect(teamBrand({ id: 't-legacy' })).toBe('ZHENYAN');
    expect(teamBrand(undefined)).toBeNull();
  });

  it('账号品牌优先按角色判定，其次按团队', () => {
    expect(actorBrand(zhenyanAdmin, teams)).toBe('ZHENYAN');
    expect(actorBrand(yemeiOperator, teams)).toBe('YEMEI');
    expect(actorBrand(homelessOperator, teams)).toBeNull();
  });
});

describe('可阅读范围', () => {
  it('总超管可看两个品牌与通用', () => {
    expect(readableBrandScopes(superAdmin, teams)).toEqual(['ZHENYAN', 'YEMEI', 'SHARED']);
  });

  it('品牌超管只多看一个品牌，不含另一个品牌', () => {
    expect(readableBrandScopes(zhenyanAdmin, teams)).toEqual(['ZHENYAN', 'SHARED']);
    expect(readableBrandScopes(yemeiAdmin, teams)).toEqual(['YEMEI', 'SHARED']);
  });

  it('组员与组长按所属团队品牌取范围', () => {
    expect(readableBrandScopes(zhenyanOperator, teams)).toEqual(['ZHENYAN', 'SHARED']);
    expect(readableBrandScopes(zhenyanManager, teams)).toEqual(['ZHENYAN', 'SHARED']);
  });

  it('没有有效团队归属时只保留通用内容', () => {
    expect(readableBrandScopes(homelessOperator, teams)).toEqual(['SHARED']);
  });
});

describe('品牌隔离：验收清单第 4 条', () => {
  const otherBrand = resource('YEMEI', 'PUBLISHED');

  it('帧颜组员无法读取野美专属内容，反之亦然', () => {
    expect(canReadResource(zhenyanOperator, teams, otherBrand)).toBe(false);
    expect(canReadResource(zhenyanManager, teams, otherBrand)).toBe(false);
    expect(canReadResource(yemeiOperator, teams, resource('ZHENYAN', 'PUBLISHED'))).toBe(false);
  });

  it('帧颜超管读不到野美专属内容，野美超管读不到帧颜专属内容', () => {
    expect(canReadResource(zhenyanAdmin, teams, otherBrand)).toBe(false);
    expect(canReadResource(yemeiAdmin, teams, resource('ZHENYAN', 'PUBLISHED'))).toBe(false);
  });

  it('只有总超管能读两个品牌的专属内容', () => {
    expect(canReadResource(superAdmin, teams, otherBrand)).toBe(true);
    expect(canReadResource(superAdmin, teams, resource('ZHENYAN', 'PUBLISHED'))).toBe(true);
  });

  it('两个品牌的组员都能读通用内容', () => {
    expect(canReadResource(zhenyanOperator, teams, resource('SHARED', 'PUBLISHED'))).toBe(true);
    expect(canReadResource(yemeiOperator, teams, resource('SHARED', 'PUBLISHED'))).toBe(true);
  });

  it('跨品牌内容即使知道 ID 也读不到，未发布状态同样隔离', () => {
    for (const status of ['DRAFT', 'PENDING_REVIEW', 'CHANGES_REQUESTED', 'ARCHIVED'] as const) {
      expect(canReadResource(zhenyanOperator, teams, resource('YEMEI', status))).toBe(false);
    }
  });
});

describe('状态可见性', () => {
  it('已发布内容对范围内读者可见', () => {
    expect(canReadResource(zhenyanOperator, teams, resource('ZHENYAN', 'PUBLISHED'))).toBe(true);
  });

  it('草稿只有作者本人可见', () => {
    expect(canReadResource(zhenyanOperator, teams, resource('ZHENYAN', 'DRAFT', 'zo'))).toBe(true);
    expect(canReadResource(zhenyanOperator, teams, resource('ZHENYAN', 'DRAFT', 'other'))).toBe(false);
  });

  it('被退回的稿件作者仍可读，以便修改后重投', () => {
    expect(canReadResource(zhenyanOperator, teams, resource('ZHENYAN', 'CHANGES_REQUESTED', 'zo'))).toBe(true);
  });

  it('归档后普通读者不可读，仍保留在审核队列供查阅', () => {
    expect(canReadResource(zhenyanOperator, teams, resource('ZHENYAN', 'ARCHIVED'))).toBe(false);
    expect(canReadResource(zhenyanAdmin, teams, resource('ZHENYAN', 'ARCHIVED'))).toBe(true);
  });

  it('已发布稿件改版待审时旧版本继续可读，审核通过后才替换', () => {
    const revising = resource('ZHENYAN', 'PENDING_REVIEW', 'other', 'v1');
    expect(canReadResource(zhenyanOperator, teams, revising)).toBe(true);
  });

  it('从未发布过的待审稿件对读者不可见', () => {
    expect(canReadResource(zhenyanOperator, teams, resource('ZHENYAN', 'PENDING_REVIEW', 'other', null))).toBe(false);
  });

  it('改版待审期间归档，旧版本随之撤下', () => {
    expect(canReadResource(zhenyanOperator, teams, resource('ZHENYAN', 'ARCHIVED', 'other', 'v1'))).toBe(false);
  });
});

describe('审核权限', () => {
  it('品牌超管只能审本品牌，不能审通用稿件', () => {
    expect(canReviewResource(zhenyanAdmin, teams, resource('ZHENYAN', 'PENDING_REVIEW'))).toBe(true);
    expect(canReviewResource(zhenyanAdmin, teams, resource('SHARED', 'PENDING_REVIEW'))).toBe(false);
    expect(canReviewResource(zhenyanAdmin, teams, resource('YEMEI', 'PENDING_REVIEW'))).toBe(false);
  });

  it('总超管终审通用稿件', () => {
    expect(canReviewResource(superAdmin, teams, resource('SHARED', 'PENDING_REVIEW'))).toBe(true);
  });

  it('组员和组长没有审核权', () => {
    expect(canReviewResource(zhenyanOperator, teams, resource('ZHENYAN', 'PENDING_REVIEW'))).toBe(false);
    expect(canReviewResource(zhenyanManager, teams, resource('ZHENYAN', 'PENDING_REVIEW'))).toBe(false);
  });

  it('任何人都不能审核自己的稿件，避免自投自批', () => {
    expect(canReviewResource(superAdmin, teams, resource('ZHENYAN', 'PENDING_REVIEW', 'sa'))).toBe(false);
    expect(canReviewResource(zhenyanAdmin, teams, resource('ZHENYAN', 'PENDING_REVIEW', 'za'))).toBe(false);
  });

  it('已发布的通用稿件只有总超管能改判或归档', () => {
    expect(canManageSharedResource(superAdmin)).toBe(true);
    expect(canManageSharedResource(zhenyanAdmin)).toBe(false);
  });
});

describe('投稿范围', () => {
  it('组员组长只能投自己品牌，不能自行发布通用', () => {
    expect(writableBrandScope(zhenyanOperator, teams)).toBe('ZHENYAN');
    expect(writableBrandScope(yemeiOperator, teams)).toBe('YEMEI');
  });

  it('没有有效团队归属时拒绝投稿，交由管理员核对归属', () => {
    expect(writableBrandScope(homelessOperator, teams)).toBeNull();
  });

  it('总超管不投稿，只做终审', () => {
    expect(writableBrandScope(superAdmin, teams)).toBeNull();
  });
});

describe('列表过滤条件下推', () => {
  it('组员的过滤条件限定在可读范围，且不包含另一品牌', () => {
    const filter = readableResourceFilter(zhenyanOperator, teams);
    expect(filter.brandScope).toEqual({ in: ['ZHENYAN', 'SHARED'] });
    expect(JSON.stringify(filter)).not.toContain('YEMEI');
  });

  it('品牌超管的队列条件只放开本品牌，通用待审仍归总超管', () => {
    const filter = readableResourceFilter(zhenyanAdmin, teams) as { OR: unknown[] };
    expect(JSON.stringify(filter.OR)).toContain('ZHENYAN');
    expect(JSON.stringify(filter.OR)).not.toContain('SHARED');
  });

  it('总超管的队列条件不受品牌限制', () => {
    const filter = readableResourceFilter(superAdmin, teams);
    expect(filter.brandScope).toEqual({ in: ['ZHENYAN', 'YEMEI', 'SHARED'] });
  });
});
