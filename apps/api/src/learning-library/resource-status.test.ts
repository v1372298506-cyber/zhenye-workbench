import { describe, expect, it } from 'vitest';
import {
  canTransition,
  isArchived,
  isAuthorEditable,
  isPubliclyReadable,
  isReviewQueueStatus,
  nextStatuses,
  reviewDecisionError,
  submitTargetStatus,
} from './resource-status';

describe('状态迁移', () => {
  it('草稿只能提交审核', () => {
    expect(canTransition('DRAFT', 'PENDING_REVIEW')).toBe(true);
    expect(canTransition('DRAFT', 'PUBLISHED')).toBe(false);
  });

  it('待审可以发布、退回修改或归档', () => {
    expect(nextStatuses('PENDING_REVIEW').sort()).toEqual(['ARCHIVED', 'CHANGES_REQUESTED', 'PUBLISHED']);
  });

  it('被退回的稿件可以改完重投', () => {
    expect(canTransition('CHANGES_REQUESTED', 'PENDING_REVIEW')).toBe(true);
    expect(canTransition('CHANGES_REQUESTED', 'PUBLISHED')).toBe(false);
  });

  it('已发布内容不能直接改状态，改版必须走新版本', () => {
    expect(nextStatuses('PUBLISHED')).toEqual(['ARCHIVED']);
  });

  it('归档是终态，不硬删除已发布内容及审核记录', () => {
    expect(nextStatuses('ARCHIVED')).toEqual([]);
  });
});

describe('状态语义', () => {
  it('只有已发布对普通读者可见', () => {
    expect(isPubliclyReadable('PUBLISHED')).toBe(true);
    for (const status of ['DRAFT', 'PENDING_REVIEW', 'CHANGES_REQUESTED', 'ARCHIVED'] as const) {
      expect(isPubliclyReadable(status)).toBe(false);
    }
  });

  it('待审进入审核队列，归档不再出现', () => {
    expect(isReviewQueueStatus('PENDING_REVIEW')).toBe(true);
    expect(isArchived('ARCHIVED')).toBe(true);
    expect(isArchived('PUBLISHED')).toBe(false);
  });

  it('只有草稿和被退回的稿件允许作者编辑', () => {
    expect(isAuthorEditable('DRAFT')).toBe(true);
    expect(isAuthorEditable('CHANGES_REQUESTED')).toBe(true);
    expect(isAuthorEditable('PENDING_REVIEW')).toBe(false);
    expect(isAuthorEditable('PUBLISHED')).toBe(false);
  });
});

describe('提交落点', () => {
  it('普通投稿进入待审队列', () => {
    expect(submitTargetStatus(false)).toBe('PENDING_REVIEW');
  });

  it('总超管的投稿直接发布，这是对迁移表的一处有意绕过', () => {
    expect(submitTargetStatus(true)).toBe('PUBLISHED');
    // 绕过是刻意的：按迁移表 DRAFT 本不能直接到 PUBLISHED。
    expect(canTransition('DRAFT', 'PUBLISHED')).toBe(false);
  });
});

describe('审核决策', () => {
  it('通过不需要原因', () => {
    expect(reviewDecisionError(true, '')).toBeNull();
  });

  it('退回必须写明原因，否则投稿人不知道要改什么', () => {
    expect(reviewDecisionError(false, '')).toBe('REVIEW_REASON_REQUIRED');
    expect(reviewDecisionError(false, '   ')).toBe('REVIEW_REASON_REQUIRED');
    expect(reviewDecisionError(false, '含真实客户手机号，请脱敏')).toBeNull();
  });
});
