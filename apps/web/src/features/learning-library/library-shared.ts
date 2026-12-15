import { parseLibraryBody, serializeLibraryBody, type LibraryBody } from './library-body';
import dayjs from 'dayjs';
import { apiUrl } from '../../api';
import type { LibraryBrandScope, LibraryCategory, LibraryForm, LibraryResourceDetail, LibraryStatus, Team, User } from '../../types';

/** 学习库组件共用的工作台数据切片，与 App 里 useWorkspace() 的返回结构保持一致。 */
export type LibraryWorkspaceData = { user?: User; teams: Team[]; members: User[] };

export type { LibraryResourceDetail };

/** 服务端会下发中文 label；这里是离线兜底与审核队列等拿不到 options 时的取值。 */
export const categoryLabels: Record<LibraryCategory, string> = {
  PRIVATE_MESSAGE: '私信分享',
  CONTENT_SHARING: '内容分享',
  DAILY_LEAD_TOP: '每日客资 TOP 分享',
  CONSULTATION_FEEDBACK: '咨询反馈总结分享',
};

export const libraryModules = [
  { id:'acquisition',label:'获客',categories:['PRIVATE_MESSAGE','CONTENT_SHARING'] },
  { id:'dispatch-quality',label:'派单与质量',categories:['DAILY_LEAD_TOP'] },
  { id:'conversion',label:'转化',categories:['CONSULTATION_FEEDBACK'] },
] as const satisfies ReadonlyArray<{id:string;label:string;categories:readonly LibraryCategory[]}>;
export type LibraryModuleId = typeof libraryModules[number]['id'];

export const formLabels: Record<LibraryForm, string> = { TEXT: '纯文字', IMAGE_TEXT: '图文', VIDEO: '视频' };

/** 只有总超管能看到品牌实名；其余账号只知道「本品牌 / 共享资料」。 */
export const scopeLabels: Record<LibraryBrandScope, string> = { ZHENYAN: '帧颜专属', YEMEI: '野美专属', SHARED: '两品牌通用' };
export const scopeLabelForViewer = (scope: LibraryBrandScope, viewer?: User) =>
  viewer?.role === 'SUPER_ADMIN' ? scopeLabels[scope] : scope === 'SHARED' ? '共享资料' : '本品牌资料';

export const statusLabels: Record<LibraryStatus, string> = {
  DRAFT: '草稿',
  PENDING_REVIEW: '待审核',
  CHANGES_REQUESTED: '退回修改',
  PUBLISHED: '已发布',
  ARCHIVED: '已归档',
};

export const statusColors: Record<LibraryStatus, string> = {
  DRAFT: 'default',
  PENDING_REVIEW: 'gold',
  CHANGES_REQUESTED: 'red',
  PUBLISHED: 'green',
  ARCHIVED: 'default',
};

export const scopeColors: Record<LibraryBrandScope, string> = { ZHENYAN: 'purple', YEMEI: 'magenta', SHARED: 'blue' };

/** 状态是服务端下发的字符串，取值前统一兜底，避免出现 undefined。 */
export const statusLabel = (code: string | null | undefined) => statusLabels[code as LibraryStatus] ?? code ?? '—';
export const statusColor = (code: string | null | undefined) => statusColors[code as LibraryStatus] ?? 'default';

export const sensitiveHintLabels: Record<string, string> = {
  PHONE_NUMBER: '手机号',
  WECHAT_ID: '微信号',
  CHAT_SCREENSHOT: '聊天记录截图',
  IDENTITY_DOCUMENT: '身份证 / 银行卡等证件信息',
};

const sensitiveHintAdvice: Record<string, string> = {
  PHONE_NUMBER: '请把手机号改为脱敏写法（如 138****5678）或删除',
  WECHAT_ID: '请删除微信号、二维码或「加微信」引导话术',
  CHAT_SCREENSHOT: '请打码客户昵称、头像与聊天内容，或换成脱敏后的示意截图',
  IDENTITY_DOCUMENT: '未经明确授权不得公开客户证件信息，请整段删除',
};

