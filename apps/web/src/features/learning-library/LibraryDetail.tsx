import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Descriptions, Image, Input, Modal, Skeleton, Space, Tag, Timeline, Tooltip, Typography, message } from 'antd';
import { DeleteOutlined, EditOutlined, InboxOutlined, ReloadOutlined, ShareAltOutlined, StarFilled, StarOutlined, WarningOutlined } from '@ant-design/icons';
import { api } from '../../api';
import type { LibraryAuditEntry, LibraryMediaItem, LibraryOptions, LibraryResource } from '../../types';
import { FeedbackState } from '../../shared/components/FeedbackState';
import { auditActionLabels, categoryLabels, formLabels, formatDateLabel, formatDateTime, libraryDetailErrorText, libraryErrorText, memberName, memberNameOrId, readBodyObject, scopeColors, scopeLabels, sensitiveHintLabels, sensitiveHintText, signedUrl, statusColor, statusLabel, teamLabel, type LibraryResourceDetail, type LibraryWorkspaceData } from './library-shared';
import './learning-library.css';

/** 敏感信息提示：发布者与审核者都要在发布前核对脱敏。 */
export function SensitiveNotice({ hints }: { hints: string[] }) {
  if (hints.length === 0) return null;
  return <Alert
    className="library-sensitive"
    type="warning"
    showIcon
    icon={<WarningOutlined />}
    message={`检测到可能的敏感信息：${hints.map((hint) => sensitiveHintLabels[hint] ?? hint).join('、')}`}
    description={<ul>{sensitiveHintText(hints).map((text) => <li key={text}>{text}</li>)}</ul>}
  />;
}

/**
 * 正文阅读区。正文对象存在私有 OSS，这里按短期签名地址读取；
 * 先出文字骨架，读取失败或签名过期给出明确原因与重新获取授权的动作。
 */
export function LibraryBodyView({ bodyUrl, onReauthorize }: { bodyUrl: string | null; onReauthorize: () => void }) {
  const [text, setText] = useState('');
  const [state, setState] = useState<'loading' | 'ready' | 'empty' | 'error'>('loading');
  const [reason, setReason] = useState('');

  useEffect(() => {
    let cancelled = false;
    if (!bodyUrl) {
      setState('empty');
      setReason('这篇资料没有可读取的正文对象：可能正文未上传成功，或当前账号无权读取正文。');
      return;
    }
    setState('loading');
    readBodyObject(bodyUrl)
      .then((value) => {
        if (cancelled) return;
        setText(value);
        setState(value.trim() ? 'ready' : 'empty');
        if (!value.trim()) setReason('正文对象是空的，请联系投稿人重新保存正文。');
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setReason(libraryErrorText(error, '正文暂时无法读取，请稍后重试。'));
        setState('error');
      });
    return () => { cancelled = true; };
  }, [bodyUrl]);

  if (state === 'loading') return <div className="library-body-skeleton"><Skeleton active paragraph={{ rows: 6 }} title={false} /></div>;
  if (state === 'error') return <Alert type="warning" showIcon message="正文没能读出来" description={<Space direction="vertical" size={8}><span>{reason}</span><Button size="small" icon={<ReloadOutlined />} onClick={onReauthorize}>重新获取授权</Button></Space>} />;
  if (state === 'empty') return <Alert type="info" showIcon message="正文为空" description={reason} />;
  return <div className="library-body-text">{text}</div>;
}

