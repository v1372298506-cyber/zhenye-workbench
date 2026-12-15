import { LibraryBodyEditor } from './LibraryBodyEditor';
import { bodyTextOf, emptyBody, type LibraryBody } from './library-body';
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { Alert, Button, Card, DatePicker, Drawer, Input, Modal, Progress, Select, Space, Spin, Tag, Typography, Upload, message } from 'antd';
import { PlusOutlined, DeleteOutlined, FileTextOutlined, EyeOutlined, PictureOutlined, ReloadOutlined, SaveOutlined, SendOutlined, VideoCameraOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { api, uploadToTicket } from '../../api';
import type { LibraryBrandScope, LibraryCategory, LibraryForm, LibraryOptions, LibraryResource, LibraryUploadTicket } from '../../types';
import { LibraryBodyView, SensitiveNotice } from './LibraryDetail';
import { bodyObjectSize, buildBodyObject, categoryLabels, formLabels, formatBytes, formatDuration, libraryErrorText, libraryModules, localBodyHints, memberName, memberNameOrId, probeVideoDurationMs, readBodyDocument, scopeLabelForViewer, signedUrl, statusColor, statusLabel, type LibraryResourceDetail, type LibraryWorkspaceData } from './library-shared';
import { LibraryNotePreview } from './LibraryNotePreview';
import { videoMedia } from './LibraryCover';
import './learning-library.css';
import './library-studio.css';

const imageMimeTypes = ['image/jpeg', 'image/png', 'image/webp'];
const videoMimeTypes = ['video/mp4'];
const uploadKindLabels: Record<'COVER' | 'IMAGE' | 'VIDEO' | 'BODY', string> = { COVER: '封面', IMAGE: '图片', VIDEO: '视频', BODY: '正文' };

type UploadTask = {
  key: string;
  name: string;
  kind: 'COVER' | 'IMAGE' | 'VIDEO';
  file: File;
  durationMs: number | null;
  status: 'UPLOADING' | 'VERIFYING' | 'FAILED';
  error?: string;
};

type Meta = { title: string; summary: string; tags: string[]; statisticDate?: string };

const emptyMeta: Meta = { title: '', summary: '', tags: [] };

const metaOf = (resource: LibraryResource | LibraryResourceDetail): Meta => ({
  title: resource.title,
  summary: resource.summary,
  tags: resource.tags,
  statisticDate: resource.statisticDate ?? undefined,
});

const metaKey = (meta: Meta) => [meta.title, meta.summary, meta.tags.join(''), meta.statisticDate ?? ''].join('');

export function LibraryEditor({ data, options, resourceId, open, onClose, onSaved, onOpenDetail }: {
  data: LibraryWorkspaceData;
  options: LibraryOptions;
  resourceId?: string;
  open: boolean;
  onClose: () => void;
  onSaved: (id: string) => void;
  onOpenDetail: (id: string) => void;
}) {
  const [id, setId] = useState(resourceId);
  const [category, setCategory] = useState<LibraryCategory>();
  const [form, setForm] = useState<LibraryForm | undefined>(options.forms.find(item => item.code === 'IMAGE_TEXT')?.code);
  // 只有总超管能自选发布范围；其他人由服务端按团队归属写死。
  const [brandScope, setBrandScope] = useState<LibraryBrandScope | undefined>(options.writableScopes[0]?.code);
  const [creating, setCreating] = useState(false);
  const [detail, setDetail] = useState<LibraryResourceDetail>();
  const [meta, setMeta] = useState<Meta>(emptyMeta);
  const [snapshot, setSnapshot] = useState<Meta>(emptyMeta);
  const [body, setBody] = useState<LibraryBody>(emptyBody);
  const bodyText = bodyTextOf(body);
  const [savedBody, setSavedBody] = useState(() => JSON.stringify(emptyBody()));
  const [bodyReadFailed, setBodyReadFailed] = useState('');
  const [bodyMissing, setBodyMissing] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [loadToken, setLoadToken] = useState(0);
  const [busy, setBusy] = useState<'save' | 'submit' | null>(null);
  const [uploads, setUploads] = useState<UploadTask[]>([]);
  const [showSaved, setShowSaved] = useState(false);
  const [preview, setPreview] = useState(false);
  const [submittedStatus, setSubmittedStatus] = useState<LibraryResource['status']>();
  const [confirmClose, setConfirmClose] = useState(false);
  const [actionIssue, setActionIssue] = useState('');
  // 不再依赖 Upload 组件嵌套的隐藏 input。编辑抽屉叠在详情抽屉上时，浏览器会偶发丢失它的点击事件。
  const videoFileInputRef = useRef<HTMLInputElement>(null);
  const limits = options.limits;

  const loadDetail = async (targetId: string, fillLocal: boolean) => {
    const result = await api<LibraryResourceDetail>(`/learning-library/resources/${targetId}`);
    setDetail(result);
    setCategory(result.category);
    setForm(result.form);
    setBrandScope(result.brandScope);
    // 只能编辑的状态由服务端 canEdit 判定：不可编辑时进入只读的「已提交」视图，避免用户白填一屏。
    // 已经进入终态（例如总超管直接发布）时保持只读，不因为 canEdit 重新为真而解锁。
    setSubmittedStatus((current) => (result.canEdit ? current : result.status));
    if (fillLocal) {
      setMeta(metaOf(result));
      setSnapshot(metaOf(result));
    }
    return result;
  };

  /**
   * 打开稿件准备编辑。已发布稿件先开一个待审新版本（幂等），
   * 之后按普通草稿流程编辑、上传、提交；读者在此期间继续看到旧版本。
   */
  const prepareEditable = async (targetId: string) => {
    const current = await api<LibraryResourceDetail>(`/learning-library/resources/${targetId}`);
    if (!current.canEdit || current.status !== 'PUBLISHED') return current;
    await api<{ id: string; version: number; status: string }>(`/learning-library/resources/${targetId}/revisions`, { method: 'POST' });
    return api<LibraryResourceDetail>(`/learning-library/resources/${targetId}`);
  };

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    setLoading(true);
    setLoadError('');
    prepareEditable(id)
      .then(async (result) => {
        if (cancelled) return;
        setDetail(result);
        setCategory(result.category);
        setForm(result.form);
        setBrandScope(result.brandScope);
        setSubmittedStatus(result.canEdit ? undefined : result.status);
        // 本地表单以服务端当前草稿版本（改版时就是复制出来的新版本）为初值。
        setMeta(metaOf(result));
        setSnapshot(metaOf(result));
        if (!result.bodyUrl) {
          setBodyMissing(true);
          setBodyReadFailed('');
          setBody(emptyBody());
          setSavedBody(JSON.stringify(emptyBody()));
          return;
        }
        try {
          const text = await readBodyDocument(result.bodyUrl);
          if (cancelled) return;
          setBody(text);
          setSavedBody(JSON.stringify(text));
          setBodyMissing(false);
          setBodyReadFailed('');
        } catch (error) {
          if (cancelled) return;
          setBodyReadFailed(libraryErrorText(error, '正文暂时无法读取，请稍后重试。'));
        }
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setDetail(undefined);
        setLoadError(libraryErrorText(error, '稿件无法打开，请稍后重试。'));
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
    // 只在打开一篇稿件时初始化本地表单，避免刷新媒体后覆盖正在编辑的内容。
  }, [id, loadToken]);

  const dirty = useMemo(() => metaKey(meta) !== metaKey(snapshot) || JSON.stringify(body) !== savedBody, [meta, snapshot, body, savedBody]);

  useEffect(() => {
    if (!open || !dirty) return;
    const handler = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [open, dirty]);

  const imageCount = detail?.media.filter((item) => item.mimeType?.startsWith('image/') || (!item.mimeType && !item.url?.includes('.mp4'))).length ?? 0;
  const videoCount = detail?.media.filter((item) => item.mimeType?.startsWith('video/') || item.url?.includes('.mp4')).length ?? 0;
  const pendingVideo = uploads.some((task) => task.kind === 'VIDEO');

  const close = () => {
    if (dirty) { setConfirmClose(true); return; }
    onClose();
  };

  const createDraft = async () => {
    if (!category || !form) { message.info('请先选择业务分类和内容形式'); return; }
    if (options.choosesBrandScope && !brandScope) { message.info('请选择这篇稿件的发布范围'); return; }
    setCreating(true);
    try {
      const created = await api<LibraryResource & { revisionId: string }>('/learning-library/resources', {
        method: 'POST',
        // brandScope 只有总超管传了才生效；其他角色即使传了也会被服务端覆盖成自己品牌。
        body: JSON.stringify({ category, form, brandScope: options.choosesBrandScope ? brandScope : undefined, title: '', summary: '', tags: [] }),
      });
      setId(created.id);
      setBrandScope(created.brandScope);
      message.success(options.publishesDirectly ? '草稿已建立：填完后提交会直接发布' : '草稿已建立：可以继续填写内容并上传媒体');
      onSaved(created.id);
    } catch (error) {
      message.error(libraryErrorText(error, '草稿建立失败，请稍后重试。'));
    } finally {
      setCreating(false);
    }
  };

  const uploadBody = async (text: LibraryBody) => {
    if (!id) return;
    const file = new File([buildBodyObject(text)], 'body.json', { type: 'application/json' });
    const ticket = await api<LibraryUploadTicket>(`/learning-library/resources/${id}/uploads`, {
      method: 'POST',
      body: JSON.stringify({ kind: 'BODY', mimeType: 'application/json', sizeBytes: file.size }),
    });
    await uploadToTicket(ticket, file);
    const result = await api<{ success: boolean }>(`/learning-library/resources/${id}/uploads/complete`, {
      method: 'POST',
      body: JSON.stringify({ objectKey: ticket.objectKey, kind: 'BODY' }),
    });
    if (!result.success) throw new Error('OBJECT_NOT_FOUND');
  };

  const patchMeta = async () => {
    if (!id) return;
    // statisticDate 只在填写了日期时才提交，避免把空值写成字符串 'null' 覆盖原值。
    const payload: Record<string, unknown> = { title: meta.title.trim(), summary: meta.summary.trim(), tags: meta.tags };
    if (meta.statisticDate) payload.statisticDate = meta.statisticDate;
    await api(`/learning-library/resources/${id}`, { method: 'PATCH', body: JSON.stringify(payload) });
  };

  /** 重新读取正文：只在用户主动点「重新读取」时使用，会覆盖下面尚未保存的正文。 */
  const reloadBody = async () => {
    if (!id) return;
    setBusy('save');
    try {
      const result = await loadDetail(id, false);
      if (!result.bodyUrl) {
        setBodyMissing(true);
        setBodyReadFailed('');
        setBody(emptyBody());
        setSavedBody(JSON.stringify(emptyBody()));
        return;
      }
      const text = await readBodyDocument(result.bodyUrl);
      setBody(text);
      setSavedBody(JSON.stringify(text));
      setBodyMissing(false);
      setBodyReadFailed('');
      message.success('正文已重新读取');
    } catch (error) {
      setBodyReadFailed(libraryErrorText(error, '正文仍然读不出来，请稍后重试。'));
    } finally {
      setBusy(null);
    }
  };

  /** 保存元数据与正文。由“保存草稿”和“直接发布”共用，避免发布过程把加载状态错误显示到另一个按钮上。 */
  const persistDraft = async () => {
    if (!id) throw new Error('DRAFT_NOT_FOUND');
    await patchMeta();
    if (JSON.stringify(body) !== savedBody) {
      await uploadBody(body);
      setSavedBody(JSON.stringify(body));
    }
    await loadDetail(id, false);
    const trimmed: Meta = { ...meta, title: meta.title.trim(), summary: meta.summary.trim() };
    setMeta(trimmed);
    setSnapshot(trimmed);
    setBodyMissing(false);
    setBodyReadFailed('');
    setActionIssue('');
  };

  const saveDraft = async () => {
    if (!id || busy) return false;
    setBusy('save');
    try {
      await persistDraft();
      message.success('草稿已保存');
      onSaved(id);
      return true;
    } catch (error) {
      const issue = libraryErrorText(error, '保存没有成功，请稍后重试。');
      setActionIssue(issue);
      message.error(issue);
      return false;
    } finally {
      setBusy(null);
    }
  };

  const submitBlockers = () => {
    if (!meta.title.trim()) return '请填写标题：卡片和搜索结果都会显示标题。';
    if (!meta.summary.trim()) return '请填写摘要，写清「这篇能解决什么问题」。';
    if (body.blocks.length > 2000) return '正文段落过多，请合并后再提交。';
    if (body.blocks.some(block => block.type === 'update' && !block.text.trim())) return '请填写追加进展的内容，或移除空进展。';
    if (body.blocks.some(block => block.type === 'image' && !detail?.media.some(item => item.index === block.mediaIndex && !videoMedia(item)))) return '正文图片不存在，请重新选择。';
    if (!bodyText.trim()) return '正文不能为空：请填写正文后保存。';
    if (bodyText.length > limits.maxTextChars) return `正文超过 ${limits.maxTextChars} 字上限，请精简后再提交。`;
    if (category === 'DAILY_LEAD_TOP' && !meta.statisticDate) return '「每日客资 TOP 分享」必须填写统计日期。';
    if (form === 'TEXT' && (imageCount > 0 || videoCount > 0)) return '纯文字稿件不能带图片或视频。';
    if (form === 'IMAGE_TEXT' && imageCount === 0) return '图文稿件至少需要 1 张图片。';
    if (form === 'VIDEO' && videoCount === 0) return '视频稿件必须上传 1 个视频。';
    if (uploads.length > 0) return '还有文件正在上传或上传失败：请等上传完成，或重试后再提交。';
    return null;
  };

  /** 抽屉打开时，全局 toast 容易被遮罩覆盖；关键原因必须同时留在操作栏内。 */
  const showActionIssue = (issue: string) => {
    setActionIssue(issue);
    message.warning(issue);
  };

  const focusFirstBlockingField = (issue: string) => {
    setPreview(false);
    const targetId = issue.includes('标题') ? 'library-editor-title'
      : issue.includes('摘要') ? 'library-editor-summary'
        : issue.includes('正文') ? 'library-editor-body'
          : issue.includes('统计日期') ? 'library-editor-date' : 'library-editor-media';
    window.requestAnimationFrame(() => {
      const target = document.getElementById(targetId);
      target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      if (target instanceof HTMLElement) target.focus?.();
    });
  };

  const currentSubmitBlocker = submitBlockers();

  const submit = async () => {
    if (!id || busy) return;
    if (currentSubmitBlocker) {
      showActionIssue(currentSubmitBlocker);
      focusFirstBlockingField(currentSubmitBlocker);
      return;
    }
    setActionIssue('');
    await runSubmit();
  };

  const runSubmit = async () => {
    if (!id || busy) return false;
    setBusy('submit');
    try {
      // “提交并直接发布”本身就是明确动作，不再额外打开可能被编辑抽屉遮住的二次确认层。
      // 保存阶段也保持提交按钮加载，用户始终知道当前点击正在处理。
      await persistDraft();
      const updated = await api<LibraryResource>(`/learning-library/resources/${id}/submit`, { method: 'POST' });
      setSubmittedStatus(updated.status);
      setActionIssue('');
      message.success(options.publishesDirectly ? '已直接发布：同事现在就能看到这篇资料' : '已提交审核：通过后才会对同事可见');
      onSaved(id);
      return true;
    } catch (error) {
      const issue = libraryErrorText(error, options.publishesDirectly ? '发布没有成功，请稍后重试。' : '提交审核没有成功，请稍后重试。');
      setActionIssue(issue);
      message.error(issue);
      return false;
    } finally {
      setBusy(null);
    }
  };

  const runUpload = async (task: UploadTask) => {
    if (!id) return;
    setUploads((list) => list.map((item) => (item.key === task.key ? { ...item, status: 'UPLOADING', error: undefined } : item)));
    try {
      // 每次都重新申请授权：签名短期有效，过期不能让用户重选文件。
      const ticket = await api<LibraryUploadTicket>(`/learning-library/resources/${id}/uploads`, {
        method: 'POST',
        body: JSON.stringify({ kind: task.kind, mimeType: task.file.type, sizeBytes: task.file.size, durationMs: task.durationMs ?? undefined }),
      });
      setUploads((list) => list.map((item) => (item.key === task.key ? { ...item, status: 'VERIFYING' } : item)));
      await uploadToTicket(ticket, task.file);
      const result = await api<{ success: boolean }>(`/learning-library/resources/${id}/uploads/complete`, {
        method: 'POST',
        body: JSON.stringify({ objectKey: ticket.objectKey, kind: task.kind }),
      });
      if (!result.success) throw new Error('OBJECT_NOT_FOUND');
      await loadDetail(id, false);
      setUploads((list) => list.filter((item) => item.key !== task.key));
      setActionIssue('');
      message.success(`${uploadKindLabels[task.kind]}上传完成`);
      onSaved(id);
    } catch (error) {
      const issue = libraryErrorText(error, '上传没有成功，请重试。');
      setUploads((list) => list.map((item) => (item.key === task.key ? { ...item, status: 'FAILED', error: issue } : item)));
      setActionIssue(issue);
    }
  };

  const pickFile = async (kind: 'COVER' | 'IMAGE' | 'VIDEO', file: File) => {
    if (!id) return;
    if (kind !== 'VIDEO') {
      if (form === 'TEXT') { showActionIssue('纯文字稿件不能上传图片：请改为图文形式（需新建投稿）或删掉图片。'); return; }
      if (kind === 'IMAGE' && imageCount + uploads.filter((task) => task.kind === 'IMAGE').length >= limits.maxImages) { showActionIssue(`单篇最多 ${limits.maxImages} 张图片，请删减后再上传。`); return; }
      if (!imageMimeTypes.includes(file.type)) { showActionIssue('图片仅支持 JPG / PNG / WebP，请转换格式后重传。'); return; }
      if (file.size > limits.maxImageBytes) { showActionIssue(`单张图片不能超过 ${formatBytes(limits.maxImageBytes)}，请压缩后重传。`); return; }
    } else {
      if (form !== 'VIDEO') { showActionIssue('只有「视频」形式的稿件才能上传视频，请新建一个视频投稿。'); return; }
      if (videoCount >= limits.maxVideos || pendingVideo) { showActionIssue('单篇最多 1 个视频。'); return; }
      if (!videoMimeTypes.includes(file.type)) { showActionIssue('视频仅支持 MP4（H.264）；若无法在线预览，请转码后重传。'); return; }
      if (file.size > limits.maxVideoBytes) { showActionIssue(`视频不能超过 ${formatBytes(limits.maxVideoBytes)}，请压缩或剪短后重传。`); return; }
    }
    // 时长只用于展示，不再拦截：培训视频经常超过 1 小时。
    const durationMs = kind === 'VIDEO' ? await probeVideoDurationMs(file) : null;
    setActionIssue('');
    const task: UploadTask = { key: `${kind}-${Date.now()}-${file.name}`, name: file.name, kind, file, durationMs, status: 'UPLOADING' };
    setUploads((list) => [...list, task]);
    void runUpload(task);
  };

  const chooseVideoFile = () => {
    if (!id || submittedStatus || form !== 'VIDEO') return;
    if (videoCount >= limits.maxVideos || pendingVideo) {
      showActionIssue('单篇最多 1 个视频；请等待当前视频上传完成。');
      return;
    }
    setActionIssue('已打开本机文件选择：请选择 1 个 MP4（H.264）视频。');
    videoFileInputRef.current?.click();
  };

  const onVideoFileSelected = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    // 清空后同一个文件也能重新选择，用于上传失败后的重试。
    event.currentTarget.value = '';
    if (file) void pickFile('VIDEO', file);
  };

  const hints = useMemo(() => {
    const server = detail?.sensitiveHints ?? [];
    const local = localBodyHints(bodyText).filter((hint) => !server.includes(hint));
    return { server, local };
  }, [detail, bodyText]);

  const refreshMedia = () => {
    if (id) void loadDetail(id, false).catch(reason => message.error(libraryErrorText(reason, '媒体读取失败，请重试。')));
  };

  const delegated = !!detail && detail.isAuthor === false && detail.canEdit;
  const authorLabel = detail ? memberNameOrId(data.members, detail.authorId) : '';
  const title = submittedStatus
    ? (submittedStatus === 'PUBLISHED' ? '已直接发布' : '投稿已提交审核')
    : id ? (delegated ? '代管编辑' : '编辑投稿') : '新建投稿';

  return <>
    <Drawer
      rootClassName="library-editor-drawer"
      open={open}
      onClose={close}
      width="min(1260px, 100vw)"
      // 编辑器从“资料详情”抽屉中打开时，必须高于详情抽屉及其遮罩。
      // 否则视觉上在最前面，实际点击却会被下层遮罩截走。
      zIndex={1200}
      maskClosable={false}
      title={<Space><span>{title}</span>{dirty && <Tag color="gold">有未保存的修改</Tag>}</Space>}
      footer={id && !submittedStatus && !loadError ? <div className="library-editor-footer-shell">
        {(currentSubmitBlocker || actionIssue) && <Alert
          className="library-editor-submit-check"
          type="warning"
          showIcon
          closable={!currentSubmitBlocker}
          onClose={() => setActionIssue('')}
          message={currentSubmitBlocker ? `发布前还需完成：${currentSubmitBlocker}` : actionIssue}
        />}
        <div className="library-editor-footer">
          <Space>
            <Button icon={<SaveOutlined />} loading={busy === 'save'} onClick={() => void saveDraft()}>保存草稿</Button>
            <Button type="primary" icon={<SendOutlined />} loading={busy === 'submit'} onClick={() => void submit()}>
              {options.publishesDirectly ? '提交并直接发布' : '提交审核'}
            </Button>
          </Space>
          <Space>
            <Button className="library-mobile-preview" icon={<EyeOutlined />} onClick={() => setPreview((value) => !value)}>{preview ? '继续编辑' : '预览'}</Button>
            <Button className="library-studio-close" onClick={close}>关闭</Button>
          </Space>
        </div>
      </div> : undefined}
    >
      {!id && <Card className="panel library-editor-create">
        <h2>选择投稿形式</h2>
        <div className="library-form-options">
          {options.forms.map(({ code, label }) => <button type="button" key={code}
            aria-pressed={form === code} onClick={() => setForm(code)}>
            {code === 'TEXT' ? <FileTextOutlined /> : code === 'VIDEO' ? <VideoCameraOutlined /> : <PictureOutlined />}
            <strong>{label}</strong>
            <small>{code === 'TEXT' ? '纯文字笔记' : code === 'VIDEO' ? '1 个 MP4 视频' : '至少 1 张图片'}</small>
          </button>)}
        </div>
        {options.writableScopes.length === 0
          ? <Alert className="library-editor-blocked" type="warning" showIcon message="当前账号没有可投稿的品牌范围" description="投稿只能写到你自己所属的品牌，由服务端根据团队归属判定。如果这是误判（例如你的团队归属没有配置），请联系管理员核对后再投稿。" />
          : <>
            <div className="library-editor-create-row">
              <Typography.Text>业务分类</Typography.Text>
              <Select
                placeholder="按业务模块选择分类"
                style={{ width: '100%' }}
                value={category}
                onChange={setCategory}
                options={libraryModules.map(module=>({
                  label:module.label,
                  options:options.categories
                    .filter(item=>(module.categories as readonly LibraryCategory[]).includes(item.code))
                    .map(item=>({ value:item.code,label:item.label })),
                }))}
              />
            </div>
            <div className="library-editor-create-row">
              <Typography.Text>发布范围</Typography.Text>
              {options.choosesBrandScope
                ? <>
                  <Select
                    style={{ width: '100%' }}
                    value={brandScope}
                    onChange={setBrandScope}
                    options={options.writableScopes.map((item) => ({
                      value: item.code,
                      label: item.code === 'SHARED' ? '共享资料' : item.label,
                    }))}
                  />
                  <Typography.Text type="secondary">请确认同事可见的范围。</Typography.Text>
                </>
                : <Typography.Text><Tag color="purple">{options.writableScopes[0] ? scopeLabelForViewer(options.writableScopes[0].code, data.user) : '未确定'}</Tag>按所属团队确定。</Typography.Text>}
            </div>
            <p>草稿建立后，投稿形式、业务分类和发布范围将固定。{options.publishesDirectly ? '提交后直接发布。' : '审核通过后发布。'}</p>
            <Button type="primary" shape="round" size="large" loading={creating} onClick={() => void createDraft()}>建立草稿并继续</Button>
          </>}
      </Card>}

      {id && loadError && <Alert
        type="error"
        showIcon
        message="稿件无法打开"
        description={<Space direction="vertical" size={8}>
          <span>{loadError}</span>
          <span>已发布稿件需要先开启待审新版本才能编辑；如果这一步失败，请不要直接填写，先重试或联系超管核对稿件状态。</span>
          <Button size="small" icon={<ReloadOutlined />} onClick={() => setLoadToken((value) => value + 1)}>重试</Button>
        </Space>}
      />}

      {id && !loadError && <Spin spinning={loading}>
        <div className={`library-studio${preview ? ' is-previewing' : ''}`}>
        <div className="library-studio-main">
        {delegated && !submittedStatus && <Alert
          className="library-editor-submitted"
          type="warning"
          showIcon
          message={`你正在修改 ${authorLabel} 发布的稿件（总超管代管）`}
          description={<Space direction="vertical" size={6}>
            <span>这篇稿件的原作者是 {authorLabel}。作为总超管，你可以修改任何品牌的他人稿件，但这里的改动会直接影响线上内容。</span>
            <span>{options.publishesDirectly ? '提交后会立即替换线上版本，同事马上看到你改过的内容，请确认无误再提交。' : '提交后会进入审核队列，通过后才替换线上版本。'}</span>
          </Space>}
        />}
        {detail?.status === 'PUBLISHED' && !submittedStatus && <Alert
          className="library-editor-submitted"
          type="info"
          showIcon
          message={delegated ? '已为这篇已发布稿件开启新版本' : '这是对已发布稿件的改版'}
          description={options.publishesDirectly
            ? '已开启一个新版本，内容以当前已发布版本为底稿复制。提交后立即发布，线上内容会变成你修改后的版本。'
            : '已开启一个待审新版本，内容以当前已发布版本为底稿复制。提交审核并通过之前，同事看到的仍然是当前已发布版本。'}
        />}
        {bodyReadFailed && <Alert className="library-editor-body-warning" type="warning" showIcon message="正文没有读取出来" description={<Space direction="vertical" size={6}><span>{bodyReadFailed}</span><span>点「重新读取正文」会重新申请读取授权，并覆盖下面尚未保存的正文；如果仍然读不到，可以直接重填后保存。</span><Button size="small" icon={<ReloadOutlined />} loading={busy === 'save'} onClick={() => void reloadBody()}>重新读取正文</Button></Space>} />}

        {submittedStatus && <Alert
          className="library-editor-submitted"
          type={submittedStatus === 'PUBLISHED' ? 'success' : 'info'}
          showIcon
          message={`当前状态：${statusLabel(submittedStatus)}`}
          description={<Space direction="vertical" size={6}>
            {submittedStatus === 'PUBLISHED'
              ? <span>{options.publishesDirectly ? '你的投稿不经过审核：提交即发布，同事现在就能看到这篇资料。' : '稿件已发布。'}{delegated ? '（本次为代管修改，线上内容已是修改后的版本。）' : ''}</span>
              : <span>稿件已进入审核队列，审核通过后其他同事才能看到。审核期间如需修改，需要先由审核人退回。</span>}
            <Space><Tag color={statusColor(submittedStatus)}>{statusLabel(submittedStatus)}</Tag><Button size="small" onClick={() => { onOpenDetail(id); }}>查看详情与审核记录</Button></Space>
          </Space>}
        />}

        {form && form !== 'TEXT' && <section id="library-editor-media" className="library-studio-panel">
          <div className="library-media-heading">
            <h3>{form === 'VIDEO' ? '视频与配图' : '图片编辑'} <small>{imageCount} / {limits.maxImages} 张</small></h3>
            <Button type="text" size="small" onClick={refreshMedia} icon={<ReloadOutlined />}>刷新媒体</Button>
          </div>
          <div className="library-editor-upload-row">
            {form === 'VIDEO' && <>
              <input ref={videoFileInputRef} className="library-video-file-input" type="file"
                accept="video/mp4" tabIndex={-1} aria-hidden="true" onChange={onVideoFileSelected} />
              <Button className="library-media-tile" disabled={!!submittedStatus || videoCount >= limits.maxVideos || pendingVideo}
                onClick={chooseVideoFile}><VideoCameraOutlined />{videoCount ? '已上传视频' : '上传视频'}</Button>
            </>}
            <Upload accept="image/jpeg,image/png,image/webp" multiple showUploadList={false}
              disabled={!!submittedStatus || imageCount >= limits.maxImages}
              beforeUpload={file => { void pickFile('IMAGE', file); return false; }}>
              <Button className="library-media-tile" disabled={!!submittedStatus || imageCount >= limits.maxImages}>
                <PlusOutlined />添加图片</Button>
            </Upload>
            {detail?.media.filter(entry => !videoMedia(entry)).map((entry, index) =>
              <span key={entry.index} className="library-media-tile">
                {entry.url ? <img alt={`图片 ${index + 1}`} src={signedUrl(entry.url)} /> : '待刷新'}
                <b>{index + 1}</b>
              </span>)}
            <Upload accept="image/jpeg,image/png,image/webp" showUploadList={false} disabled={!!submittedStatus}
              beforeUpload={file => { void pickFile('COVER', file); return false; }}>
              <Button className="library-media-tile" disabled={!!submittedStatus}>
                {detail?.coverUrl ? <><img alt="封面" src={signedUrl(detail.coverUrl)} /><b>替换封面</b></> : <><PictureOutlined />上传封面</>}
              </Button>
            </Upload>
          </div>
          <small>图片支持 JPG、PNG、WebP，每张不超过 {formatBytes(limits.maxImageBytes)}。
            {form === 'VIDEO' && `视频支持 MP4（H.264），不超过 ${formatBytes(limits.maxVideoBytes)}。`}
            已上传的正文媒体无法删除，请先确认文件。{form === 'IMAGE_TEXT' && '未指定封面时使用首图。'}</small>
          {actionIssue && <Alert className="library-editor-media-issue" type="warning" showIcon message={actionIssue} />}
          {uploads.length > 0 && <div className="library-upload-list">
            {uploads.map((task) => <div className={`library-upload-item is-${task.status.toLowerCase()}`} key={task.key}>
              <div className="library-upload-info">
                <b>{uploadKindLabels[task.kind]} · {task.name}</b>
                <small>{formatBytes(task.file.size)}{task.durationMs ? ` · ${formatDuration(task.durationMs)}` : ''}</small>
              </div>
              <div className="library-upload-state">
                {task.status === 'FAILED'
                  ? <Typography.Text type="danger">{task.error}</Typography.Text>
                  : <Space size={8}><Progress type="circle" size={22} percent={task.status === 'UPLOADING' ? 60 : 90} status="active" showInfo={false} /><Typography.Text type="secondary">{task.status === 'UPLOADING' ? '正在直传对象存储' : '服务端正在核验对象大小与类型'}</Typography.Text></Space>}
              </div>
              <Space>
                {task.status === 'FAILED' && <Button size="small" icon={<ReloadOutlined />} onClick={() => void runUpload(task)}>重试</Button>}
                {task.status === 'FAILED' && <Button size="small" type="text" icon={<DeleteOutlined />} onClick={() => setUploads((list) => list.filter((item) => item.key !== task.key))}>移除</Button>}
              </Space>
            </div>)}
          </div>}

        </section>}

        <section className="library-studio-panel library-writing">
          <Input id="library-editor-title" variant="borderless" aria-label="标题" maxLength={200} showCount
            placeholder="填写标题，让同事一眼看懂主题" value={meta.title}
            onChange={event => setMeta({ ...meta, title: event.target.value })} disabled={!!submittedStatus} />
          <Input.TextArea id="library-editor-summary" variant="borderless" aria-label="摘要" autoSize={{ minRows: 2, maxRows: 5 }}
            maxLength={500} showCount placeholder="摘要（必填） · 这篇笔记能解决什么问题？" value={meta.summary}
            onChange={event => setMeta({ ...meta, summary: event.target.value })} disabled={!!submittedStatus} />
          <LibraryBodyEditor value={body} onChange={setBody} media={detail?.media ?? []} disabled={!!submittedStatus} />
          <div className="library-editor-hint">
            <Typography.Text type={bodyText.length > limits.maxTextChars ? 'danger' : 'secondary'}>
              {bodyText.length} / {limits.maxTextChars} 字（约 {formatBytes(bodyObjectSize(body))}）
            </Typography.Text>
          </div>
          <Select mode="tags" aria-label="标签" style={{ width: '100%' }} placeholder="# 添加标签，回车确认，最多 20 个"
            value={meta.tags} onChange={(tags: string[]) => setMeta({ ...meta, tags: tags.slice(0, 20) })} disabled={!!submittedStatus} />
        </section>

        <section className="library-studio-panel">
          <h3>内容设置</h3>
          <div className="library-editor-facts">
            <span>业务分类<Tag color="purple">{category ? categoryLabels[category] : '—'}</Tag></span>
            <span>内容形式<Tag>{form ? formLabels[form] : '—'}</Tag></span>
            <span>发布范围<Tag color="purple">{brandScope ? scopeLabelForViewer(brandScope, data.user) : '未确定'}</Tag></span>
          </div>
          {category === 'DAILY_LEAD_TOP' && <div className="library-editor-field">
            <Typography.Text>统计日期（「每日客资 TOP 分享」必填）</Typography.Text>
            <DatePicker id="library-editor-date"
              style={{ width: 220 }}
              value={meta.statisticDate ? dayjs(meta.statisticDate) : undefined}
              onChange={(value) => setMeta((current) => ({ ...current, statisticDate: value ? value.format('YYYY-MM-DD') : undefined }))}
              disabled={!!submittedStatus}
            />
            <Typography.Text type="secondary">审核人会核对数字来源；请勿把不确定的 CRM 数字写成实时排名。</Typography.Text>
          </div>}
        </section>
        <SensitiveNotice hints={hints.server} />
        {hints.local.length > 0 && <Alert
          className="library-sensitive"
          type="warning"
          showIcon
          message="正文里可能有敏感信息（本地预检）"
          description={<Space direction="vertical" size={6}>
            <span>检测到：{hints.local.join('、')}。请在提交前完成脱敏；审核人看到敏感信息会退回。</span>
            <span>这条提示只在本地检查，不拦截提交，最终以审核为准。</span>
          </Space>}
        />}


        {!submittedStatus && !bodyMissing && detail?.bodyUrl && <details className="library-studio-panel"
          onToggle={event => setShowSaved(event.currentTarget.open)}>
          <summary>查看上次保存的正文</summary>
          {showSaved && <LibraryBodyView bodyUrl={detail.bodyUrl} onReauthorize={() => void reloadBody()} />}
        </details>}
        </div>
        {category && form && <LibraryNotePreview author={detail ? memberName(data.members, detail.authorId) : data.user?.name ?? '我'}
          detail={detail} category={category} form={form} title={meta.title} summary={meta.summary}
          tags={meta.tags} body={body} onRefresh={refreshMedia} />}
        </div>
      </Spin>}
    </Drawer>

    <Modal
      open={confirmClose}
      title="还有未保存的修改"
      onCancel={() => setConfirmClose(false)}
      footer={[
        <Button key="stay" onClick={() => setConfirmClose(false)}>继续编辑</Button>,
        <Button key="drop" danger onClick={() => { setConfirmClose(false); onClose(); }}>放弃修改并离开</Button>,
        <Button key="save" type="primary" loading={busy === 'save'} onClick={() => { void saveDraft().then((ok) => { if (ok) { setConfirmClose(false); onClose(); } }); }}>保存草稿后离开</Button>,
      ]}
    >
      <Space direction="vertical" size={6}>
        <span>标题、摘要、标签和正文的修改还没有保存；已经上传成功的媒体仍保留在稿件上。</span>
        <span>草稿只有你本人可见，保存后可以随时回来继续写。</span>
      </Space>
    </Modal>
  </>;
}
