import {BulkSelect} from '../../shared/components/BulkSelect';
import { useEffect, useMemo, useState } from 'react';
import { Button, Input, Modal, Popconfirm, Select, Space, Tag, Typography, message } from 'antd';
import { DeleteOutlined, EditOutlined, ArrowRightOutlined, FolderAddOutlined, FolderOpenOutlined, ReloadOutlined } from '@ant-design/icons';
import { api } from '../../api';
import type { LibraryBrandScope, LibraryCollection, LibraryCollectionListResult, LibraryListResult, LibraryOptions, LibraryResource } from '../../types';
import { libraryErrorText, scopeColors, scopeLabelForViewer, signedUrl } from './library-shared';
import { FeedbackState } from '../../shared/components/FeedbackState';
import './learning-library.css';

type EditorState = { collection?: LibraryCollection } | null;

export function LibraryCollections({ options, refreshToken, activeId, onSelect, onChanged, query = '', onResolved }: {
  options: LibraryOptions; refreshToken: number; activeId?: string; onSelect: (id?: string) => void;
  onChanged: () => void; query?: string; onResolved: (items: LibraryCollection[]) => void;
}) {
  const [items, setItems] = useState<LibraryCollection[]>([]), [candidates, setCandidates] = useState<LibraryResource[]>([]), [loading, setLoading] = useState(true);
  const [editor, setEditor] = useState<EditorState>(null), [title, setTitle] = useState(''), [description, setDescription] = useState(''), [scope, setScope] = useState<LibraryBrandScope>('ZHENYAN');
  const [selectedIds, setSelectedIds] = useState<string[]>([]), [coverResourceId, setCoverResourceId] = useState<string>(), [coverTouched, setCoverTouched] = useState(false), [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [reloadToken, setReloadToken] = useState(0);
  const [preparing, setPreparing] = useState(false);
  const load = () => setReloadToken(value => value + 1);
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    api<LibraryCollectionListResult>('/learning-library/collections')
      .then(result => {
        if (cancelled) return;
        setItems(result.items);
        onResolved(result.items);
      })
      .catch(reason => { if (!cancelled) setError(libraryErrorText(reason, '合集暂时无法读取，请重试。')); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [refreshToken, reloadToken, onResolved]);

  const prepareEditor = async (collection?: LibraryCollection) => {
    if (preparing || !options.canManageCollections) return;
    setPreparing(true);
    try {
      const [resources, contents] = await Promise.all([
        api<LibraryListResult>('/learning-library/resources'),
        collection ? api<LibraryListResult>(`/learning-library/resources?collectionId=${encodeURIComponent(collection.id)}`) : Promise.resolve(undefined),
      ]);
      setCandidates(resources.items.filter(item => !!item.publishedAt && item.status === 'PUBLISHED'));
      setTitle(collection?.title ?? '');
      setDescription(collection?.description ?? '');
      setScope(collection?.brandScope ?? options.writableScopes[0]?.code ?? 'ZHENYAN');
      setSelectedIds(contents?.items.map(item => item.id) ?? []);
      setCoverResourceId(undefined);
      setCoverTouched(false);
      setEditor({ collection });
    } catch (reason) {
      message.error(libraryErrorText(reason, '资料列表暂时无法读取，请重试。'));
    } finally {
      setPreparing(false);
    }
  };
  const openCreate = () => void prepareEditor();
  const openEdit = (collection: LibraryCollection) => prepareEditor(collection);
  const usable = useMemo(() => candidates.filter((item) => scope === 'SHARED' ? item.brandScope === 'SHARED' : item.brandScope === scope || item.brandScope === 'SHARED'), [candidates, scope]);
  const coverCandidates = usable.filter((item) => selectedIds.includes(item.id) && item.hasCover);
  const canManage = (collection: LibraryCollection) => options.canManageCollections && options.writableScopes.some((item) => item.code === collection.brandScope);
  const save = async () => { if (!editor || !title.trim()) { message.warning('请填写合集名称。'); return; } setSaving(true); try { const body:any = { title:title.trim(), description:description.trim(), resourceIds:selectedIds }; if (!editor.collection) body.brandScope = scope; if (coverTouched) body.coverResourceId = coverResourceId ?? ''; if (editor.collection) await api(`/admin/learning-library/collections/${editor.collection.id}`, { method:'PATCH', body:JSON.stringify(body) }); else await api('/admin/learning-library/collections', { method:'POST', body:JSON.stringify(body) }); message.success(editor.collection ? '合集已更新' : '合集已建立'); setEditor(null); onChanged(); } catch (reason) { message.error(libraryErrorText(reason, '合集没有保存成功，请稍后重试。')); } finally { setSaving(false); } };
  const remove = async (collection: LibraryCollection) => { try { await api(`/admin/learning-library/collections/${collection.id}`, { method:'DELETE' }); if (activeId === collection.id) onSelect(undefined); message.success('合集已删除，资料本身不会被删除。'); onChanged(); } catch (reason) { message.error(libraryErrorText(reason, '合集没有删除成功，请稍后重试。')); } };
  const filtered = items.filter(item => `${item.title} ${item.description}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  return <section className="library-collections">
    <div className="library-section-heading">
      <div><Typography.Title level={4}>学习合集</Typography.Title>
        <Typography.Text type="secondary">{loading ? '正在读取合集…' : `${items.length} 个合集 · 选择主题，按顺序学习`}</Typography.Text></div>
      <Space wrap>
        {options.canManageCollections && <Button shape="round" icon={<FolderAddOutlined />} type="primary" loading={preparing} onClick={openCreate}>新增合集</Button>}
        <Button shape="round" icon={<ReloadOutlined />} loading={loading} onClick={load}>刷新</Button>
      </Space>
    </div>
    {error ? <FeedbackState kind="error" title="合集读取失败" detail={error} onRetry={load} />
      : loading ? <div className="library-collection-row">{[0, 1, 2].map(index =>
        <div className="library-collection-card is-skeleton" key={index} />)}</div>
      : items.length === 0 ? <p className="library-collection-empty">暂无合集，可先浏览单篇资料。</p>
      : filtered.length === 0 ? <FeedbackState kind="empty" title="没有找到匹配的合集" detail="试试其他关键词。" />
      : <div className="library-collection-row">
        {filtered.map(collection => <article className="library-collection-card" key={collection.id}>
          <button type="button" className="library-collection-open" onClick={() => onSelect(collection.id)}>
            <div className="library-collection-cover">
              {collection.coverUrl ? <img src={signedUrl(collection.coverUrl)} alt="" loading="lazy" /> : <FolderOpenOutlined />}
              <Tag color={scopeColors[collection.brandScope]}>{scopeLabelForViewer(collection.brandScope)}</Tag>
              <span className="library-collection-count">{collection.itemCount} 篇</span>
            </div>
            <div className="library-collection-copy"><b>{collection.title}</b>
              <span>{collection.description || '按主题连续学习实战资料'}</span>
              <small>进入合集 <ArrowRightOutlined /></small></div>
          </button>
          {canManage(collection) && <div className="library-collection-actions">
            <Button type="text" size="small" icon={<EditOutlined />} loading={preparing} onClick={() => void openEdit(collection)}>编辑</Button>
            <Popconfirm title="删除这个合集？" description="资料本身不会被删除。" okText="删除合集"
              okButtonProps={{ danger: true }} onConfirm={() => void remove(collection)}>
              <Button type="text" size="small" danger icon={<DeleteOutlined />}>删除</Button>
            </Popconfirm>
          </div>}
        </article>)}
      </div>}
<Modal open={!!editor} title={editor?.collection ? `编辑合集：${editor.collection.title}` : '新增学习合集'} okText={editor?.collection ? '保存合集' : '建立合集'} cancelText="取消" confirmLoading={saving} onOk={() => void save()} onCancel={() => setEditor(null)} width={720} destroyOnHidden><div className="library-collection-form"><label>合集名称<Input maxLength={80} showCount placeholder="例如：私信获客从开场到转化" value={title} onChange={(event) => setTitle(event.target.value)} /></label><label>合集说明（可选）<Input.TextArea maxLength={300} showCount rows={2} placeholder="适合什么场景、建议按什么顺序学习" value={description} onChange={(event) => setDescription(event.target.value)} /></label>{!editor?.collection && <label>可见范围<Select value={scope} options={options.writableScopes.map((item) => ({value:item.code,label:item.label}))} onChange={(value) => { setScope(value); setSelectedIds([]); setCoverResourceId(undefined); setCoverTouched(false); }} /></label>}<label>收录资料（可多选）<BulkSelect maxCount={60} showSearch optionFilterProp="label" value={selectedIds} options={usable.map((item) => ({value:item.id,label:`${item.title} · ${scopeLabelForViewer(item.brandScope)}`}))} onChange={(values) => { setSelectedIds(values); if (!values.includes(coverResourceId ?? '')) { setCoverResourceId(undefined); setCoverTouched(true); } }} placeholder="选择已发布资料" /></label><label>选择封面（可选）<Select allowClear value={coverResourceId} options={coverCandidates.map((item) => ({value:item.id,label:item.title}))} onChange={(value) => { setCoverResourceId(value); setCoverTouched(true); }} placeholder={selectedIds.length ? '从已收录且已有封面的资料中选择' : '先选择要收录的资料'} disabled={!selectedIds.length} /><Typography.Text type="secondary">不选择时使用默认合集封面；编辑时不选择会保留当前封面。合集不会复制资料媒体文件。</Typography.Text></label></div></Modal></section>;
}
