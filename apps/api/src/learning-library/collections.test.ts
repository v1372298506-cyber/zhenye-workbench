import { describe, expect, it } from 'vitest';
import { collectionAcceptsResource, collectionReadableCounts } from './collections';
import { canReadResource, type LibraryResourceLike } from './visibility';

describe('学习库合集品牌边界', () => {
  it('专属合集可以收录本品牌和通用资料，不能收录另一品牌资料', () => {
    expect(collectionAcceptsResource('ZHENYAN', 'ZHENYAN')).toBe(true);
    expect(collectionAcceptsResource('ZHENYAN', 'SHARED')).toBe(true);
    expect(collectionAcceptsResource('ZHENYAN', 'YEMEI')).toBe(false);
  });

  it('两品牌通用合集只能收录通用资料', () => {
    expect(collectionAcceptsResource('SHARED', 'SHARED')).toBe(true);
    expect(collectionAcceptsResource('SHARED', 'ZHENYAN')).toBe(false);
    expect(collectionAcceptsResource('SHARED', 'YEMEI')).toBe(false);
  });

  it('批量计数仍按实际资料状态和品牌权限读取，缺失与重复关联不增加数量', () => {
    const resources: LibraryResourceLike[] = [
      { id: 'published', authorId: 'other', brandScope: 'ZHENYAN', status: 'PUBLISHED' },
      { id: 'shared', authorId: 'other', brandScope: 'SHARED', status: 'PUBLISHED' },
      { id: 'foreign', authorId: 'other', brandScope: 'YEMEI', status: 'PUBLISHED' },
      { id: 'private', authorId: 'other', brandScope: 'ZHENYAN', status: 'DRAFT' },
      { id: 'own', authorId: 'reader', brandScope: 'ZHENYAN', status: 'DRAFT' },
      { id: 'revising', authorId: 'other', brandScope: 'ZHENYAN', status: 'PENDING_REVIEW', publishedRevisionId: 'previous' },
      { id: 'archived', authorId: 'other', brandScope: 'ZHENYAN', status: 'ARCHIVED', publishedRevisionId: 'previous' },
    ];
    const entries = resources.map((resource) => ({ collectionId: 'a', resourceId: resource.id }));
    entries.push({ collectionId: 'a', resourceId: 'shared' }, { collectionId: 'a', resourceId: 'deleted' },
      { collectionId: 'b', resourceId: 'shared' }, { collectionId: 'unauthorized', resourceId: 'published' });
    const actor = { id: 'reader', role: 'OPERATOR', teamId: 'team' };
    const counts = collectionReadableCounts(['a', 'b', 'empty'], entries, resources,
      (resource) => canReadResource(actor, [{ id: 'team', brand: 'ZHENYAN' }], resource));
    expect([...counts]).toEqual([['a', 4], ['b', 1], ['empty', 0]]);
  });

  it('60条上限独立应用于每个合集，不能变成整个集合的60条上限或先过滤再截断', () => {
    const resources = Array.from({ length: 125 }, (_, index) => ({ id: String(index), visible: index >= 60 }));
    const entries = resources.map((resource, index) => ({ collectionId: index < 65 ? 'a' : 'b', resourceId: resource.id }));
    const counts = collectionReadableCounts(['a', 'b'], entries, resources, (resource) => resource.visible);
    expect([...counts]).toEqual([['a', 0], ['b', 60]]);
  });
});
