import type { ResourceCategory, ResourceForm } from './types';

const positiveInt = (value: string | undefined, fallback: number) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
};

/**
 * 第一版上传限额。做成配置而不是写死在页面里，便于按实际带宽和成本调整。
 * 超限必须在上传前说明，不能传到一半才无声失败。
 */
export const uploadLimits = {
  maxImages: positiveInt(process.env.LEARNING_LIBRARY_MAX_IMAGES, 12),
  maxImageBytes: positiveInt(process.env.LEARNING_LIBRARY_MAX_IMAGE_BYTES, 10 * 1024 * 1024),
  maxVideos: positiveInt(process.env.LEARNING_LIBRARY_MAX_VIDEOS, 1),
  maxVideoBytes: positiveInt(process.env.LEARNING_LIBRARY_MAX_VIDEO_BYTES, 300 * 1024 * 1024),
  maxVideoMs: positiveInt(process.env.LEARNING_LIBRARY_MAX_VIDEO_MS, 15 * 60 * 1000),
  maxTextChars: positiveInt(process.env.LEARNING_LIBRARY_MAX_TEXT_CHARS, 30_000),
};

const imageMimeTypes = ['image/jpeg', 'image/png', 'image/webp'];
const videoMimeTypes = ['video/mp4'];

export type UploadIntent = {
  form: ResourceForm;
  kind: 'COVER' | 'IMAGE' | 'VIDEO' | 'BODY';
  mimeType: string;
  sizeBytes: number;
  durationMs?: number | null;
  existingImages: number;
  existingVideos: number;
};

/**
 * 在签发上传授权之前校验意图。返回错误码而不是抛异常，与仓库其他接口一致。
 */
export const validateUploadIntent = (intent: UploadIntent): string | null => {
  if (!Number.isFinite(intent.sizeBytes) || intent.sizeBytes <= 0) return 'INVALID_UPLOAD_SIZE';
  if (intent.kind === 'VIDEO') {
    if (intent.form !== 'VIDEO') return 'VIDEO_NOT_ALLOWED_FOR_FORM';
    if (intent.existingVideos >= uploadLimits.maxVideos) return 'VIDEO_LIMIT_REACHED';
    if (!videoMimeTypes.includes(intent.mimeType)) return 'UNSUPPORTED_VIDEO_TYPE';
    if (intent.sizeBytes > uploadLimits.maxVideoBytes) return 'VIDEO_TOO_LARGE';
    if (intent.durationMs != null && intent.durationMs > uploadLimits.maxVideoMs) return 'VIDEO_TOO_LONG';
    return null;
  }
  if (intent.kind === 'IMAGE' || intent.kind === 'COVER') {
    if (intent.form === 'TEXT') return 'IMAGE_NOT_ALLOWED_FOR_FORM';
    if (intent.kind === 'IMAGE' && intent.existingImages >= uploadLimits.maxImages) return 'IMAGE_LIMIT_REACHED';
    if (!imageMimeTypes.includes(intent.mimeType)) return 'UNSUPPORTED_IMAGE_TYPE';
    if (intent.sizeBytes > uploadLimits.maxImageBytes) return 'IMAGE_TOO_LARGE';
    return null;
  }
  if (intent.kind === 'BODY' && intent.sizeBytes > uploadLimits.maxTextChars * 4) return 'BODY_TOO_LARGE';
  return null;
};

export type DraftInput = {
  category: string;
  form: string;
  title: string;
  summary: string;
  tags: string[];
  body: string;
  imageCount: number;
  videoCount: number;
  statisticDate?: string | null;
};

const categoryCodes = ['PRIVATE_MESSAGE', 'CONTENT_SHARING', 'DAILY_LEAD_TOP', 'CONSULTATION_FEEDBACK'];
const formCodes = ['TEXT', 'IMAGE_TEXT', 'VIDEO'];

/**
 * 校验一篇稿件的必填项。每篇至少要有标题、分类、内容形式、摘要「解决的问题」和正文。
 * TOP 分享还需填写统计日期，防止把不确定的 CRM 数字包装成实时排名。
 */
export const validateDraft = (input: DraftInput): string | null => {
  if (!categoryCodes.includes(input.category)) return 'INVALID_CATEGORY';
  if (!formCodes.includes(input.form)) return 'INVALID_FORM';
  if (!input.title.trim()) return 'TITLE_REQUIRED';
  if (!input.summary.trim()) return 'SUMMARY_REQUIRED';
  if (!input.body.trim()) return 'BODY_REQUIRED';
  if (input.body.length > uploadLimits.maxTextChars) return 'BODY_TOO_LONG';
  if (input.category === 'DAILY_LEAD_TOP' && !input.statisticDate) return 'STATISTIC_DATE_REQUIRED';
  if (input.form === 'TEXT' && (input.imageCount > 0 || input.videoCount > 0)) return 'FORM_MEDIA_MISMATCH';
  if (input.form === 'IMAGE_TEXT' && input.imageCount === 0) return 'IMAGE_REQUIRED_FOR_FORM';
  if (input.form === 'VIDEO' && input.videoCount === 0) return 'VIDEO_REQUIRED_FOR_FORM';
  if (input.form === 'VIDEO' && input.videoCount > uploadLimits.maxVideos) return 'VIDEO_LIMIT_REACHED';
  if (input.imageCount > uploadLimits.maxImages) return 'IMAGE_LIMIT_REACHED';
  return null;
};

/**
 * 敏感信息提示。第一版不做自动拦截，只在投稿与审核页面提示发布者和审核者核对脱敏，
 * 最终的退回决定仍由审核人做出。
 */
export const sensitiveHints = (text: string): string[] => {
  const hints: string[] = [];
  if (/(?<!\d)1[3-9]\d{9}(?!\d)/.test(text)) hints.push('PHONE_NUMBER');
  if (/微信号|加微信|微信同号|wx[:：]|vx[:：]/i.test(text)) hints.push('WECHAT_ID');
  if (/截图|聊天记录/.test(text)) hints.push('CHAT_SCREENSHOT');
  if (/身份证|银行卡|支付宝账号/.test(text)) hints.push('IDENTITY_DOCUMENT');
  return hints;
};
