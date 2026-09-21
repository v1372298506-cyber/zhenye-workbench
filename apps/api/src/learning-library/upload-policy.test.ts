import { describe, expect, it } from 'vitest';
import { sensitiveHints, uploadLimits, validateDraft, validateUploadIntent } from './upload-policy';
import type { DraftInput, UploadIntent } from './upload-policy';

const intent = (overrides: Partial<UploadIntent> = {}): UploadIntent => ({
  form: 'IMAGE_TEXT',
  kind: 'IMAGE',
  mimeType: 'image/jpeg',
  sizeBytes: 1024,
  existingImages: 0,
  existingVideos: 0,
  ...overrides,
});

const draft = (overrides: Partial<DraftInput> = {}): DraftInput => ({
  category: 'CONTENT_SHARING',
  form: 'TEXT',
  title: '标题',
  summary: '解决了什么',
  tags: [],
  body: '正文内容',
  imageCount: 0,
  videoCount: 0,
  ...overrides,
});

describe('上传意图校验', () => {
  it('超限必须在上传前拦下，不能传到一半才失败', () => {
    expect(validateUploadIntent(intent({ sizeBytes: uploadLimits.maxImageBytes + 1 }))).toBe('IMAGE_TOO_LARGE');
    expect(validateUploadIntent(intent({ existingImages: uploadLimits.maxImages }))).toBe('IMAGE_LIMIT_REACHED');
  });

  it('非白名单类型被拒绝', () => {
    expect(validateUploadIntent(intent({ mimeType: 'image/gif' }))).toBe('UNSUPPORTED_IMAGE_TYPE');
    expect(validateUploadIntent(intent({ form: 'VIDEO', kind: 'VIDEO', mimeType: 'video/webm' }))).toBe('UNSUPPORTED_VIDEO_TYPE');
  });

  it('视频只允许一个，且限制体积，但不限制时长', () => {
    const video = { form: 'VIDEO' as const, kind: 'VIDEO' as const, mimeType: 'video/mp4', existingImages: 0 };
    expect(validateUploadIntent({ ...video, sizeBytes: 1024, existingVideos: 1 })).toBe('VIDEO_LIMIT_REACHED');
    expect(validateUploadIntent({ ...video, sizeBytes: uploadLimits.maxVideoBytes + 1, existingVideos: 0 })).toBe('VIDEO_TOO_LARGE');
    // 4 小时的培训视频也必须放行：时长不设上限
    expect(validateUploadIntent({ ...video, sizeBytes: 1024, existingVideos: 0, durationMs: 4 * 60 * 60 * 1000 })).toBeNull();
    expect(validateUploadIntent({ ...video, sizeBytes: 1024, existingVideos: 0 })).toBeNull();
  });

  it('纯文字稿件不允许带图片或视频', () => {
    expect(validateUploadIntent(intent({ form: 'TEXT' }))).toBe('IMAGE_NOT_ALLOWED_FOR_FORM');
  });

  it('体积必须为正数', () => {
    expect(validateUploadIntent(intent({ sizeBytes: 0 }))).toBe('INVALID_UPLOAD_SIZE');
    expect(validateUploadIntent(intent({ sizeBytes: Number.NaN }))).toBe('INVALID_UPLOAD_SIZE');
  });
});

describe('稿件必填校验', () => {
  it('标题、摘要、正文必填', () => {
    expect(validateDraft(draft({ title: '  ' }))).toBe('TITLE_REQUIRED');
    expect(validateDraft(draft({ summary: '' }))).toBe('SUMMARY_REQUIRED');
    expect(validateDraft(draft({ body: '   ' }))).toBe('BODY_REQUIRED');
  });

  it('分类与内容形式必须是固定枚举', () => {
    expect(validateDraft(draft({ category: '随便写的' }))).toBe('INVALID_CATEGORY');
    expect(validateDraft(draft({ form: 'GIF' }))).toBe('INVALID_FORM');
  });

  it('每日客资 TOP 分享必须填统计日期，避免把数字包装成实时排名', () => {
    expect(validateDraft(draft({ category: 'DAILY_LEAD_TOP' }))).toBe('STATISTIC_DATE_REQUIRED');
    expect(validateDraft(draft({ category: 'DAILY_LEAD_TOP', statisticDate: '2026-09-01' }))).toBeNull();
  });

  it('内容形式与媒体数量必须一致', () => {
    expect(validateDraft(draft({ form: 'TEXT', imageCount: 1 }))).toBe('FORM_MEDIA_MISMATCH');
    expect(validateDraft(draft({ form: 'IMAGE_TEXT' }))).toBe('IMAGE_REQUIRED_FOR_FORM');
    expect(validateDraft(draft({ form: 'VIDEO' }))).toBe('VIDEO_REQUIRED_FOR_FORM');
    expect(validateDraft(draft({ form: 'IMAGE_TEXT', imageCount: 3 }))).toBeNull();
    expect(validateDraft(draft({ form: 'VIDEO', videoCount: 1 }))).toBeNull();
  });

  it('正文超过上限被拒绝', () => {
    expect(validateDraft(draft({ body: 'x'.repeat(uploadLimits.maxTextChars + 1) }))).toBe('BODY_TOO_LONG');
  });
});

describe('敏感信息提示', () => {
  it('识别手机号、微信号、聊天截图与证件信息', () => {
    expect(sensitiveHints('客户电话 13812345678')).toContain('PHONE_NUMBER');
    expect(sensitiveHints('加微信详聊')).toContain('WECHAT_ID');
    expect(sensitiveHints('附聊天记录截图')).toContain('CHAT_SCREENSHOT');
    expect(sensitiveHints('请勿外传身份证')).toContain('IDENTITY_DOCUMENT');
  });

  it('正常业务描述不误报', () => {
    expect(sensitiveHints('本期私信转化率提升 12%，话术见附件')).toEqual([]);
  });

  it('手机号必须独立成串，混在长数字里不误判', () => {
    expect(sensitiveHints('订单号 1381234567890123')).not.toContain('PHONE_NUMBER');
  });
});
