import { expect, it } from 'vitest';
import { publishedUpdateAt } from './resource-status';
it('only announces reviewed published revisions, never draft edits or review activity', () => {
  const reviewedAt = new Date('2026-12-15T08:00:00Z');
  expect(publishedUpdateAt({ status: 'PUBLISHED', version: 2, reviewedAt })).toBe(reviewedAt.toISOString());
  expect(publishedUpdateAt({ status: 'DRAFT', version: 3, reviewedAt })).toBeNull();
  expect(publishedUpdateAt({ status: 'PENDING_REVIEW', version: 3, reviewedAt })).toBeNull();
  expect(publishedUpdateAt({ status: 'PUBLISHED', version: 1, reviewedAt })).toBeNull();
  expect(publishedUpdateAt({ status: 'PUBLISHED', version: 2, reviewedAt: null })).toBeNull();
  expect(publishedUpdateAt(null)).toBeNull();
});