export const sensitiveHintText = (hints: string[]) =>
  hints.map((hint) => `${sensitiveHintLabels[hint] ?? hint}（${sensitiveHintAdvice[hint] ?? '请核对是否已脱敏'}）`);

/**
 * 错误码 → 中文文案。api() 在服务端返回 {error:'CODE'} 时抛出以 CODE 为 message 的错误，
 * 因此这里按仓库既有风格把错误码翻成能给用户看的提示。
 */
const errorMessages: Record<string, string> = {
  NO_BRAND_SCOPE: '缺少有效团队归属，无法投稿：请联系管理员核对你的团队归属。',
  FORBIDDEN: '当前账号没有学习库权限，请联系超管开通 LEARNING 权限。',
  NOT_FOUND: '这篇资料不存在，或当前账号无权查看。',
  INVALID_CATEGORY: '业务分类不在允许范围内，请重新选择四类分类之一。',
  INVALID_FORM: '内容形式不正确，请重新选择纯文字 / 图文 / 视频。',
  INVALID_BRAND_SCOPE: '发布范围不正确，请刷新后重试。',
  TITLE_REQUIRED: '请填写标题，标题会出现在卡片和搜索结果里。',
  SUMMARY_REQUIRED: '请用一句话写清「这篇能解决什么问题」，它是卡片首屏摘要。',
  BODY_INVALID: '正文格式暂不支持或内容不完整，请重新读取；原文章会保留。',
  BODY_REQUIRED: '正文还没有上传成功，请先在正文框填写内容并保存。',
  BODY_TOO_LONG: '正文超过字数上限，请精简后再提交。',
  BODY_TOO_LARGE: '正文对象超过体积上限，请精简后再提交。',
  STATISTIC_DATE_REQUIRED: '「每日客资 TOP 分享」必须填写统计日期，避免把不确定的数字当成实时排名。',
  FORM_MEDIA_MISMATCH: '纯文字稿件不能带图片或视频，请删除媒体，或把内容形式改为图文 / 视频。',
  IMAGE_REQUIRED_FOR_FORM: '图文稿件至少需要 1 张图片，请先上传图片。',
  VIDEO_REQUIRED_FOR_FORM: '视频稿件必须上传 1 个视频。',
  VIDEO_NOT_ALLOWED_FOR_FORM: '只有「视频」形式的稿件才能上传视频，请先调整内容形式。',
  IMAGE_NOT_ALLOWED_FOR_FORM: '纯文字稿件不能上传图片，请调整内容形式或删掉图片。',
  IMAGE_LIMIT_REACHED: '图片数量已达上限，请删减后再上传。',
  VIDEO_LIMIT_REACHED: '视频数量已达上限（单篇 1 个）。',
  IMAGE_TOO_LARGE: '图片超过单张体积上限，请压缩后重传。',
  VIDEO_TOO_LARGE: '视频超过体积上限，请压缩后重传。',
  UNSUPPORTED_IMAGE_TYPE: '图片仅支持 JPG / PNG / WebP，请转成这几种格式后重传。',
  UNSUPPORTED_VIDEO_TYPE: '视频仅支持 MP4（H.264）。若无法在线预览，请转码后重传。',
  INVALID_UPLOAD_SIZE: '文件体积为 0 或无法识别，请重新选择文件。',
  INVALID_UPLOAD_KIND: '上传类型不正确，请刷新页面后重试。',
  INVALID_UPLOAD_TICKET: '上传授权已失效，请点「重试」重新申请授权；不需要重新选择文件。',
  OSS_UPLOAD_FORBIDDEN: '对象存储拒绝了本次上传授权，请点「重试」获取新授权；仍失败请联系管理员检查对象存储权限与跨域配置。',
  UPLOAD_REQUEST_TOO_LARGE: '上传请求被服务拒绝，可能是文件过大或上传地址异常。请点「重试」；持续失败请联系管理员。',
  INVALID_READ_TICKET: '读取地址已过期，请点「重新获取授权」；不需要重新上传文件。',
  INVALID_OBJECT_KEY: '对象地址不合法，本次上传被拒绝。',
  OBJECT_NOT_FOUND: '文件没有传完（服务端未找到对象），请在列表里点「重试」再传一次。',
  OBJECT_TOO_LARGE: '对象体积超过上限，已被拒绝。',
  RESOURCE_NOT_EDITABLE: '当前状态不可编辑：已提交审核或已发布的稿件需要先退回，已发布内容的改动会形成待审新版本。',
  RESOURCE_ARCHIVED: '这篇资料已归档，不能再开新版本：归档是终态，如需继续维护请新建一篇投稿。',
  DELETE_CONFIRM_REQUIRED: '彻底删除必须二次确认（需要输入稿件标题）；确认前不会删除任何内容。',
  INVALID_STATUS_TRANSITION: '当前状态不允许这一步操作，请刷新后查看最新状态。',
  REVIEW_REASON_REQUIRED: '退回必须写明原因，否则投稿人不知道要改什么。',
  SHARED_REQUIRES_GLOBAL_ADMIN: '共享发布只能由总超管处理。',
  COLLECTION_TITLE_REQUIRED: '请填写合集名称。',
  INVALID_COLLECTION_RESOURCE: '合集只能收录当前范围内已发布的资料，请重新选择。',
  INVALID_COLLECTION_COVER: '请选择一篇已收录且含封面的资料作为合集封面。',
};

