import { useEffect, useState } from 'react';
import { Button, Card, Segmented, message } from 'antd';
import { EditOutlined, PlusOutlined, SendOutlined } from '@ant-design/icons';
import { api } from '../../api';
import type { LibraryOptions, LibraryResource } from '../../types';
import { FeedbackState } from '../../shared/components/FeedbackState';
import { LibraryManageList } from './LibraryManageList';
import { libraryErrorText, statusLabel, type LibraryWorkspaceData } from './library-shared';

// 已发布稿件也允许编辑：编辑器会先开一个待审新版本，旧版本在审核期间继续对同事可见。
const editableStatuses: LibraryResource['status'][] = ['DRAFT', 'CHANGES_REQUESTED', 'PUBLISHED'];

/** 「我的投稿」：自己的草稿、被退回稿与已发布稿。已发布内容只读，改动需要走新版本。 */
export function LibrarySubmissions({ data, options, refreshToken, onOpen, onEdit, onCreate }: {
  data: LibraryWorkspaceData;
  options: LibraryOptions;
  refreshToken: number;
  onOpen: (id: string) => void;
  onEdit: (id: string) => void;
  onCreate: () => void;
}) {
  const [items, setItems] = useState<LibraryResource[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadToken, setReloadToken] = useState(0);
  const [submittingId, setSubmittingId] = useState<string>();
  const [status, setStatus] = useState<LibraryResource['status'] | 'ALL'>('ALL');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    api<{ items: LibraryResource[] }>('/learning-library/my-submissions')
      .then((result) => { if (!cancelled) setItems(result.items); })
      .catch((reason: unknown) => { if (!cancelled) setError(libraryErrorText(reason, '我的投稿暂时无法读取，请稍后重试。')); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [reloadToken, refreshToken]);

  const submitForReview = async (item: LibraryResource) => {
    if (submittingId || loading || !['DRAFT', 'CHANGES_REQUESTED'].includes(item.status)) return;
    setSubmittingId(item.id);
    try {
      const updated = await api<LibraryResource>(`/learning-library/resources/${item.id}/submit`, { method: 'POST' });
      message.success(statusLabel(updated.status));
      setReloadToken((value) => value + 1);
    } catch (reason) {
      message.error(libraryErrorText(reason, '提交审核没有成功，请稍后重试。'));
    } finally {
      setSubmittingId(undefined);
    }
  };

  if (error) return <Card className="panel"><FeedbackState kind="error" title="我的投稿读取失败" detail={error} onRetry={() => setReloadToken((value) => value + 1)} /></Card>;
  if (loading && items.length === 0) return <Card className="panel"><FeedbackState kind="loading" title="正在读取我的投稿" /></Card>;
  if (items.length === 0) return <Card className="panel library-empty">
    <FeedbackState kind="empty" title="还没有投过稿" detail="把你验证过的做法写下来，审核通过后会在对应可见范围内帮助同事。" />
    <Button type="primary" icon={<PlusOutlined />} onClick={onCreate}>写第一篇投稿</Button>
  </Card>;

  const statuses: Array<{ value: LibraryResource['status'] | 'ALL'; label: string }> = [
    { value: 'ALL', label: '全部' }, { value: 'DRAFT', label: '草稿' }, { value: 'PENDING_REVIEW', label: '审核中' },
    { value: 'CHANGES_REQUESTED', label: '退回修改' }, { value: 'PUBLISHED', label: '已发布' }, { value: 'ARCHIVED', label: '已归档' },
  ];
  return <div className="library-submissions">
    <div className="library-status-tabs">
      <Segmented value={status} onChange={setStatus} options={statuses.map(entry => ({
        ...entry, label: `${entry.label} ${entry.value === 'ALL' ? items.length : items.filter(item => item.status === entry.value).length}`,
      }))} />
    </div>
    <LibraryManageList data={data} key={status} busy={loading}
      items={status === 'ALL' ? items : items.filter(item => item.status === status)}
      onOpen={onOpen} emptyText="当前状态下还没有投稿"
      actions={item => <>
        {editableStatuses.includes(item.status) && <Button icon={<EditOutlined />} disabled={loading || !!submittingId}
          onClick={() => onEdit(item.id)}>{item.status === 'PUBLISHED' ? '编辑新版本' : '继续编辑'}</Button>}
        {['DRAFT', 'CHANGES_REQUESTED'].includes(item.status) &&
          <Button type="primary" icon={<SendOutlined />} loading={submittingId === item.id}
            disabled={loading || !!submittingId && submittingId !== item.id}
            onClick={() => void submitForReview(item)}>{options.publishesDirectly ? '直接发布' : '提交审核'}</Button>}
        {item.status === 'PENDING_REVIEW' && <small>等待审核人处理</small>}
        {item.status === 'PUBLISHED' && <small>{options.publishesDirectly ? '新版本提交后直接发布' : '新版审核期间，原内容仍可阅读'}</small>}
        {item.status === 'ARCHIVED' && <small>已归档的资料不能继续编辑</small>}
      </>} />
  </div>;
}