/** 媒体区：封面、图片、视频。视频不自动播放，图片可放大；读不到地址时说明原因而不是留空白。 */
export function LibraryMediaGallery({ coverUrl, media, form, onReauthorize }: { coverUrl: string | null; media: LibraryMediaItem[]; form: LibraryResource['form']; onReauthorize: () => void }) {
  // 无权读取时服务端会把 url 置空，所以「可读」是分类的前提；读不到的条目不猜测类型，统一按序号提示。
  const images = media.filter((item) => item.url && (item.mimeType?.startsWith('image/') || (!item.mimeType && !item.url.includes('.mp4'))));
  const videos = media.filter((item) => item.url && (item.mimeType?.startsWith('video/') || item.url.includes('.mp4')));
  const unavailable = media.filter((item) => !item.url);
  const cover = signedUrl(coverUrl);
  const missingExpected = media.length === 0 && !coverUrl && form !== 'TEXT';

  return <div className="library-media">
    {missingExpected && <Alert
      type="warning"
      showIcon
      message="没有读取到媒体内容"
      description={<Space direction="vertical" size={8}><span>这篇稿件的形式是「{formLabels[form]}」，但当前没有可用的图片或视频地址：可能媒体的上传授权已过期，或你对该稿件没有读取权限。</span><Button size="small" icon={<ReloadOutlined />} onClick={onReauthorize}>重新获取授权</Button></Space>}
    />}

    {cover && <div className="library-media-cover">
      <Typography.Text type="secondary">封面</Typography.Text>
      <Image src={cover} alt="稿件封面" className="library-cover-preview" preview={{ mask: '点击放大' }} />
    </div>}

    {images.length > 0 && <div className="library-media-block">
      <Typography.Text type="secondary">图片 {images.length} 张（点击放大，可左右切换）</Typography.Text>
      <Image.PreviewGroup>
        <div className="library-media-grid">
          {images.map((item) => <Image key={item.index} src={signedUrl(item.url)} alt={`正文图片 ${item.index + 1}`} className="library-media-image" />)}
        </div>
      </Image.PreviewGroup>
    </div>}

    {videos.map((item) => <div className="library-media-block" key={`video-${item.index}`}>
      <Typography.Text type="secondary">视频（不自动播放，可拖动进度条）</Typography.Text>
      {item.url
        ? <video className="library-video" src={signedUrl(item.url)} controls preload="metadata" controlsList="nodownload" poster={cover}>您的浏览器不支持视频播放，请更换浏览器后重试。</video>
        : <Alert type="warning" showIcon message="视频链接已失效" description="签名地址过期后需要重新获取授权，不需要重新上传文件。" action={<Button size="small" onClick={onReauthorize}>重新获取授权</Button>} />}
      <Typography.Text type="secondary" className="library-video-note">如无法在线预览，说明该视频可能不是 MP4 / H.264；第一版不支持转码，请转码后重传。</Typography.Text>
    </div>)}

    {unavailable.length > 0 && <div className="library-media-block">
      <div className="library-media-grid">
        {unavailable.map((item) => <div className="library-media-missing" key={`missing-${item.index}`}><InboxOutlined /><span>第 {item.index + 1} 个媒体当前不可读</span></div>)}
      </div>
      <Alert
        type="warning"
        showIcon
        message={`有 ${unavailable.length} 个媒体文件当前读不到`}
        description="可能是短期读取地址已过期，或该稿件已被归档。重新获取授权即可，不需要重新上传文件。"
        action={<Button size="small" icon={<ReloadOutlined />} onClick={onReauthorize}>重新获取授权</Button>}
      />
    </div>}
  </div>;
}

export function LibraryAuditTrail({ entries }: { entries: LibraryAuditEntry[] }) {
  // 服务端在无权时返回空数组；这里再挡一次异常结构，避免审计记录读取异常拖垮整个详情页。
  if (!Array.isArray(entries) || entries.length === 0) return null;
  return <Card className="panel library-audit" title="审核与操作记录">
    <Timeline items={entries.map((entry) => ({
      color: entry.toStatus === 'PUBLISHED' ? 'green' : entry.toStatus === 'CHANGES_REQUESTED' ? 'red' : entry.toStatus === 'ARCHIVED' ? 'gray' : 'blue',
      children: <div className="library-audit-item">
        <div><b>{auditActionLabels[entry.action] ?? entry.action}</b>{entry.toStatus && <Tag color={statusColor(entry.toStatus)}>{entry.fromStatus ? `${statusLabel(entry.fromStatus)} → ` : ''}{statusLabel(entry.toStatus)}</Tag>}</div>
        <span>{entry.actorName} · {formatDateTime(entry.createdAt)}</span>
        {entry.note && <p>{entry.note}</p>}
      </div>,
    }))} />
  </Card>;
}