export const libraryErrorText = (error: unknown, fallback = '操作没有成功，请稍后重试。') => {
  const code = error instanceof Error ? error.message : '';
  if (!code) return fallback;
  if (errorMessages[code]) return errorMessages[code];
  if (code.includes('请求失败')) return '系统暂时无法完成这次请求，请检查网络后重试。';
  return fallback;
};

/** 详情读取失败时的原因，避免出现空白页。 */
export const libraryDetailErrorText = (error: unknown) => {
  const code = error instanceof Error ? error.message : '';
  if (code === 'NOT_FOUND') return '这篇资料不存在，或当前账号无权查看。';
  return libraryErrorText(error, '资料暂时无法读取，请稍后重试。');
};

export const memberName = (members: User[], userId: string | null | undefined, currentUserId?: string) => {
  if (!userId) return '未知投稿人';
  if (currentUserId && userId === currentUserId) return '我';
  return members.find((member) => member.id === userId)?.name ?? '未知投稿人';
};

/** 代管场景要能定位到人：查不到姓名时直接显示作者 ID，而不是笼统的「未知投稿人」。 */
export const memberNameOrId = (members: User[], userId: string | null | undefined) => {
  if (!userId) return '未知作者';
  return members.find((member) => member.id === userId)?.name ?? userId;
};

export const teamLabel = (teams: Team[], teamId: string | null | undefined, viewer?: User) => {
  if (!teamId) return '未分配团队';
  const team = teams.find((item) => item.id === teamId);
  return team ? (viewer?.role === 'SUPER_ADMIN' ? `${team.name}（${team.brand === 'YEMEI' ? '野美' : '帧颜'}）` : team.name) : '未分配团队';
};

export const formatDateLabel = (value: string | null | undefined, empty = '尚未发布') =>
  value ? dayjs(value).format('YYYY年M月D日') : empty;

export const formatDateTime = (value: string | null | undefined) => (value ? dayjs(value).format('YYYY-MM-DD HH:mm') : '—');

/** 服务端下发的是 /api 开头的短期签名地址，必须统一过 apiUrl 才能取到资源。 */
export const signedUrl = (path: string | null | undefined) => (path ? apiUrl(path) : undefined);

const BODY_FORMAT = 'workbench-learning-library-body';

/** 正文以 JSON 对象直传 OSS，数据库只存 key；读取时兼容纯文本对象。 */
export const buildBodyObject = (text: string | LibraryBody) => typeof text === 'string' ? JSON.stringify({ format: BODY_FORMAT, version: 1, text }) : serializeLibraryBody(text);

