import { describe, expect, it } from 'vitest';
import { defaultCoverFor, filterResources, matchesQuery, sortByPublishedDesc } from './search';
import type { LibraryResourceSummary } from './types';

const summary = (
  overrides: Partial<LibraryResourceSummary> & { updatedAt?: string } = {},
): LibraryResourceSummary & { updatedAt?: string } => ({
  id: 'r1',
  authorId: 'u1',
  brandScope: 'ZHENYAN',
  status: 'PUBLISHED',
  category: 'CONTENT_SHARING',
  form: 'TEXT',
  title: '私信开场白的三段式',
  summary: '解决开口就被删的问题',
  tags: ['开场白', '私信'],
  publishedAt: '2026-09-01T00:00:00.000Z',
  ...overrides,
});

describe('关键词匹配', () => {
  it('空关键词返回全部，不误过滤', () => {
    expect(matchesQuery(summary(), '')).toBe(true);
    expect(matchesQuery(summary(), '   ')).toBe(true);
  });

  it('检索标题、摘要与标签', () => {
    expect(matchesQuery(summary(), '三段式')).toBe(true);
    expect(matchesQuery(summary(), '开口就被删')).toBe(true);
    expect(matchesQuery(summary(), '开场白')).toBe(true);
  });

  it('大小写不敏感', () => {
    expect(matchesQuery(summary({ title: 'TOP 客资复盘' }), 'top')).toBe(true);
  });

  it('不命中正文——第一版不索引 OSS 正文', () => {
    expect(matchesQuery(summary(), '正文里才有的词')).toBe(false);
  });
});

describe('组合筛选', () => {
  const items = [
    summary({ id: 'a', category: 'CONTENT_SHARING', form: 'TEXT', brandScope: 'ZHENYAN' }),
    summary({ id: 'b', category: 'PRIVATE_MESSAGE', form: 'VIDEO', brandScope: 'YEMEI' }),
    summary({ id: 'c', category: 'CONTENT_SHARING', form: 'VIDEO', brandScope: 'SHARED' }),
  ];

  it('无条件时返回全部', () => {
    expect(filterResources(items, {})).toHaveLength(3);
  });

  it('多个条件是「与」关系', () => {
    expect(filterResources(items, { category: 'CONTENT_SHARING', form: 'VIDEO' }).map((item) => item.id)).toEqual(['c']);
  });

  it('品牌筛选与关键词可叠加', () => {
    expect(filterResources(items, { brandScope: 'YEMEI', query: '开场白' }).map((item) => item.id)).toEqual(['b']);
  });

  it('筛选不修改入参数组', () => {
    const original = [...items];
    filterResources(items, { category: 'PRIVATE_MESSAGE' });
    expect(items).toEqual(original);
  });
});

describe('默认排序', () => {
  it('已发布按发布时间倒序', () => {
    const items = [
      summary({ id: 'old', publishedAt: '2026-01-01T00:00:00.000Z' }),
      summary({ id: 'new', publishedAt: '2026-09-01T00:00:00.000Z' }),
    ];
    expect(sortByPublishedDesc(items).map((item) => item.id)).toEqual(['new', 'old']);
  });

  it('未发布内容排在已发布之后', () => {
    const items = [
      summary({ id: 'draft', status: 'DRAFT', publishedAt: null, updatedAt: '2026-09-10T00:00:00.000Z' }),
      summary({ id: 'live', publishedAt: '2026-01-01T00:00:00.000Z' }),
    ];
    expect(sortByPublishedDesc(items).map((item) => item.id)).toEqual(['live', 'draft']);
  });
});

describe('默认封面', () => {
  it('无封面时按分类生成默认封面，不依赖上传者美工能力', () => {
    expect(defaultCoverFor('PRIVATE_MESSAGE')).toBe('category-cover:PRIVATE_MESSAGE');
  });
});
