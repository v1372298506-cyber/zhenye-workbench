import { useEffect, useState } from 'react';
import { Alert, Button, Card, Checkbox, Drawer, Input, Modal, Segmented, Space, Tag, Typography, message } from 'antd';
import { CheckOutlined, CloseOutlined, EyeOutlined, ReloadOutlined } from '@ant-design/icons';
import { api } from '../../api';
import type { LibraryOptions, LibraryResource, LibraryReviewQueues } from '../../types';
import { FeedbackState } from '../../shared/components/FeedbackState';
import { LibraryCard } from './LibraryBrowse';
import { LibraryDetail } from './LibraryDetail';
import { categoryLabels, formLabels, formatDateTime, libraryErrorText, memberName, reviewBlockers, scopeLabels, statusColor, statusLabel, type LibraryResourceDetail, type LibraryWorkspaceData } from './library-shared';
import './learning-library.css';

const queueOrder: Array<{ key: keyof LibraryReviewQueues; label: string; hint: string }> = [
  { key: 'PENDING_REVIEW', label: '待审', hint: '需要你审核后才能发布' },
  { key: 'CHANGES_REQUESTED', label: '退回修改', hint: '等待投稿人修改后重新提交' },
  { key: 'PUBLISHED', label: '已发布', hint: '已对其他同事可见' },
  { key: 'ARCHIVED', label: '已归档', hint: '不再出现在列表，只保留审计' },
];

type Decision = { mode: 'APPROVE' | 'REJECT'; item: LibraryResource };

