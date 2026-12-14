import { useEffect, useState } from 'react';
import { Alert, Button, Card, Checkbox, Drawer, Input, Modal, Segmented, Space, Tag, Typography, message } from 'antd';
import { CheckOutlined, CloseOutlined, EyeOutlined, ReloadOutlined } from '@ant-design/icons';
import { api } from '../../api';
import type { LibraryOptions, LibraryResource, LibraryReviewQueues } from '../../types';
import { FeedbackState } from '../../shared/components/FeedbackState';
import { LibraryManageList } from './LibraryManageList';
import { LibraryDetail } from './LibraryDetail';
import { libraryErrorText, reviewBlockers, scopeLabelForViewer, statusColor, statusLabel, type LibraryResourceDetail, type LibraryWorkspaceData } from './library-shared';
import './learning-library.css';
import './library-management.css';

const queueOrder: Array<{ key: keyof LibraryReviewQueues; label: string; hint: string }> = [
  { key: 'PENDING_REVIEW', label: '待审', hint: '需要你审核后才能发布' },
  { key: 'CHANGES_REQUESTED', label: '退回修改', hint: '等待投稿人修改后重新提交' },
  { key: 'PUBLISHED', label: '已发布', hint: '已对其他同事可见' },
  { key: 'ARCHIVED', label: '已归档', hint: '不再出现在阅读列表' },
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
  const [reviewingId, setReviewingId] = useState<string>();

  useEffect(() => {
    if (!options.canReview) return;
    let cancelled = false;
    setLoading(true);
    setError('');
    api<LibraryReviewQueues>('/admin/learning-library/review-queue')
      .then((result) => { if (!cancelled) setQueues(result); })
      .catch((reason: unknown) => { if (!cancelled) setError(libraryErrorText(reason, '审核队列暂时无法读取，请稍后重试。')); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [reloadToken, options.canReview]);

  const refresh = () => { setReloadToken((value) => value + 1); onChanged(); };

  const openPreview = (id: string) => { setPreviewDetail(undefined); setPreviewId(id); };

  /** 一键通过前必须先把稿件读出来做必填校验，不能只凭队列摘要就放行。 */
  const quickApprove = async (item: LibraryResource) => {
    if (reviewingId || loading || submitting) return;
    setReviewingId(item.id);
    try {
      const detail = await api<LibraryResourceDetail>(`/learning-library/resources/${item.id}`);
      if (!detail.canReview || detail.status !== 'PENDING_REVIEW') {
        message.warning('稿件状态已变化，请刷新队列后重试。');
        refresh();
        return;
      }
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
    } finally {
      setReviewingId(undefined);
    }
  };

  const openDecision = (mode: 'APPROVE' | 'REJECT') => {
    if (!previewDetail?.canReview || previewDetail.status !== 'PENDING_REVIEW') return;
    const blocker = mode === 'APPROVE' ? reviewBlockers(previewDetail) : null;
    if (blocker) { message.warning(blocker); return; }
    setFeedback('');
    setSharedScope(false);
    setDecision({ mode, item: previewDetail });
  };

  const decide = async () => {
    if (!decision || submitting) return;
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
        ? (requestedShared ? '已通过并发布为共享资料' : '已通过审核，稿件已发布到对应范围')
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
      message.success('已提交共享发布申请，请在审核页面确认发布范围。');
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

  if (!options.canReview) return <Card className="panel"><Alert type="warning" showIcon message="当前账号不是审核人" description="投稿审核只对审核管理员开放；组员、组长可以投稿，但不能自审自批。" /></Card>;

  const items = queues?.[active] ?? [];
  const current = queueOrder.find((item) => item.key === active)!;

  return <div className="library-review">
    <div className="library-review-heading">
      <div><h3>内容管理</h3><p>核对内容与发布范围，帮助同事找到可靠的学习资料。</p></div>
      <Button shape="round" icon={<ReloadOutlined />} loading={loading} onClick={refresh}>刷新队列</Button>
    </div>
    <div className="library-status-tabs">
      <Segmented value={active} onChange={value => setActive(value as keyof LibraryReviewQueues)}
        options={queueOrder.map(item => ({ value: item.key, label: `${item.label} ${queues ? queues[item.key].length : '—'}` }))} />
    </div>

    {error
      ? <Card className="panel"><FeedbackState kind="error" title="审核队列读取失败" detail={error} onRetry={refresh} /></Card>
      : loading && !queues
        ? <Card className="panel"><FeedbackState kind="loading" title="正在读取审核队列" detail="只显示你有权处理的稿件" /></Card>
        : <LibraryManageList key={active} items={items} data={data} onOpen={openPreview} busy={loading}
          emptyText={`${current.label}队列是空的`}
          actions={item => <>
            <Button icon={<EyeOutlined />} disabled={!!reviewingId} onClick={() => openPreview(item.id)}>查看内容</Button>
            {item.status === 'PENDING_REVIEW' && <>
              <Button type="primary" icon={<CheckOutlined />} loading={reviewingId === item.id}
                disabled={loading || !!reviewingId && reviewingId !== item.id}
                onClick={() => void quickApprove(item)}>通过</Button>
              <Button danger icon={<CloseOutlined />} disabled={loading || !!reviewingId}
                onClick={() => { setFeedback(''); setPreviewDetail(undefined); setPreviewId(item.id); setDecision({ mode: 'REJECT', item }); }}>退回</Button>
            </>}
            {item.status !== 'ARCHIVED' && <Button type="text" disabled={loading || !!reviewingId}
              onClick={() => setArchiveTarget(item)}>归档</Button>}
          </>} />}


    <Drawer
      open={!!previewId}
      onClose={() => { setPreviewId(undefined); setPreviewDetail(undefined); }}
      rootClassName="library-detail-drawer library-review-drawer"
      width="min(96vw, 1280px)"
      title={<Space><span>审核预览</span>{previewDetail && <Tag color={statusColor(previewDetail.status)}>{statusLabel(previewDetail.status)}</Tag>}</Space>}
      footer={previewDetail ? <div className="library-review-actions">
        <Space>
          <Button type="primary" icon={<CheckOutlined />} disabled={!previewDetail.canReview || previewDetail.status !== 'PENDING_REVIEW'} onClick={() => openDecision('APPROVE')}>通过并发布</Button>
          <Button danger icon={<CloseOutlined />} disabled={!previewDetail.canReview || previewDetail.status !== 'PENDING_REVIEW'} onClick={() => openDecision('REJECT')}>退回修改</Button>
        </Space>
        <Space>
          {previewDetail.canProposeShared && previewDetail.brandScope !== 'SHARED' && <Button onClick={() => setProposeOpen(true)}>提交共享发布申请</Button>}
          <Button disabled={!previewDetail.canArchive || previewDetail.status === 'ARCHIVED'} onClick={() => setArchiveTarget(previewDetail)}>归档</Button>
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
          ? <Typography.Text type="secondary">通过后稿件立即对「{scopeLabelForViewer(sharedScope ? 'SHARED' : decision.item.brandScope, data.user)}」可见；请确认已核对敏感信息与数字来源。</Typography.Text>
          : <Typography.Text type="secondary">退回必须写明原因，投稿人会看到这段话并据此修改；退回后可以重新提交审核。</Typography.Text>}
        <Input.TextArea
          rows={3}
          maxLength={200}
          showCount
          placeholder={decision.mode === 'APPROVE' ? '审核备注（可留空）' : '退回原因（必填，例如：截图里有客户手机号，请脱敏后重新提交）'}
          value={feedback}
          onChange={(event) => setFeedback(event.target.value)}
        />
        {decision.mode === 'APPROVE' && previewDetail?.canPromoteShared && decision.item.brandScope !== 'SHARED' && <Checkbox checked={sharedScope} onChange={(event) => setSharedScope(event.target.checked)}>
          审核通过并设为「共享资料」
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
        <Typography.Text type="secondary">归档后不会再出现在阅读列表，也不再向普通用户开放访问。</Typography.Text>
        <Input.TextArea rows={3} maxLength={200} showCount placeholder="归档原因（可留空）" value={archiveReason} onChange={(event) => setArchiveReason(event.target.value)} />
      </Space>
    </Modal>

    <Modal
      open={proposeOpen}
      title="提交共享发布申请"
      okText="确认提交"
      cancelText="取消"
      confirmLoading={submitting}
      onCancel={() => setProposeOpen(false)}
      onOk={() => void proposeShared()}
    >
      <Space direction="vertical" size={10} style={{ width: '100%' }}>
        <Typography.Text>{previewDetail?.title || '未命名资料'}</Typography.Text>
        <Typography.Text type="secondary">提交后请在审核时确认发布范围；范围不会在提交时立即改变。</Typography.Text>
        <Input.TextArea rows={3} maxLength={200} showCount placeholder="补充发布说明（可留空）" value={proposeReason} onChange={(event) => setProposeReason(event.target.value)} />
      </Space>
    </Modal>
  </div>;
}
