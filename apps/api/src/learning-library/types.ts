import type { Brand } from '../access-scope';

/**
 * 学习库稿件发布范围。两个品牌专属，或两品牌通用。
 * 「两品牌一起看」只指可看 SHARED，不代表帧颜组员能看到野美专属内容。
 */
export type ResourceBrandScope = Brand | 'SHARED';

/**
 * 稿件与版本共用的状态。
 * 已发布内容改版时，新版本进入 PENDING_REVIEW，旧版本继续可读，因此状态必须逐版本记录。
 */
export type ResourceStatus = 'DRAFT' | 'PENDING_REVIEW' | 'CHANGES_REQUESTED' | 'PUBLISHED' | 'ARCHIVED';

/** 业务分类固定四类，与内容形式是两个维度，不把形式混作分类。 */
export type ResourceCategory = 'PRIVATE_MESSAGE' | 'CONTENT_SHARING' | 'DAILY_LEAD_TOP' | 'CONSULTATION_FEEDBACK';

/** 内容形式：纯文字、图文、视频。 */
export type ResourceForm = 'TEXT' | 'IMAGE_TEXT' | 'VIDEO';

export const resourceCategories: Array<{ code: ResourceCategory; label: string }> = [
  { code: 'PRIVATE_MESSAGE', label: '私信分享' },
  { code: 'CONTENT_SHARING', label: '内容分享' },
  { code: 'DAILY_LEAD_TOP', label: '每日客资 TOP 分享' },
  { code: 'CONSULTATION_FEEDBACK', label: '咨询反馈总结分享' },
];

export const resourceForms: Array<{ code: ResourceForm; label: string }> = [
  { code: 'TEXT', label: '纯文字' },
  { code: 'IMAGE_TEXT', label: '图文' },
  { code: 'VIDEO', label: '视频' },
];

export const brandScopeLabels: Record<ResourceBrandScope, string> = {
  ZHENYAN: '帧颜专属',
  YEMEI: '野美专属',
  SHARED: '两品牌通用',
};

/** 稿件上对外暴露的字段；OSS object key 与正文不在列表接口返回。 */
export type LibraryResourceSummary = {
  id: string;
  authorId: string;
  brandScope: ResourceBrandScope;
  status: ResourceStatus;
  category: ResourceCategory;
  form: ResourceForm;
  title: string;
  summary: string;
  tags: string[];
  publishedAt: string | null;
};

/** 审核队列使用的完整稿件记录。 */
export type LibraryResourceRecord = LibraryResourceSummary & {
  teamId: string | null;
  currentRevisionId: string | null;
  reviewerId: string | null;
  reviewNote: string | null;
  updatedAt: string;
};