export function LibraryReview({ data, options, onChanged }: { data: LibraryWorkspaceData; options: LibraryOptions; onChanged: () => void }) {
  const [queues, setQueues] = useState<LibraryReviewQueues>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadToken, setReloadToken] = useState(0);
  const [active, setActive] = useState<keyof LibraryReviewQueues>('PENDING_REVIEW');
  const [previewId, setPreviewId] = useState<string>();
  const [previewDetail, setPreviewDetail] = useState<LibraryResourceDetail>();
  const [decision, setDecision] = useState<Decision>();
  const [feedback, setFeedback] = useState('');
  const [sharedScope, setSharedScope] = useState(false);
  const [proposeOpen, setProposeOpen] = useState(false);
  const [proposeReason, setProposeReason] = useState('');
  const [archiveTarget, setArchiveTarget] = useState<LibraryResource>();
  const [archiveReason, setArchiveReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    api<LibraryReviewQueues>('/admin/learning-library/review-queue')
      .then((result) => { if (!cancelled) setQueues(result); })
      .catch((reason: unknown) => { if (!cancelled) setError(libraryErrorText(reason, '审核队列暂时无法读取，请稍后重试。')); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [reloadToken]);

  const refresh = () => { setReloadToken((value) => value + 1); onChanged(); };

  const openPreview = (id: string) => { setPreviewDetail(undefined); setPreviewId(id); };

  /** 一键通过前必须先把稿件读出来做必填校验，不能只凭队列摘要就放行。 */
  const quickApprove = async (item: LibraryResource) => {
    try {
      const detail = await api<LibraryResourceDetail>(`/learning-library/resources/${item.id}`);
      const blocker = reviewBlockers(detail);
      if (blocker) {
        setPreviewDetail(detail);
        setPreviewId(item.id);
        message.warning(blocker);
        return;
      }
      setPreviewDetail(detail);
      setFeedback('');
      setSharedScope(false);
      setDecision({ mode: 'APPROVE', item });
    } catch (reason) {
      message.error(libraryErrorText(reason, '稿件读取失败，无法通过审核。'));
    }
  };

  const openDecision = (mode: 'APPROVE' | 'REJECT') => {
    if (!previewDetail) return;
    const blocker = mode === 'APPROVE' ? reviewBlockers(previewDetail) : null;
    if (blocker) { message.warning(blocker); return; }
    setFeedback('');
    setSharedScope(false);
    setDecision({ mode, item: previewDetail });
  };

  const decide = async () => {
    if (!decision) return;
    const reason = feedback.trim();
    if (decision.mode === 'REJECT' && !reason) { message.warning('退回必须写明原因，否则投稿人不知道要改什么。'); return; }
    setSubmitting(true);
    try {
      const requestedShared = decision.mode === 'APPROVE' && sharedScope && decision.item.brandScope !== 'SHARED';
      await api(`/admin/learning-library/resources/${decision.item.id}/review`, {
        method: 'PATCH',
        body: JSON.stringify({ approved: decision.mode === 'APPROVE', feedback: reason, ...(requestedShared ? { brandScope: 'SHARED' } : {}) }),
      });
      message.success(decision.mode === 'APPROVE'
        ? (requestedShared ? '已通过并发布为两品牌通用' : '已通过审核，稿件已发布给对应品牌')
        : '已退回修改，投稿人会看到你写的原因');
      setDecision(undefined);
      setPreviewId(undefined);
      setPreviewDetail(undefined);
      refresh();
    } catch (error) {
      message.error(libraryErrorText(error, '审核操作没有成功，请稍后重试。'));
    } finally {
      setSubmitting(false);
    }
  };

  const proposeShared = async () => {
    if (!previewDetail) return;
    setSubmitting(true);
    try {
      await api(`/admin/learning-library/resources/${previewDetail.id}/propose-shared`, { method: 'POST', body: JSON.stringify({ reason: proposeReason.trim() || undefined }) });
      message.success('已提出转为两品牌通用；需要总超管终审发布才会对另一个品牌可见');
      setProposeOpen(false);
      setProposeReason('');
      refresh();
    } catch (error) {
      message.error(libraryErrorText(error));
    } finally {
      setSubmitting(false);
    }
  };

  const archive = async () => {
    if (!archiveTarget) return;
    setSubmitting(true);
    try {
      await api(`/learning-library/resources/${archiveTarget.id}/archive`, { method: 'POST', body: JSON.stringify({ reason: archiveReason.trim() || undefined }) });
      message.success('已归档：列表不再显示，也不再向普通用户签发媒体链接');
      setArchiveTarget(undefined);
      setArchiveReason('');
      setPreviewId(undefined);
      setPreviewDetail(undefined);
      refresh();
    } catch (error) {
      message.error(libraryErrorText(error));
    } finally {
      setSubmitting(false);
    }
  };

  if (!options.canReview) return <Card className="panel"><Alert type="warning" showIcon message="当前账号不是审核人" description="投稿审核只对品牌超管和总超管开放；组员、组长可以投稿，但不能自审自批。" /></Card>;

  const items = queues?.[active] ?? [];
  const current = queueOrder.find((item) => item.key === active)!;

  return <div className="library-review">
    <Card className="panel library-review-bar">
      <div className="library-review-bar-head">
        <div>
          <Typography.Title level={4}>投稿审核</Typography.Title>
          <Typography.Text type="secondary">审核前请核对：脱敏、数字来源、以及正文和媒体是否齐全。通过后其他同事即可看到。</Typography.Text>
        </div>
        <Button icon={<ReloadOutlined />} onClick={refresh}>刷新队列</Button>
      </div>
      <Segmented
        value={active}
        onChange={(value) => setActive(value as keyof LibraryReviewQueues)}
        options={queueOrder.map((item) => ({ value: item.key, label: `${item.label} ${queues ? queues[item.key].length : '—'}` }))}
      />
      <Typography.Text type="secondary">{current.hint}</Typography.Text>
    </Card>

    {error
      ? <Card className="panel"><FeedbackState kind="error" title="审核队列读取失败" detail={error} onRetry={refresh} /></Card>
      : loading && !queues
        ? <Card className="panel"><FeedbackState kind="loading" title="正在读取审核队列" detail="只显示你有权处理的稿件" /></Card>
        : items.length === 0
          ? <Card className="panel library-empty"><FeedbackState kind="empty" title={`${current.label}队列是空的`} detail={current.hint} /></Card>
          : <div className="library-grid">
            {items.map((item) => <LibraryCard
              key={item.id}
              item={item}
              onOpen={openPreview}
              author={memberName(data.members, item.authorId, data.user?.id)}
              footnote={<div className="library-card-actions" onClick={(event) => event.stopPropagation()} role="presentation">
                <Button size="small" icon={<EyeOutlined />} onClick={() => openPreview(item.id)}>预览</Button>
                {item.status === 'PENDING_REVIEW' && <Button size="small" type="primary" icon={<CheckOutlined />} onClick={() => void quickApprove(item)}>通过</Button>}
                {item.status === 'PENDING_REVIEW' && <Button size="small" danger icon={<CloseOutlined />} onClick={() => { setPreviewDetail(undefined); setPreviewId(item.id); setDecision({ mode: 'REJECT', item }); }}>退回</Button>}
                {item.status !== 'ARCHIVED' && <Button size="small" onClick={() => setArchiveTarget(item)}>归档</Button>}
                <Typography.Text type="secondary">{categoryLabels[item.category]} · {formLabels[item.form]} · {scopeLabels[item.brandScope]}</Typography.Text>
                <Typography.Text type="secondary">最近更新 {formatDateTime(item.updatedAt)}</Typography.Text>
              </div>}
            />)}
          </div>}

    <Drawer
      open={!!previewId}
      onClose={() => { setPreviewId(undefined); setPreviewDetail(undefined); }}
      width={920}
      title={<Space><span>审核预览</span>{previewDetail && <Tag color={statusColor(previewDetail.status)}>{statusLabel(previewDetail.status)}</Tag>}</Space>}
      footer={previewDetail ? <div className="library-review-actions">
        <Space>
          <Button type="primary" icon={<CheckOutlined />} disabled={previewDetail.status !== 'PENDING_REVIEW'} onClick={() => openDecision('APPROVE')}>通过并发布</Button>
          <Button danger icon={<CloseOutlined />} disabled={previewDetail.status !== 'PENDING_REVIEW'} onClick={() => openDecision('REJECT')}>退回修改</Button>
        </Space>
        <Space>
          {previewDetail.canProposeShared && previewDetail.brandScope !== 'SHARED' && <Button onClick={() => setProposeOpen(true)}>提出转为两品牌通用</Button>}
          <Button disabled={previewDetail.status === 'ARCHIVED'} onClick={() => setArchiveTarget(previewDetail)}>归档</Button>
          <Button onClick={() => { setPreviewId(undefined); setPreviewDetail(undefined); }}>关闭</Button>
        </Space>
      </div> : undefined}
    >
      {previewId && <LibraryDetail
        resourceId={previewId}
        data={data}
        options={options}
        variant="review"
        onLoaded={setPreviewDetail}
        onDeleted={() => { setPreviewId(undefined); setPreviewDetail(undefined); refresh(); }}
      />}
    </Drawer>

    <Modal
      open={!!decision}
      title={decision?.mode === 'APPROVE' ? '通过并发布这篇稿件' : '退回修改'}
      okText={decision?.mode === 'APPROVE' ? '确认通过' : '确认退回'}
      okButtonProps={{ danger: decision?.mode === 'REJECT' }}
      cancelText="取消"
      confirmLoading={submitting}
      onCancel={() => setDecision(undefined)}
      onOk={() => void decide()}
    >
      {decision && <Space direction="vertical" size={10} style={{ width: '100%' }}>
        <Typography.Text><b>{decision.item.title || '未命名资料'}</b></Typography.Text>
        {decision.mode === 'APPROVE'
          ? <Typography.Text type="secondary">通过后稿件立即对「{scopeLabels[sharedScope ? 'SHARED' : decision.item.brandScope]}」可见；请确认已核对敏感信息与数字来源。</Typography.Text>
          : <Typography.Text type="secondary">退回必须写明原因，投稿人会看到这段话并据此修改；退回后可以重新提交审核。</Typography.Text>}
        <Input.TextArea
          rows={3}
          maxLength={200}
          showCount
          placeholder={decision.mode === 'APPROVE' ? '审核备注（可留空，会记入审计）' : '退回原因（必填，例如：截图里有客户手机号，请脱敏后重新提交）'}
          value={feedback}
          onChange={(event) => setFeedback(event.target.value)}
        />
        {decision.mode === 'APPROVE' && previewDetail?.canPromoteShared && decision.item.brandScope !== 'SHARED' && <Checkbox checked={sharedScope} onChange={(event) => setSharedScope(event.target.checked)}>
          审核通过并放开为「两品牌通用」（只有总超管有终审权；品牌超管只能先「提出」，由总超管放行）
        </Checkbox>}
      </Space>}
    </Modal>

    <Modal
      open={!!archiveTarget}
      title="归档这篇稿件"
      okText="确认归档"
      cancelText="取消"
      confirmLoading={submitting}
      onCancel={() => setArchiveTarget(undefined)}
      onOk={() => void archive()}
    >
      <Space direction="vertical" size={10} style={{ width: '100%' }}>
        <Typography.Text>{archiveTarget?.title || '未命名资料'}</Typography.Text>
        <Typography.Text type="secondary">归档是终态：不会再出现在列表，也不再向普通用户签发媒体链接，但审核记录与历史版本保留。</Typography.Text>
        <Input.TextArea rows={3} maxLength={200} showCount placeholder="归档原因（可留空）" value={archiveReason} onChange={(event) => setArchiveReason(event.target.value)} />
      </Space>
    </Modal>

    <Modal
      open={proposeOpen}
      title="提出转为两品牌通用"
      okText="提交给总超管"
      cancelText="取消"
      confirmLoading={submitting}
      onCancel={() => setProposeOpen(false)}
      onOk={() => void proposeShared()}
    >
      <Space direction="vertical" size={10} style={{ width: '100%' }}>
        <Typography.Text>{previewDetail?.title || '未命名资料'}</Typography.Text>
        <Typography.Text type="secondary">品牌超管只能「提出」：这里会留下提出记录并通知总超管，稿件范围不会立即改变，必须由总超管终审发布后另一个品牌才可见。</Typography.Text>
        <Input.TextArea rows={3} maxLength={200} showCount placeholder="说明为什么两个品牌都需要这篇资料（可留空）" value={proposeReason} onChange={(event) => setProposeReason(event.target.value)} />
      </Space>
    </Modal>
  </div>;
}
