import { useCallback, useEffect, useState } from 'react';
import { Button, Card, Drawer, Space, Tabs, Tooltip, message } from 'antd';
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { api } from '../../api';
import type { LibraryOptions } from '../../types';
import { FeedbackState } from '../../shared/components/FeedbackState';
import { LibraryBrowse } from './LibraryBrowse';
import { LibraryDetail } from './LibraryDetail';
import { LibraryEditor } from './LibraryEditor';
import { LibraryReview } from './LibraryReview';
import { libraryErrorText, type LibraryWorkspaceData } from './library-shared';
import { LibrarySubmissions } from './LibrarySubmissions';
import './learning-library.css';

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
    <Tabs
      className="library-sections"
      tabBarExtraContent={<Space size={8}>
        {activeTab !== 'REVIEW' && <Button type="text" shape="circle" aria-label="刷新学习库" icon={<ReloadOutlined />} onClick={bumpRefresh} />}
        <Tooltip title={!options.writableScopes.length ? '没有可投稿范围，请联系管理员核对团队归属' : undefined}>
          <Button type="primary" shape="round" disabled={!options.writableScopes.length}
            icon={<PlusOutlined />} onClick={() => openEditor()}>新建投稿</Button>
        </Tooltip>
      </Space>}
      activeKey={activeTab}
      onChange={switchTab}
      items={[
        {
          key: 'BROWSE',
          label: '发现',
          children: visitedTabs.includes('BROWSE') ? <LibraryBrowse data={data} options={options} refreshToken={refreshToken} onOpen={openDetail} /> : null,
        },
        {
          key: 'MINE',
          label: '我的投稿',
          children: visitedTabs.includes('MINE') ? <LibrarySubmissions data={data} options={options} refreshToken={refreshToken} onOpen={openDetail} onEdit={(id) => openEditor(id)} onCreate={() => openEditor()} /> : null,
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
      width={videoStudyFullscreen ? '100vw' : 'min(96vw, 1280px)'}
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
