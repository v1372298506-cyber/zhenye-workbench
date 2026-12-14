import { useState } from 'react';
import { Alert, Button, Image } from 'antd';
import { LeftOutlined, RightOutlined, PlayCircleOutlined, ReloadOutlined } from '@ant-design/icons';
import type { LibraryMediaItem } from '../../types';
import { signedUrl } from './library-shared';
import { videoMedia } from './LibraryCover';

export function LibraryReaderMedia({ media, coverUrl, onReauthorize }: {
  media: LibraryMediaItem[];
  coverUrl: string | null;
  onReauthorize: () => void;
}) {
  // 封面是列表入口。正文有图片时不把封面再当正文插入一次。
  const entries = media.length ? media : coverUrl ? [{ index: 0, url: coverUrl, mimeType: 'image/*' }] : [];
  const [index, setIndex] = useState(0);
  const [failedUrl, setFailedUrl] = useState<string>();
  const [expanded, setExpanded] = useState(false);
  const current = entries[index] ?? entries[0];
  const url = signedUrl(current?.url);
  const video = current && videoMedia(current);
  const missing = !url || url === failedUrl;

  return <section className="library-note-gallery" aria-label="笔记图片与视频"
    onKeyDown={event => {
      if (expanded || event.target !== event.currentTarget) return;
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        setIndex(Math.max(0, Math.min(entries.length - 1, index + (event.key === 'ArrowLeft' ? -1 : 1))));
      }
    }} tabIndex={0}>
    <div className="library-note-stage">
      {missing ? <Alert showIcon type="warning" message="暂时无法读取媒体"
        description="请重新读取，或稍后重试。"
        action={<Button icon={<ReloadOutlined />} onClick={onReauthorize}>重新读取</Button>} />
        : video ? <video key={url} src={url} poster={signedUrl(coverUrl)} controls playsInline preload="metadata"
          onError={() => setFailedUrl(url)}>当前浏览器无法播放视频，请更换浏览器后重试。</video>
        : <Image key={url} src={url} alt={`正文图片 ${index + 1}`} onError={() => setFailedUrl(url)}
          preview={{ mask: '点击放大', onVisibleChange: setExpanded }} />}
    </div>
    {entries.length > 1 && <>
      <div className="library-note-pagination">
        <Button shape="circle" icon={<LeftOutlined />} aria-label="上一张" disabled={!index} onClick={() => setIndex(index - 1)} />
        <span aria-live="polite">{index + 1} / {entries.length}</span>
        <Button shape="circle" icon={<RightOutlined />} aria-label="下一张" disabled={index >= entries.length - 1} onClick={() => setIndex(index + 1)} />
      </div>
      <div className="library-note-thumbnails">
        {entries.map((entry, position) => <button type="button" key={entry.index} aria-label={`查看第 ${position + 1} 个媒体`}
          aria-pressed={position === index} onClick={() => setIndex(position)}>
          {videoMedia(entry) ? <PlayCircleOutlined /> : entry.url ? <img src={signedUrl(entry.url)} alt="" loading="lazy" /> : <ReloadOutlined />}
          <small>{position + 1}</small>
        </button>)}
      </div>
    </>}
  </section>;
}
