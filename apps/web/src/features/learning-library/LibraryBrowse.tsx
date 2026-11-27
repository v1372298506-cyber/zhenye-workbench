import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button, Card, Empty, Input, Select, Space, Tag, Typography } from 'antd';
import { AuditOutlined, CloseCircleOutlined, ReloadOutlined, RiseOutlined, SearchOutlined, StarFilled, UserAddOutlined } from '@ant-design/icons';
import { api } from '../../api';
import type { LibraryBrandScope, LibraryCategory, LibraryForm, LibraryListResult, LibraryOptions, LibraryResource, LibraryResourceDetail } from '../../types';
import { FeedbackState } from '../../shared/components/FeedbackState';
import { categoryLabels, formLabels, formatDateLabel, libraryErrorText, libraryModules, scopeColors, scopeLabelForViewer, signedUrl, statusColors, statusLabels, type LibraryModuleId, type LibraryWorkspaceData } from './library-shared';
import { LibraryCollections } from './LibraryCollections';
import './learning-library.css';

const PAGE_SIZE = 24;
const moduleIcons = { acquisition:UserAddOutlined, 'dispatch-quality':AuditOutlined, conversion:RiseOutlined };

/** 分类默认封面：没有封面时用克制的分类色块，不依赖上传者的美工能力。 */
const categoryTints: Record<LibraryCategory, string> = {
  PRIVATE_MESSAGE: 'linear-gradient(135deg,#efeaff,#d9d0ff)',
  CONTENT_SHARING: 'linear-gradient(135deg,#e9f4ff,#cfe4ff)',
  DAILY_LEAD_TOP: 'linear-gradient(135deg,#fff3e4,#ffdfba)',
  CONSULTATION_FEEDBACK: 'linear-gradient(135deg,#e9fbf1,#ccf0dd)',
};

/**
 * 列表接口只下发 hasCover，不下发封面地址（object key 不出网）。
 * 卡片进入视口后按需向详情接口换取短期签名地址；地址只放内存，过期或加载失败就重新申请。
 */
const coverCache = new Map<string, string | null>();

function useCoverUrl(resourceId: string, hasCover: boolean) {
  const holder = useRef<HTMLDivElement>(null);
  const retried = useRef(false);
  const [visible, setVisible] = useState(!hasCover);
  const [attempt, setAttempt] = useState(0);
  const cached = coverCache.get(resourceId);
  const [url, setUrl] = useState<string | null | undefined>(cached);

  useEffect(() => {
    if (!hasCover || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const node = holder.current;
    if (!node) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setVisible(true);
        observer.disconnect();
      }
    }, { rootMargin: '240px' });
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasCover]);

  useEffect(() => {
    if (!hasCover || !visible) return;
    const known = coverCache.get(resourceId);
    if (known !== undefined) {
      setUrl(known);
      return;
    }
    let cancelled = false;
    api<LibraryResourceDetail>(`/learning-library/resources/${resourceId}`)
      .then((detail) => {
        coverCache.set(resourceId, detail.coverUrl ?? null);
        if (!cancelled) setUrl(detail.coverUrl ?? null);
      })
      .catch(() => {
        coverCache.set(resourceId, null);
        if (!cancelled) setUrl(null);
      });
    return () => { cancelled = true; };
  }, [hasCover, visible, resourceId, attempt]);

  /** 签名过期或对象缺失时最多自动重签一次，避免图片反复报错。 */
  const invalidate = useCallback(() => {
    if (retried.current) {
      setUrl(null);
      return;
    }
    retried.current = true;
    coverCache.delete(resourceId);
    setAttempt((value) => value + 1);
  }, [resourceId]);

  return { holder, coverUrl: url, invalidate };
}

export function LibraryCover({ item, className }: { item: LibraryResource; className?: string }) {
  const { holder, coverUrl, invalidate } = useCoverUrl(item.id, item.hasCover);
  const url = signedUrl(coverUrl);
  return <div className={`library-cover ${className ?? ''}`} ref={holder} style={{ background: categoryTints[item.category] }}>
    {url
      ? <img src={url} alt={`${item.title || '学习库资料'}封面`} loading="lazy" onError={invalidate} />
      : <div className="library-cover-fallback">
        <span>{categoryLabels[item.category]}</span>
        <small>{item.hasCover ? '封面读取中或已过期' : '默认分类封面'}</small>
      </div>}
    <span className="library-cover-form">{formLabels[item.form]}</span>
  </div>;
}