export const parseBodyObject = (raw: string) => {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && typeof (parsed as { text?: unknown }).text === 'string') {
      return (parsed as { text: string }).text;
    }
  } catch {
    /* 兼容直接上传纯文本的正文对象。 */
  }
  return raw;
};

export const bodyObjectSize = (text: string | LibraryBody) => new Blob([buildBodyObject(text)]).size;

/** 按短期签名地址读取对象；过期或无权时抛出服务端错误码。 */
export const fetchSigned = async (url: string) => {
  const response = await fetch(apiUrl(url));
  if (!response.ok) {
    const payload = await response.json().catch(() => undefined);
    throw new Error(payload?.error ?? `请求失败 ${response.status}`);
  }
  return response;
};

export const readBodyDocument = async (url: string) => parseLibraryBody(await (await fetchSigned(url)).text());

export const readBodyObject = async (url: string) => parseBodyObject(await (await fetchSigned(url)).text());

/** 上传前先读出视频时长，服务端据此校验时长上限。读取失败返回 null，交给服务端判定。 */
export const probeVideoDurationMs = (file: File) =>
  new Promise<number | null>((resolve) => {
    if (typeof document === 'undefined') return resolve(null);
    const video = document.createElement('video');
    const url = URL.createObjectURL(file);
    let settled = false;
    const finish = (value: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      video.removeAttribute('src');
      URL.revokeObjectURL(url);
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), 8000);
    video.preload = 'metadata';
    video.onloadedmetadata = () => finish(Number.isFinite(video.duration) ? Math.round(video.duration * 1000) : null);
    video.onerror = () => finish(null);
    video.src = url;
  });

export const formatDuration = (durationMs: number | null | undefined) => {
  if (!durationMs || durationMs <= 0) return '时长未知';
  const totalSeconds = Math.round(durationMs / 1000);
  return `${Math.floor(totalSeconds / 60)} 分 ${totalSeconds % 60} 秒`;
};

export const formatBytes = (bytes: number) => {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
};

/**
 * 一键通过前的必填校验，与提交审核时的校验保持一致。
 * 审核接口只看已保存内容，服务端不会重跑必填校验，因此这里必须先挡住，避免绕过必填把空稿发出去。
 */
export const reviewBlockers = (detail: { title: string; summary: string; bodyUrl: string | null; category: LibraryCategory; statisticDate: string | null }) => {
  if (!detail.title.trim()) return '这篇稿件没有标题，不能直接通过：请退回要求补充标题。';
  if (!detail.summary.trim()) return '这篇稿件缺少「这篇能解决什么问题」的摘要，不能直接通过：请退回要求补充。';
  if (!detail.bodyUrl) return '这篇稿件的正文缺失或你无权读取，不能直接通过：请退回要求补充正文。';
  if (detail.category === 'DAILY_LEAD_TOP' && !detail.statisticDate) return '「每日客资 TOP 分享」缺少统计日期，不能直接通过：请退回要求补充统计日期。';
  return null;
};

/**
 * 正文的本地脱敏预检。服务端只对标题、摘要、标签做敏感信息识别（正文存在 OSS，不下发解析结果），
 * 这里用同一组规则的本地副本，在提交前提醒发布者核对脱敏；只是提示，不拦截提交，最终以审核为准。
 */
export const localBodyHints = (text: string) => {
  const hints: string[] = [];
  if (/(?<!\d)1[3-9]\d{9}(?!\d)/.test(text)) hints.push('手机号');
  if (/微信号|加微信|微信同号|wx[:：]|vx[:：]/i.test(text)) hints.push('微信号');
  if (/截图|聊天记录/.test(text)) hints.push('聊天记录截图');
  if (/身份证|银行卡|支付宝账号/.test(text)) hints.push('身份证 / 银行卡等证件信息');
  return hints;
};

export const isImageMime = (mimeType: string | null | undefined) => !!mimeType && mimeType.startsWith('image/');
export const isVideoMime = (mimeType: string | null | undefined) => !!mimeType && mimeType.startsWith('video/');
