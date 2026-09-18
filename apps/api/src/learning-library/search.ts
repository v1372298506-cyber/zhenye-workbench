import type { LibraryResourceSummary, ResourceBrandScope, ResourceCategory, ResourceForm } from './types';

export type ResourceFilters = {
  query?: string;
  category?: ResourceCategory | null;
  form?: ResourceForm | null;
  brandScope?: ResourceBrandScope | null;
};

/**
 * 第一版只检索标题、摘要、标签和分类，不检索 OSS 正文。
 * 正文全文检索需要单独的索引与权限设计，留到后续版本。
 */
export const matchesQuery = (resource: LibraryResourceSummary, query: string): boolean => {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  const haystack = [resource.title, resource.summary, ...(resource.tags ?? [])];
  return haystack.some((value) => String(value ?? '').toLowerCase().includes(needle));
};

/**
 * 组合筛选。全部条件为「与」关系；未传的条件不参与过滤，
 * 空结果由前端提供清除筛选动作，而不是在这里回落到全量。
 */
export const filterResources = <T extends LibraryResourceSummary>(
  resources: T[],
  filters: ResourceFilters,
): T[] =>
  resources.filter((resource) => {
    if (filters.category && resource.category !== filters.category) return false;
    if (filters.form && resource.form !== filters.form) return false;
    if (filters.brandScope && resource.brandScope !== filters.brandScope) return false;
    return matchesQuery(resource, filters.query ?? '');
  });

/**
 * 默认按发布时间倒序。未发布的稿件没有发布时间，排在已发布内容之后，
 * 并以 updatedAt 作为稳定次序，避免同一请求内顺序抖动。
 */
export const sortByPublishedDesc = <T extends LibraryResourceSummary & { updatedAt?: string }>(resources: T[]): T[] =>
  [...resources].sort((a, b) => {
    if (a.publishedAt && b.publishedAt) return b.publishedAt.localeCompare(a.publishedAt);
    if (a.publishedAt) return -1;
    if (b.publishedAt) return 1;
    return String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? ''));
  });

/** 无封面时用克制的分类默认封面，不依赖上传者的美工能力。 */
export const defaultCoverFor = (category: ResourceCategory): string => `category-cover:${category}`;