/** 瀑布卡片。列表、我的投稿、审核队列共用，只在外层附加各自的操作区。 */
export function LibraryCard({ item, onOpen, footnote, author }: { item: LibraryResource; onOpen: (id: string) => void; footnote?: ReactNode; author?: string }) {
  return <article
    className={`library-card ${item.status === 'ARCHIVED' ? 'is-archived' : ''}`}
    role="button"
    tabIndex={0}
    aria-label={`查看资料：${item.title || '未命名资料'}`}
    onClick={() => onOpen(item.id)}
    onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onOpen(item.id); } }}
  >
    <LibraryCover item={item} />
    <div className="library-card-body">
      <h3>{item.title || '未命名资料'}</h3>
      <p className="library-card-summary">{item.summary || '作者还没有填写「这篇能解决什么问题」。'}</p>
      <div className="library-card-tags">
        <Tag color="purple">{categoryLabels[item.category]}</Tag>
        <Tag>{formLabels[item.form]}</Tag>
        <Tag color={scopeColors[item.brandScope]}>{scopeLabelForViewer(item.brandScope)}</Tag>
        {item.status !== 'PUBLISHED' && <Tag color={statusColors[item.status]}>{statusLabels[item.status]}</Tag>}
        {item.favorited && <Tag icon={<StarFilled />} color="gold">已收藏</Tag>}
      </div>
      {item.tags.length > 0 && <div className="library-card-keywords">{item.tags.slice(0, 4).map((tag) => <span key={tag}>#{tag}</span>)}</div>}
      <div className="library-card-meta">
        <span>{item.publishedAt ? `发布于 ${formatDateLabel(item.publishedAt)}` : `更新于 ${formatDateLabel(item.updatedAt, '—')}`}</span>
        {author && <span>{author}</span>}
      </div>
      {footnote}
    </div>
  </article>;
}

type FilterState = { query: string; category?: LibraryCategory; form?: LibraryForm; scope?: LibraryBrandScope; onlyFavorites: boolean };

const filterCount = (filters: FilterState) => [filters.query.trim(), filters.category, filters.form, filters.scope, filters.onlyFavorites].filter(Boolean).length;

export function LibraryBrowse({ data, options, refreshToken, onOpen }: { data: LibraryWorkspaceData; options: LibraryOptions; refreshToken: number; onOpen: (id: string) => void }) {
  const [filters, setFilters] = useState<FilterState>({ query: '', onlyFavorites: false });
  const [moduleId, setModuleId] = useState<LibraryModuleId>(libraryModules[0].id);
  const [collectionId, setCollectionId] = useState<string>();
  const [collectionsOpen, setCollectionsOpen] = useState(false);
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [items, setItems] = useState<LibraryResource[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [reloadToken, setReloadToken] = useState(0);
  const module = libraryModules.find(item=>item.id===moduleId)??libraryModules[0];
  const moduleCategories:readonly LibraryCategory[] = module.categories;
  const categories = collectionId ? options.categories : options.categories.filter(item=>moduleCategories.includes(item.code));

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(filters.query), 350);
    return () => clearTimeout(timer);
  }, [filters.query]);

  useEffect(() => {
    const params = new URLSearchParams();
    if (debouncedQuery.trim()) params.set('q', debouncedQuery.trim());
    if (filters.category) params.set('category', filters.category);
    else if (!collectionId) moduleCategories.forEach(category=>params.append('category',category));
    if (filters.form) params.set('form', filters.form);
    if (filters.scope) params.set('scope', filters.scope);
    if (collectionId) params.set('collectionId', collectionId);
    const suffix = params.toString();
    let cancelled = false;
    setLoading(true);
    setItems([]);
    setError('');
    api<LibraryListResult>(`/learning-library/resources${suffix ? `?${suffix}` : ''}`)
      .then((result) => {
        if (cancelled) return;
        setItems(result.items);
        setTotal(result.total);
        setVisibleCount(PAGE_SIZE);
      })
      .catch((reason: unknown) => { if (!cancelled) setError(libraryErrorText(reason, '资料列表暂时无法读取，请稍后重试。')); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [collectionId, debouncedQuery, filters.category, filters.form, filters.scope, moduleCategories, reloadToken, refreshToken]);

  const shown = useMemo(() => {
    const list = filters.onlyFavorites ? items.filter((item) => item.favorited) : items;
    return list.slice(0, visibleCount);
  }, [items, filters.onlyFavorites, visibleCount]);

  const available = filters.onlyFavorites ? items.filter((item) => item.favorited).length : total;
  const active = filterCount(filters) + (collectionId ? 1 : 0);
  const clearFilters = () => { setFilters({ query: '', onlyFavorites: false }); setDebouncedQuery(''); setCollectionId(undefined); };
  const selectCollection = (id?:string) => {
    setFilters(current=>({ ...current,category:undefined }));
    setCollectionId(id);
  };

  return <div className="library-browse">
    <nav className="library-module-nav" aria-label="学习库业务模块">
      {libraryModules.map(item=>{
        const Icon=moduleIcons[item.id];
        return <button key={item.id} type="button" aria-pressed={!collectionId&&moduleId===item.id}
          onClick={()=>{setModuleId(item.id);selectCollection();}}>
          <Icon aria-hidden="true"/><span>{item.label}</span>
        </button>;
      })}
    </nav>
    <Card className="panel library-toolbar">
      <div className="library-toolbar-row">
        <Input
          className="library-search"
          allowClear
          size="large"
          prefix={<SearchOutlined />}
          placeholder="搜索标题、摘要、标签（例如：私信开场、复购话术）"
          value={filters.query}
          onChange={(event) => setFilters((current) => ({ ...current, query: event.target.value }))}
        />
        <Space wrap>
          {categories.length>1&&<Select
            allowClear
            placeholder="细分分类"
            style={{ width: 190 }}
            value={filters.category}
            options={categories.map((item) => ({ value: item.code, label: item.label }))}
            onChange={(value?: LibraryCategory) => setFilters((current) => ({ ...current, category: value }))}
          />}
          <Select
            allowClear
            placeholder="内容形式"
            style={{ width: 140 }}
            value={filters.form}
            options={options.forms.map((item) => ({ value: item.code, label: item.label }))}
            onChange={(value?: LibraryForm) => setFilters((current) => ({ ...current, form: value }))}
          />
          <Select
            allowClear
            placeholder="资料范围"
            style={{ width: 160 }}
            value={filters.scope}
            options={options.scopes.map((item) => ({ value: item.code, label: item.label }))}
            onChange={(value?: LibraryBrandScope) => setFilters((current) => ({ ...current, scope: value }))}
          />
          <Button
            type={filters.onlyFavorites ? 'primary' : 'default'}
            icon={<StarFilled />}
            onClick={() => setFilters((current) => ({ ...current, onlyFavorites: !current.onlyFavorites }))}
          >只看收藏</Button>
          {collectionId && <Button onClick={() => selectCollection()}>退出合集</Button>}
          <Button icon={<ReloadOutlined />} onClick={() => setReloadToken((value) => value + 1)}>刷新</Button>
        </Space>
      </div>
      <div className="library-toolbar-summary">
        <Typography.Text type="secondary">
          {loading ? '正在检索学习库…' : `${collectionId ? '当前合集内' : '共'} ${available} 条资料${collectionId ? ' · 按合集顺序阅读' : ' · 默认按发布时间倒序'}`}
          {active > 0 && !loading ? ` · 已启用 ${active} 个筛选条件` : ''}
        </Typography.Text>
        {active > 0 && <Button type="link" size="small" icon={<CloseCircleOutlined />} onClick={clearFilters}>清除筛选</Button>}
      </div>
    </Card>

    <div className="library-collection-toggle"><Button onClick={() => setCollectionsOpen((open) => !open)} aria-expanded={collectionsOpen}>{collectionsOpen ? '收起专题合集' : '查看专题合集'}{collectionId ? ' · 已选择合集' : ''}</Button></div>
    <div hidden={!collectionsOpen}>
    <LibraryCollections
      options={options}
      refreshToken={refreshToken + reloadToken}
      activeId={collectionId}
      onSelect={selectCollection}
      onChanged={() => setReloadToken((value) => value + 1)}
    />
    </div>

    {error
      ? <Card className="panel"><FeedbackState kind="error" title="学习库列表读取失败" detail={error} onRetry={() => setReloadToken((value) => value + 1)} /></Card>
      : loading && items.length === 0
        ? <div className="library-grid">{Array.from({ length: 8 }).map((_, index) => <div className="library-card library-card-skeleton" key={index}><div className="library-skeleton-cover" /><div className="library-skeleton-line" /><div className="library-skeleton-line short" /></div>)}</div>
        : shown.length === 0
          ? <Card className="panel library-empty">
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={<div className="library-empty-copy">
                <b>{filters.onlyFavorites ? '当前范围暂无收藏资料' : active > 0 ? '没有符合条件的资料' : `${module.label}暂无已发布的资料`}</b>
                {active > 0 && <small>试着减少筛选条件，或换一个关键词。</small>}
              </div>}
            />
            {active > 0 && <Button type="primary" onClick={clearFilters}>清除筛选</Button>}
          </Card>
          : <>
            <div className="library-grid">
              {shown.map((item) => <LibraryCard key={item.id} item={item} onOpen={onOpen} author={data.members.find((member) => member.id === item.authorId)?.name} />)}
            </div>
            {shown.length < available && <div className="library-load-more">
              <Button size="large" loading={loading} onClick={() => setVisibleCount((value) => value + PAGE_SIZE)}>加载更多（已显示 {shown.length} / {available}）</Button>
            </div>}
          </>}
  </div>;
}
