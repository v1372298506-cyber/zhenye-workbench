import {RefreshDataButton} from '../../shared/components/RefreshDataButton';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Drawer, Space, Tabs, Tag, Tooltip, Typography, message } from 'antd';
import { EditOutlined, PlusOutlined, ReloadOutlined, SendOutlined } from '@ant-design/icons';
import { api } from '../../api';
import type { LibraryOptions, LibraryResource } from '../../types';
import { FeedbackState } from '../../shared/components/FeedbackState';
import { LibraryBrowse, LibraryCard } from './LibraryBrowse';
import { LibraryDetail } from './LibraryDetail';
import { LibraryEditor } from './LibraryEditor';
import { LibraryReview } from './LibraryReview';
import { formatDateTime, libraryErrorText, memberName, scopeLabelForViewer, statusLabel, type LibraryWorkspaceData } from './library-shared';
import './learning-library.css';

// 已发布稿件也允许编辑：编辑器会先开一个待审新版本，旧版本在审核期间继续对同事可见。
const editableStatuses: LibraryResource['status'][] = ['DRAFT', 'CHANGES_REQUESTED', 'PUBLISHED'];

/** 「我的投稿」：自己的草稿、被退回稿与已发布稿。已发布内容只读，改动需要走新版本。 */
function MySubmissions({ data, options, refreshToken, onOpen, onEdit, onCreate }: {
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
    setSubmittingId(item.id);
    try {
      const updated = await api<LibraryResource>(`/learning-library/resources/${item.id}/submit`, { method: 'POST' });
      message.success(`已提交审核，当前状态：${statusLabel(updated.status)}`);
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

  return <div className="library-grid">
    {items.map((item) => <LibraryCard
      key={item.id}
      item={item}
      onOpen={onOpen}
      author={memberName(data.members, item.authorId, data.user?.id)}
      footnote={<div className="library-card-actions" onClick={(event) => event.stopPropagation()} role="presentation">
        <Space wrap size={6}>
          <Button size="small" onClick={() => onOpen(item.id)}>查看</Button>
          {editableStatuses.includes(item.status) && <Button size="small" icon={<EditOutlined />} onClick={() => onEdit(item.id)}>编辑</Button>}
          {editableStatuses.includes(item.status) && <Button size="small" type="primary" icon={<SendOutlined />} loading={submittingId === item.id} onClick={() => void submitForReview(item)}>提交审核</Button>}
        </Space>
        {item.status === 'CHANGES_REQUESTED' && <Alert type="error" showIcon message="被退回" description={item.reviewNote || '审核人没有填写原因，请联系审核人确认。'} />}
        {item.status === 'PENDING_REVIEW' && <Typography.Text type="secondary">已提交，等待超管审核</Typography.Text>}
        {item.status === 'PUBLISHED' && <Typography.Text type="secondary">
          已发布 · 发布于 {formatDateTime(item.publishedAt)}；{options.publishesDirectly
            ? '点「编辑」会开启新版本，提交后直接发布，同事立即看到新内容。'
            : '点「编辑」会开启待审新版本，审核通过前同事看到的仍是当前版本。'}
        </Typography.Text>}
        {item.status === 'ARCHIVED' && <Typography.Text type="secondary">已归档，不再出现在列表。</Typography.Text>}
      </div>}
    />)}
  </div>;
}

export default function LearningLibraryPage({ data }: { data: LibraryWorkspaceData }) {
  const [options, setOptions] = useState<LibraryOptions>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadToken, setReloadToken] = useState(0);
  const [activeTab, setActiveTab] = useState('BROWSE');
  // 页签内容按需挂载：没打开过的页签不发请求，打开过的保持挂载以保留滚动位置。
  const [visitedTabs, setVisitedTabs] = useState<string[]>(['BROWSE']);
  const [refreshToken, setRefreshToken] = useState(0);
  const [detailId, setDetailId] = useState<string>();
  const [videoStudyFullscreen, setVideoStudyFullscreen] = useState(false);
  const [editor, setEditor] = useState<{ resourceId?: string }>();

  const openDetail = (id: string) => {
    setVideoStudyFullscreen(false);
    setDetailId(id);
  };

  const closeDetail = () => {
    setVideoStudyFullscreen(false);
    setDetailId(undefined);
  };

  const switchTab = (key: string) => {
    setActiveTab(key);
    setVisitedTabs((list) => (list.includes(key) ? list : [...list, key]));
  };

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    api<LibraryOptions>('/learning-library/options')
      .then((result) => { if (!cancelled) setOptions(result); })
      .catch((reason: unknown) => { if (!cancelled) setError(libraryErrorText(reason, '学习库暂时无法打开，请稍后重试。')); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [reloadToken]);

  const bumpRefresh = useCallback(() => setRefreshToken((value) => value + 1), []);

  const openEditor = (resourceId?: string) => {
    // 只有新建时才受投稿范围限制：打开已存在的稿件不受影响。
    // writableScope 是单值时代的兼容字段，多选（总超管）时为 null，不能用它判断「不能投稿」。
    if (!resourceId && options && options.writableScopes.length === 0) {
      message.warning('当前账号没有可投稿范围，请联系管理员核对团队归属后再投稿。');
      return;
    }
    closeDetail();
    setEditor({ resourceId });
  };

  if (loading) return <div className="page"><FeedbackState kind="loading" title="正在打开学习库" detail="按你的权限加载可读资料" /></div>;
  if (error || !options) return <div className="page"><Card className="panel"><FeedbackState kind="error" title="学习库暂时无法打开" detail={error} onRetry={() => setReloadToken((value) => value + 1)} /></Card></div>;

  return <div className="page library-page">
    <section className="library-hero">
      <div>
        <Typography.Text className="library-eyebrow">LEARNING LIBRARY</Typography.Text>
        <Typography.Title level={2}>学习库</Typography.Title>
        <Typography.Paragraph>按业务问题找可复用的经验：分类浏览、搜索筛选、图文与视频资料。阅读与收藏只是参考资料，不计入课程进度与学习完成率。</Typography.Paragraph>
        <Space wrap size={6}>
          <Typography.Text className="library-hero-note">你可阅读：</Typography.Text>
          {options.scopes.map((scope) => <Tag key={scope.code} color="blue">{scope.label}</Tag>)}
        </Space>
      </div>
      <div className="library-hero-actions">
        {options.writableScopes.length > 0
          ? <Button type="primary" size="large" icon={<PlusOutlined />} onClick={() => openEditor()}>新建投稿</Button>
          : <Tooltip title="投稿只能写到自己所属品牌，由服务端按团队归属判定。没有可投稿范围通常是团队归属没配置，请联系管理员核对。">
            <Button size="large" icon={<PlusOutlined />} disabled>新建投稿</Button>
          </Tooltip>}
        <RefreshDataButton size="large" icon={<ReloadOutlined />} onClick={bumpRefresh}>刷新</RefreshDataButton>
        <Typography.Text className="library-hero-note">
          {options.writableScopes.length === 0
            ? '你的账号没有可投稿范围，请联系管理员核对团队归属'
            : options.choosesBrandScope
              ? `你可以投稿到：${options.writableScopes.map((scope) => scope.label).join(' / ')}（在新建时选择）`
              : `你的投稿范围：${scopeLabelForViewer(options.writableScopes[0].code, data.user)}`}
        </Typography.Text>
        {options.publishesDirectly && options.writableScopes.length > 0 && <Typography.Text className="library-hero-note">总超管投稿不经审核：提交后直接发布。</Typography.Text>}
      </div>
    </section>

    <Tabs
      activeKey={activeTab}
      onChange={switchTab}
      items={[
        {
          key: 'BROWSE',
          label: '浏览',
          children: visitedTabs.includes('BROWSE') ? <LibraryBrowse data={data} options={options} refreshToken={refreshToken} onOpen={openDetail} /> : null,
        },
        {
          key: 'MINE',
          label: '我的投稿',
          children: visitedTabs.includes('MINE') ? <MySubmissions data={data} options={options} refreshToken={refreshToken} onOpen={openDetail} onEdit={(id) => openEditor(id)} onCreate={() => openEditor()} /> : null,
        },
        ...(options.canReview ? [{
          key: 'REVIEW',
          label: '投稿审核',
          children: visitedTabs.includes('REVIEW') ? <LibraryReview data={data} options={options} onChanged={bumpRefresh} /> : null,
        }] : []),
      ]}
    />

    <Drawer
      open={!!detailId}
      onClose={closeDetail}
      rootClassName={`library-detail-drawer${videoStudyFullscreen ? ' library-video-study-drawer' : ''}`}
      width={videoStudyFullscreen ? '100vw' : 'min(86vw, 1360px)'}
      title="资料详情"
    >
      {detailId && <LibraryDetail
        resourceId={detailId}
        data={data}
        options={options}
        onEdit={(id) => openEditor(id)}
        onChanged={bumpRefresh}
        onLoaded={(resource) => {
          const isAdmin = data.user?.role === 'SUPER_ADMIN' || data.user?.role === 'ZHENYAN_ADMIN' || data.user?.role === 'YEMEI_ADMIN';
          setVideoStudyFullscreen(!isAdmin && resource.form === 'VIDEO');
        }}
        onDeleted={() => { closeDetail(); bumpRefresh(); }}
      />}
    </Drawer>

    {editor && <LibraryEditor
      data={data}
      options={options}
      resourceId={editor.resourceId}
      open
      onClose={() => setEditor(undefined)}
      onSaved={() => bumpRefresh()}
      onOpenDetail={(id) => { setEditor(undefined); openDetail(id); }}
    />}
  </div>;
}
