import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button, Card, Empty, Input, Select, Tag, message } from 'antd';
import { AppstoreOutlined, ArrowLeftOutlined, FilterOutlined, SearchOutlined, StarFilled, StarOutlined } from '@ant-design/icons';
import { api } from '../../api';
import type { LibraryBrandScope, LibraryCategory, LibraryCollection, LibraryForm, LibraryListResult, LibraryOptions, LibraryResource } from '../../types';
import { FeedbackState } from '../../shared/components/FeedbackState';
import { categoryLabels, formatDateLabel, libraryErrorText, libraryModules, memberName, statusColors, statusLabels, type LibraryModuleId, type LibraryWorkspaceData } from './library-shared';
import { LibraryCollections } from './LibraryCollections';
import { LibraryCover } from './LibraryCover';
import './learning-library.css';

const PAGE_SIZE = 24;
type CardProps = {
  item: LibraryResource;
  onOpen: (id: string) => void;
  footnote?: ReactNode;
  author: string;
  onFavorite?: (id: string, value: boolean) => void;
};

export function LibraryCard({ item, onOpen, footnote, author, onFavorite }: CardProps) {
  const content = useRef<HTMLDivElement>(null);
  const [pending, setPending] = useState(false);
  // 按卡片实测高度填充网格，保留发布时间顺序和键盘导航顺序。
  useEffect(() => {
    const node = content.current;
    const card = node?.parentElement;
    if (!node || !card || !card.parentElement?.classList.contains('library-feed') || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.height) card.style.gridRowEnd = 'span ' + (Math.ceil(entry.contentRect.height / 4) + 6);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  async function toggleFavorite() {
    if (!onFavorite || pending) return;
    setPending(true);
    try {
      await api(`/learning-library/resources/${item.id}/favorite`, { method: item.favorited ? 'DELETE' : 'POST' });
      onFavorite(item.id, !item.favorited);
    } catch (error) {
      message.error(libraryErrorText(error, '收藏更新失败，请重试。'));
    } finally {
      setPending(false);
    }
  }

  return <article className="library-card">
    <div ref={content}>
      <button type="button" className="library-open" onClick={() => onOpen(item.id)}
        aria-label={`查看资料：${item.title || '未命名资料'}`} title={item.summary}>
        <LibraryCover item={item} key={`${item.id}-${item.revisionVersion}-${item.updatedAt}`} />
      </button>
      <div className="library-card-meta">
        <span className="library-author" title={formatDateLabel(item.publishedAt || item.updatedAt)}>
          <i aria-hidden="true">{author.slice(0, 1)}</i>{author}
        </span>
        {onFavorite ? <button type="button" className="library-bookmark" disabled={pending}
          aria-pressed={item.favorited} aria-label={`${item.favorited ? '取消收藏' : '收藏'}${item.title}`}
          onClick={() => void toggleFavorite()}>
          {item.favorited ? <StarFilled /> : <StarOutlined />}
        </button> : <Tag color={statusColors[item.status]}>{statusLabels[item.status]}</Tag>}
      </div>
      {item.lastPublishedUpdateAt && <small className="library-update-hint">案例更新 · {formatDateLabel(item.lastPublishedUpdateAt)}</small>}
      {footnote}
    </div>
  </article>;
}

type FilterState = { query: string; category?: LibraryCategory; form?: LibraryForm; scope?: LibraryBrandScope; onlyFavorites: boolean };

export function LibraryBrowse({ data, options, refreshToken, onOpen }: { data: LibraryWorkspaceData; options: LibraryOptions; refreshToken: number; onOpen: (id: string) => void }) {
  const [filters, setFilters] = useState<FilterState>({ query: '', onlyFavorites: false });
  const [moduleId, setModuleId] = useState<LibraryModuleId>();
  const [showFilters, setShowFilters] = useState(false);
  const [collectionId, setCollectionId] = useState<string>();
  const [view, setView] = useState<'collections' | 'resources'>('collections');
  const [collections, setCollections] = useState<LibraryCollection[]>();
  const collectionLoaded = useCallback((items: LibraryCollection[]) => setCollections(items), []);
  const showResources = view === 'resources' || !!collectionId || collections?.length === 0;
  const currentCollection = collections?.find(item => item.id === collectionId);
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [items, setItems] = useState<LibraryResource[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [reloadToken, setReloadToken] = useState(0);
  const module = libraryModules.find(item => item.id === moduleId);
  const moduleCategories: readonly LibraryCategory[] | undefined = module?.categories;
  const categories = collectionId || !moduleCategories ? options.categories : options.categories.filter(item=>moduleCategories.includes(item.code));

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(filters.query), 350);
    return () => clearTimeout(timer);
  }, [filters.query]);

  useEffect(() => {
    if (!showResources) return;
    const params = new URLSearchParams();
    if (debouncedQuery.trim()) params.set('q', debouncedQuery.trim());
    if (filters.category) params.set('category', filters.category);
    else if (!collectionId) moduleCategories?.forEach(category=>params.append('category',category));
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
  }, [showResources, collectionId, debouncedQuery, filters.category, filters.form, filters.scope, moduleCategories, reloadToken, refreshToken]);

  const shown = useMemo(() => {
    const list = filters.onlyFavorites ? items.filter((item) => item.favorited) : items;
    return list.slice(0, visibleCount);
  }, [items, filters.onlyFavorites, visibleCount]);

  const available = filters.onlyFavorites ? items.filter((item) => item.favorited).length : total;
  const count = [filters.category, filters.form, filters.scope].filter(Boolean).length;
  const active = !!(count || collectionId || filters.onlyFavorites || filters.query.trim());
  const clearFilters = () => { setFilters({ query: '', onlyFavorites: false }); setDebouncedQuery(''); };
  const selectCollection = (id?: string) => {
    setFilters({ query: '', onlyFavorites: false });
    setDebouncedQuery('');
    setCollectionId(id);
    setModuleId(undefined);
    setView('collections');
    setShowFilters(false);
  };
  const selectResources = (moduleId?: LibraryModuleId) => {
    setView('resources');
    setCollectionId(undefined);
    setModuleId(moduleId);
    setFilters(current => ({ ...current, category: undefined, onlyFavorites: false, query: '' }));
    setDebouncedQuery('');
  };

  return <div className="library-browse">
    {currentCollection && <div className="library-collection-heading">
      <Button type="text" icon={<ArrowLeftOutlined />} onClick={() => selectCollection()}>返回合集</Button>
      <div><h2>{currentCollection.title}</h2><p>{currentCollection.description || '按合集顺序阅读与学习'}</p></div>
      <span>{currentCollection.itemCount} 篇资料</span>
    </div>}
      <div className="library-search-line">
        <Input className="library-search" allowClear size="large" prefix={<SearchOutlined />}
          aria-label="搜索学习库" placeholder={showResources ? '搜索标题、摘要或标签' : '搜索合集名称或说明'}
          value={filters.query} onPressEnter={() => setDebouncedQuery(filters.query)}
          onChange={event => setFilters({ ...filters, query: event.target.value })}
          suffix={showResources && <Button type="text" shape="round" icon={<FilterOutlined />} aria-expanded={showFilters}
            onClick={() => setShowFilters(value => !value)}>筛选{count ? ' · ' + count : ''}</Button>} />
      </div>
      {!currentCollection && <div className="library-channels">
        <nav className="library-module-nav" aria-label="学习库内容">
          <button type="button" aria-pressed={!showResources} onClick={() => selectCollection()}><AppstoreOutlined /> 合集</button>
          <button type="button" aria-pressed={showResources && !moduleId && !filters.onlyFavorites}
            onClick={() => selectResources()}>单篇资料</button>
          {libraryModules.map(item => <button key={item.id} type="button"
            aria-pressed={showResources && moduleId === item.id && !filters.onlyFavorites}
            onClick={() => selectResources(item.id)}>{item.label}</button>)}
        </nav>
        <button type="button" aria-pressed={filters.onlyFavorites} onClick={() => {
          setView('resources'); setCollectionId(undefined); setModuleId(undefined);
          setFilters({ query: '', onlyFavorites: true }); setDebouncedQuery('');
          setVisibleCount(PAGE_SIZE);
        }}><StarOutlined /> 收藏</button>
      </div>}
    {showResources && showFilters && <div className="library-filters">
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
    </div>}
    {showResources && active && <div className="library-filter-summary" aria-live="polite">

      {filters.category && <Tag>{categoryLabels[filters.category]}</Tag>}
      {filters.form && <Tag>{options.forms.find(item => item.code === filters.form)?.label}</Tag>}
      {filters.scope && <Tag>{options.scopes.find(item => item.code === filters.scope)?.label}</Tag>}
      {!loading && !error && <span>{available} 篇资料{collectionId && ' · 按合集顺序阅读'}</span>}
      {(count > 0 || filters.query || filters.onlyFavorites) && <Button size="small" type="link" onClick={clearFilters}>清除筛选</Button>}
    </div>}
    <div hidden={view === 'resources' || !!collectionId} className="library-collections-home">
      <LibraryCollections options={options} refreshToken={refreshToken + reloadToken}
        query={filters.query} onResolved={collectionLoaded} activeId={collectionId} onSelect={selectCollection}
        onChanged={() => setReloadToken(value => value + 1)} />
    </div>

    {showResources && (error
      ? <Card className="panel"><FeedbackState kind="error" title="学习库列表读取失败" detail={error} onRetry={() => setReloadToken((value) => value + 1)} /></Card>
      : loading && items.length === 0
        ? <div className="library-grid">{Array.from({ length: 8 }).map((_, index) => <div className="library-card library-card-skeleton" key={index}><div className="library-skeleton-cover" /><div className="library-skeleton-line" /><div className="library-skeleton-line short" /></div>)}</div>
        : shown.length === 0
          ? <Card className="panel library-empty">
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={<div className="library-empty-copy">
                <b>{filters.onlyFavorites ? '当前范围暂无收藏资料' : active ? '没有符合条件的资料' : `${module?.label ?? ''}暂无已发布的资料`}</b>
                {active && <small>试着减少筛选条件，或换一个关键词。</small>}
              </div>}
            />
            {active && <Button type="primary" onClick={clearFilters}>清除筛选</Button>}
          </Card>
          : <>
            <div key={collectionId ?? "feed"} className={collectionId || typeof ResizeObserver === "undefined" ? "library-grid" : "library-grid library-feed"}>
              {shown.map((item) => <LibraryCard key={item.id} item={item} onOpen={onOpen} author={memberName(data.members, item.authorId, data.user?.id)}
                onFavorite={(id, favorited) => setItems(list => list.map(row => row.id === id ? { ...row, favorited } : row))} />)}
            </div>
            {shown.length < available && <div className="library-load-more">
              <Button size="large" loading={loading} onClick={() => setVisibleCount((value) => value + PAGE_SIZE)}>加载更多（已显示 {shown.length} / {available}）</Button>
            </div>}
          </>)}
  </div>;
}
