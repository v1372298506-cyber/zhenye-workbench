import { useMemo, useState, type ReactNode } from 'react';
import { Button, Empty, Input, Pagination, Select, Tag } from 'antd';
import { SearchOutlined } from '@ant-design/icons';
import type { LibraryResource } from '../../types';
import { LibraryCover } from './LibraryCover';
import { categoryLabels, formLabels, formatDateTime, memberName, scopeLabelForViewer, statusColor, statusLabel, type LibraryWorkspaceData } from './library-shared';
import './library-management.css';

export function LibraryManageList({ items, data, onOpen, actions, busy, emptyText }: {
  items: LibraryResource[];
  data: LibraryWorkspaceData;
  onOpen: (id: string) => void;
  actions: (item: LibraryResource) => ReactNode;
  busy?: boolean;
  emptyText: string;
}) {
  const [query, setQuery] = useState('');
  const [form, setForm] = useState<LibraryResource['form']>();
  const [page, setPage] = useState(1);
  const authorNames = useMemo(() => new Map(data.members.map(member => [member.id, member.name])), [data.members]);
  const filtered = useMemo(() => {
    const keywords = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
    return items.filter(item => (!form || item.form === form) && keywords.every(keyword =>
      [item.title, item.summary, ...item.tags, authorNames.get(item.authorId)].join(' ').toLocaleLowerCase().includes(keyword)));
  }, [items, form, query, authorNames]);
  const currentPage = Math.min(page, Math.max(1, Math.ceil(filtered.length / 12)));
  return <section className="library-management">
    <div className="library-management-tools">
      <Input prefix={<SearchOutlined />} allowClear aria-label="搜索稿件" placeholder="搜索标题、标签或投稿人"
        value={query} onChange={event => { setQuery(event.target.value); setPage(1); }} />
      <Select allowClear aria-label="筛选投稿形式" placeholder="全部形式" value={form}
        options={Object.entries(formLabels).map(([value, label]) => ({ value, label }))}
        onChange={value => { setForm(value); setPage(1); }} />
      <small aria-live="polite">{busy ? '正在更新…' : `共 ${filtered.length} 篇`}</small>
    </div>
    <div className="library-management-list" aria-busy={busy}>
      {filtered.slice((currentPage - 1) * 12, currentPage * 12).map(item =>
        <article className="library-management-item" key={item.id}>
          <button type="button" className="library-management-open" aria-label={`查看资料：${item.title || '未命名资料'}`}
            onClick={() => onOpen(item.id)}>
            <LibraryCover item={item} key={`${item.id}-${item.revisionVersion}-${item.updatedAt}`} />
          </button>
          <div className="library-management-copy">
            <button type="button" onClick={() => onOpen(item.id)}>{item.title || '未命名资料'}</button>
            <div className="library-management-meta">
              <Tag color={statusColor(item.status)}>{statusLabel(item.status)}</Tag>
              <span>{categoryLabels[item.category]}</span><span>{formLabels[item.form]}</span>
              <span>{scopeLabelForViewer(item.brandScope, data.user)}</span>
            </div>
            <p>{item.summary || '尚未填写摘要'}</p>
            <small>{memberName(data.members, item.authorId, data.user?.id)} · 更新于 {formatDateTime(item.updatedAt)}</small>
            {item.status === 'CHANGES_REQUESTED' && <div className="library-management-reason">
              退回原因 · {item.reviewNote || '请联系审核人确认修改要求'}
            </div>}
          </div>
          <div className="library-management-actions">{actions(item)}</div>
        </article>)}
    </div>
    {!filtered.length && <div className="library-management-empty">
      <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={query.trim() || form ? '没有找到符合条件的稿件' : emptyText} />
      {(query || form) && <Button type="link" onClick={() => { setQuery(''); setForm(undefined); setPage(1); }}>清除筛选</Button>}
    </div>}
    {filtered.length > 12 && <Pagination current={currentPage} pageSize={12} total={filtered.length}
      showSizeChanger={false} onChange={setPage} />}
  </section>;
}