export function LibraryDetail({ resourceId, data, options, variant = 'reader', onEdit, onChanged, onLoaded, onDeleted }: {
  resourceId: string;
  data: LibraryWorkspaceData;
  options: LibraryOptions;
  variant?: 'reader' | 'review';
  onEdit?: (id: string) => void;
  onChanged?: () => void;
  onLoaded?: (detail: LibraryResourceDetail) => void;
  /** 彻底删除成功后回调：容器据此关闭详情并刷新列表。 */
  onDeleted?: (id: string) => void;
}) {
  const [detail, setDetail] = useState<LibraryResourceDetail>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [audit, setAudit] = useState<LibraryAuditEntry[]>([]);
  const [reloadToken, setReloadToken] = useState(0);
  const [favoritePending, setFavoritePending] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [archiveReason, setArchiveReason] = useState('');
  const [sharedOpen, setSharedOpen] = useState(false);
  const [sharedReason, setSharedReason] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    api<LibraryResourceDetail>(`/learning-library/resources/${resourceId}`)
      .then((result) => {
        if (cancelled) return;
        setDetail(result);
        onLoaded?.(result);
      })
      .catch((reason: unknown) => { if (!cancelled) { setDetail(undefined); setError(libraryDetailErrorText(reason)); } })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
    // onLoaded 常以行内函数传入，刻意不放进依赖，避免每次父组件渲染都重新拉取详情。
  }, [resourceId, reloadToken]);

  useEffect(() => {
    if (!detail) return;
    if (variant !== 'review' && !detail.canEdit && !options.canReview) return;
    let cancelled = false;
    api<LibraryAuditEntry[]>(`/learning-library/resources/${resourceId}/audit`)
      .then((entries) => { if (!cancelled) setAudit(entries); })
      .catch(() => { if (!cancelled) setAudit([]); });
    return () => { cancelled = true; };
  }, [detail, resourceId, variant, options.canReview]);

  const reauthorize = useCallback(() => setReloadToken((value) => value + 1), []);

  // 删除前能说清楚的只有「当前版本引用到的对象」；历史版本引用的对象会一并清除，删除后由接口回报实际数量。
  const mediaObjectCount = detail ? (detail.bodyUrl ? 1 : 0) + (detail.coverUrl ? 1 : 0) + detail.media.length : 0;

  const toggleFavorite = async () => {
    if (!detail) return;
    const next = !detail.favorited;
    setFavoritePending(true);
    try {
      await api(`/learning-library/resources/${resourceId}/favorite`, { method: next ? 'POST' : 'DELETE' });
      setDetail({ ...detail, favorited: next });
      message.success(next ? '已加入我的收藏（只是个人书签，不影响课程进度）' : '已取消收藏');
      onChanged?.();
    } catch (reason) {
      message.error(libraryErrorText(reason, '收藏操作没有成功，请稍后重试。'));
    } finally {
      setFavoritePending(false);
    }
  };

  const archive = async () => {
    setSubmitting(true);
    try {
      await api(`/learning-library/resources/${resourceId}/archive`, { method: 'POST', body: JSON.stringify({ reason: archiveReason.trim() || undefined }) });
      message.success('已归档：列表中不再出现，也不会再签发普通用户的媒体链接');
      setArchiveOpen(false);
      setArchiveReason('');
      reauthorize();
      onChanged?.();
    } catch (reason) {
      message.error(libraryErrorText(reason));
    } finally {
      setSubmitting(false);
    }
  };

  /** 彻底删除：只对总超管开放，不可恢复，因此要求输入完整标题二次确认。 */
  const hardDelete = async () => {
    if (!detail) return;
    if (deleteConfirmText.trim() !== detail.title.trim()) {
      message.warning('请输入完整的稿件标题以确认删除。');
      return;
    }
    setSubmitting(true);
    try {
      const result = await api<{ success: boolean; deletedRevisions: number; deletedObjects: number }>(`/admin/learning-library/resources/${resourceId}`, {
        method: 'DELETE',
        body: JSON.stringify({ confirm: true }),
      });
      message.success(`已彻底删除「${detail.title || '未命名资料'}」：${result.deletedRevisions} 个版本、${result.deletedObjects} 个存储对象，不可恢复`);
      setDeleteOpen(false);
      setDeleteConfirmText('');
      onDeleted?.(resourceId);
      onChanged?.();
    } catch (reason) {
      message.error(libraryErrorText(reason));
    } finally {
      setSubmitting(false);
    }
  };

  const proposeShared = async () => {
    setSubmitting(true);
    try {
      await api(`/admin/learning-library/resources/${resourceId}/propose-shared`, { method: 'POST', body: JSON.stringify({ reason: sharedReason.trim() || undefined }) });
      message.success('已提出转为两品牌通用；需要总超管终审发布才会生效');
      setSharedOpen(false);
      setSharedReason('');
      reauthorize();
    } catch (reason) {
      message.error(libraryErrorText(reason));
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) return <div className="library-detail"><FeedbackState kind="loading" title="正在读取资料" detail="正文与图片会在授权校验通过后按需加载" /></div>;
  if (error || !detail) return <div className="library-detail">
    <Alert type="warning" showIcon message="资料无法打开" description={<Space direction="vertical" size={10}><span>{error || '资料暂时无法读取。'}</span><span>如果这是你自己投稿的稿件，可以到「我的投稿」确认状态；如果是品牌隔离，请确认你没有拿另一个品牌的资源 ID 直连。</span><Button size="small" icon={<ReloadOutlined />} onClick={reauthorize}>重新读取</Button></Space>} />
  </div>;

  const showReviewerOnly = variant === 'review';
  return <div className="library-detail">
    <header className="library-detail-head">
      <Space wrap size={6}>
        <Tag color="purple">{categoryLabels[detail.category]}</Tag>
        <Tag>{formLabels[detail.form]}</Tag>
        <Tag color={scopeColors[detail.brandScope]}>{scopeLabels[detail.brandScope]}</Tag>
        <Tag color={statusColor(detail.status)}>{statusLabel(detail.status)}</Tag>
        {detail.revisionVersion && <Tag>第 {detail.revisionVersion} 版</Tag>}
      </Space>
      <Typography.Title level={3}>{detail.title || '未命名资料'}</Typography.Title>
      <Typography.Text type="secondary">
        投稿人：{memberName(data.members, detail.authorId, data.user?.id)} · 团队：{teamLabel(data.teams, data.members.find((member) => member.id === detail.authorId)?.teamId)}
        {detail.publishedAt ? ` · 发布于 ${formatDateLabel(detail.publishedAt)}` : ' · 尚未发布'} · 最后更新 {formatDateTime(detail.updatedAt)}
      </Typography.Text>
    </header>

    {detail.status === 'CHANGES_REQUESTED' && <Alert
      type="error"
      showIcon
      message="这篇稿件被退回修改"
      description={<Space direction="vertical" size={4}><span>{detail.reviewNote || '审核人没有填写退回原因，请联系审核人确认。'}</span><span>修改后重新提交即可；退回原因与审核记录都会保留。</span></Space>}
    />}
    {detail.status === 'PENDING_REVIEW' && <Alert type="info" showIcon message="这篇稿件正在审核中" description="审核通过后才会对其他同事可见；审核期间的修改需要先被退回。" />}
    {detail.status === 'ARCHIVED' && <Alert type="warning" showIcon message="这篇资料已归档" description="归档内容不再出现在列表，也不再向普通用户签发媒体读取地址；审核记录仍然保留。" />}
    {detail.status === 'DRAFT' && <Alert type="info" showIcon message="这是尚未提交的草稿" description="草稿只有你本人可见，提交审核后会进入超管的待审队列。" />}

    <SensitiveNotice hints={detail.sensitiveHints} />

    <Card className="panel library-summary-card">
      <Typography.Text type="secondary">这篇能解决什么问题</Typography.Text>
      <p>{detail.summary || '作者没有填写摘要。'}</p>
      {detail.tags.length > 0 && <div className="library-detail-tags">{detail.tags.map((tag) => <Tag key={tag}>#{tag}</Tag>)}</div>}
      {detail.category === 'DAILY_LEAD_TOP' && <Alert className="library-statistic" type="info" showIcon message={`统计日期：${detail.statisticDate ?? '未填写'}`} description="每日客资 TOP 分享是经核验的经验文章，不是实时 CRM 榜单；请勿把它当作实时排名引用。" />}
    </Card>

    <Card className="panel" title="正文">
      <LibraryBodyView bodyUrl={detail.bodyUrl} onReauthorize={reauthorize} />
    </Card>

    <Card className="panel" title="图片与视频">
      <LibraryMediaGallery coverUrl={detail.coverUrl} media={detail.media} form={detail.form} onReauthorize={reauthorize} />
    </Card>

    {(variant === 'review' || detail.canEdit || options.canReview) && <LibraryAuditTrail entries={audit} />}

    {showReviewerOnly && <Descriptions className="library-detail-facts" size="small" column={2} items={[
      { key: 'author', label: '投稿人', children: memberName(data.members, detail.authorId, data.user?.id) },
      { key: 'scope', label: '发布范围', children: scopeLabels[detail.brandScope] },
      { key: 'updated', label: '最近提交 / 更新', children: formatDateTime(detail.updatedAt) },
      { key: 'submitted', label: '发布时间', children: detail.publishedAt ? formatDateTime(detail.publishedAt) : '尚未发布' },
    ]} />}

    {!showReviewerOnly && <div className="library-detail-actions">
      <Space wrap>
        <Button type={detail.favorited ? 'default' : 'primary'} loading={favoritePending} icon={detail.favorited ? <StarFilled /> : <StarOutlined />} onClick={() => void toggleFavorite()}>
          {detail.favorited ? '已收藏（点击取消）' : '收藏到我的书签'}
        </Button>
        {detail.canEdit && <Button icon={<EditOutlined />} onClick={() => onEdit?.(detail.id)}>
          {detail.isAuthor === false
            ? '代管编辑'
            : detail.status === 'PUBLISHED' ? (options.publishesDirectly ? '编辑（提交后直接发布）' : '编辑（开启待审新版本）') : '编辑这篇稿件'}
        </Button>}
        {detail.canEdit && !detail.isAuthor && <Typography.Text type="warning">这篇稿件由 {memberNameOrId(data.members, detail.authorId)} 发布，你正在以总超管身份代管：改动会直接影响线上内容。</Typography.Text>}
        {detail.canEdit && detail.isAuthor && detail.status === 'PUBLISHED' && <Typography.Text type="secondary">{options.publishesDirectly ? '改动会开启新版本，提交后立即发布，同事马上看到新内容。' : '已发布内容的改动会形成待审新版本：审核通过前，同事看到的仍是当前已发布版本。'}</Typography.Text>}
        {detail.canEdit && detail.isAuthor && detail.status !== 'PUBLISHED' && <Typography.Text type="secondary">{options.publishesDirectly ? '草稿可以继续修改；提交后直接发布，不经过审核。' : '草稿与被退回的稿件可以继续修改；提交后进入待审队列。'}</Typography.Text>}
        {!detail.canEdit && detail.authorId === data.user?.id && detail.status === 'PENDING_REVIEW' && <Typography.Text type="secondary">正在审核中：需要审核人退回后才能继续修改。</Typography.Text>}
        {!detail.canEdit && detail.authorId === data.user?.id && detail.status === 'ARCHIVED' && <Typography.Text type="secondary">已归档内容不能再编辑或改版；如需继续维护，请新建一篇投稿。</Typography.Text>}
      </Space>
      <Space wrap>
        {detail.canProposeShared && detail.brandScope !== 'SHARED' && <Tooltip title="这里只是「提出」：品牌超管可以提出转为通用，但只有总超管终审发布后才会对另一个品牌可见">
          <Button icon={<ShareAltOutlined />} onClick={() => setSharedOpen(true)}>提出转为两品牌通用</Button>
        </Tooltip>}
        {detail.canArchive && <Button danger onClick={() => setArchiveOpen(true)}>归档</Button>}
      </Space>
    </div>}
    {!showReviewerOnly && !detail.canProposeShared && detail.brandScope !== 'SHARED' && <Typography.Text type="secondary" className="library-detail-note">需要两个品牌共同阅读时，可请品牌超管在审核时提出「转为两品牌通用」，由总超管终审发布。</Typography.Text>}

    {detail.canHardDelete && <div className="library-danger-zone">
      <div>
        <b>危险操作（仅总超管）</b>
        <Typography.Text type="secondary">彻底删除会连同所有版本、收藏和 OSS 上的存储对象一起清除，且不可恢复。已发布内容正常情况下应当「归档」而不是删除。</Typography.Text>
      </div>
      <Button danger icon={<DeleteOutlined />} onClick={() => { setDeleteConfirmText(''); setDeleteOpen(true); }}>彻底删除</Button>
    </div>}

    <Modal
      open={archiveOpen}
      title="归档这篇资料"
      okText="确认归档"
      cancelText="取消"
      confirmLoading={submitting}
      onCancel={() => setArchiveOpen(false)}
      onOk={() => void archive()}
    >
      <Space direction="vertical" size={10} style={{ width: '100%' }}>
        <Typography.Text>归档不会删除已发布内容和审核记录；归档后资料不再出现在列表，也不再向普通用户签发媒体链接。</Typography.Text>
        <Input.TextArea rows={3} maxLength={200} showCount placeholder="归档原因（可留空）" value={archiveReason} onChange={(event) => setArchiveReason(event.target.value)} />
      </Space>
    </Modal>

    <Modal
      open={sharedOpen}
      title="提出转为两品牌通用"
      okText="提交给总超管"
      cancelText="取消"
      confirmLoading={submitting}
      onCancel={() => setSharedOpen(false)}
      onOk={() => void proposeShared()}
    >
      <Space direction="vertical" size={10} style={{ width: '100%' }}>
        <Typography.Text>品牌超管与总超管都可以提出，但只有总超管能终审发布。这里只会留下「提出」记录并通知总超管，稿件范围不会立即改变，另一个品牌在终审通过前看不到它。</Typography.Text>
        <Input.TextArea rows={3} maxLength={200} showCount placeholder="说明为什么两个品牌都需要这篇资料（可留空）" value={sharedReason} onChange={(event) => setSharedReason(event.target.value)} />
      </Space>
    </Modal>

    <Modal
      open={deleteOpen}
      title="彻底删除这篇资料"
      okText="确认彻底删除"
      cancelText="取消"
      okButtonProps={{ danger: true, disabled: deleteConfirmText.trim() !== detail.title.trim() || !detail.title.trim() }}
      confirmLoading={submitting}
      onCancel={() => setDeleteOpen(false)}
      onOk={() => void hardDelete()}
    >
      <Space direction="vertical" size={10} style={{ width: '100%' }}>
        <Alert
          type="error"
          showIcon
          message="删除后不可恢复，也没有回收站"
          description="稿件、全部历史版本、所有同事的收藏记录，以及 OSS 上的正文、封面、图片、视频对象都会被清除。如果只是不想让人再看到，请改用「归档」。"
        />
        <ul className="library-danger-facts">
          <li>稿件：{detail.title || '未命名资料'}（当前状态 {statusLabel(detail.status)}）</li>
          <li>版本：当前是第 {detail.revisionVersion ?? 1} 版，包括历史版本与待审版本在内的所有版本都会被删除。</li>
          <li>存储对象：当前版本引用的正文、封面与媒体共 {mediaObjectCount} 个，历史版本引用的对象也会一并清除。</li>
        </ul>
        <Typography.Text>请输入稿件标题「{detail.title || '未命名资料'}」以确认：</Typography.Text>
        <Input value={deleteConfirmText} onChange={(event) => setDeleteConfirmText(event.target.value)} placeholder="输入完整标题后才能删除" />
      </Space>
    </Modal>
  </div>;
}
