import type { ResourceStatus } from './types';

/**
 * 允许的状态迁移。归档是终态：已发布内容只能归档保留审计，不做硬删除。
 * 已发布稿件的改版不走 PUBLISHED→PENDING_REVIEW，而是新建一个 PENDING_REVIEW 版本，
 * 旧版本继续可读；审核通过后由 resource.currentRevisionId 指向新版本。
 */
const transitions: Record<ResourceStatus, ResourceStatus[]> = {
  DRAFT: ['PENDING_REVIEW'],
  PENDING_REVIEW: ['PUBLISHED', 'CHANGES_REQUESTED', 'ARCHIVED'],
  CHANGES_REQUESTED: ['PENDING_REVIEW', 'ARCHIVED'],
  PUBLISHED: ['ARCHIVED'],
  ARCHIVED: [],
};

export const canTransition = (from: ResourceStatus, to: ResourceStatus): boolean =>
  (transitions[from] ?? []).includes(to);

export const nextStatuses = (from: ResourceStatus): ResourceStatus[] => transitions[from] ?? [];

/** 稿件是否处于可被普通读者看到的状态。 */
export const isPubliclyReadable = (status: ResourceStatus): boolean => status === 'PUBLISHED';

/** 是否属于待审队列；审核页据此分队列。 */
export const isReviewQueueStatus = (status: ResourceStatus): boolean => status === 'PENDING_REVIEW';

/** 稿件是否已归档——归档后不出现在列表，也不再签发普通用户的媒体地址。 */
export const isArchived = (status: ResourceStatus): boolean => status === 'ARCHIVED';

/** 作者是否仍可编辑：草稿与被退回的稿件可改；已发布内容改动必须走新版本。 */
export const isAuthorEditable = (status: ResourceStatus): boolean =>
  status === 'DRAFT' || status === 'CHANGES_REQUESTED';

/**
 * 校验一次审核决策。退回必须写明原因，否则投稿人无法知道要改什么。
 */
export const reviewDecisionError = (approved: boolean, reason: string): string | null => {
  if (approved) return null;
  return reason.trim() ? null : 'REVIEW_REASON_REQUIRED';
};

/**
 * 提交审核后的落点状态。
 * 总超管是终审人，自己审自己没有意义，其投稿直接落到 PUBLISHED——
 * 这是对上面迁移表的一处有意绕过（DRAFT 本不能直接到 PUBLISHED），
 * 单独抽出来是为了让这条例外显式、可测，而不是藏在接口分支里。
 */
export const submitTargetStatus = (directPublish: boolean): ResourceStatus =>
  directPublish ? 'PUBLISHED' : 'PENDING_REVIEW';

/** Draft/review timestamps must never announce an update to ordinary readers. */
export const publishedUpdateAt = (revision: { status: ResourceStatus; version: number; reviewedAt: Date | null } | null | undefined): string | null =>
  revision?.status === 'PUBLISHED' && revision.version > 1 && revision.reviewedAt ? revision.reviewedAt.toISOString() : null;
