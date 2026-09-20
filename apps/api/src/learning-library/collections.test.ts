import { describe, expect, it } from 'vitest';
import { collectionAcceptsResource } from './collections';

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
});
