import { useEffect, useRef, useState } from 'react';
import { PlayCircleFilled } from '@ant-design/icons';
import { api } from '../../api';
import type { LibraryCategory, LibraryForm, LibraryMediaItem, LibraryResource, LibraryResourceDetail } from '../../types';
import { categoryLabels, signedUrl } from './library-shared';

export const videoMedia = (media: LibraryMediaItem) =>
  media.mimeType?.startsWith('video/') || !!media.url?.includes('.mp4');

export function noteCover(detail?: LibraryResourceDetail) {
  if (detail?.coverUrl || detail?.form !== 'IMAGE_TEXT') return detail?.coverUrl;
  return detail.media.find(entry => entry.url && !videoMedia(entry))?.url;
}

type CoverProps = { summary: string; title: string; category: LibraryCategory; form: LibraryForm; url?: string | null; onError?: () => void };

export function NoteCover({ summary, title, category, form, url, onError }: CoverProps) {
  return <><span className="library-cover" data-category={category}>
    {url ? <img src={signedUrl(url)} alt="" loading="lazy" onError={onError} /> :
      <span className="library-poster">
        <span>{categoryLabels[category]}</span>
        <strong>{title.trim() || '未命名资料'}</strong>
      </span>}
    {form === 'VIDEO' && <PlayCircleFilled className="library-video-badge" aria-label="视频" />}
  </span>
    <strong>{(!url && summary.trim()) || title.trim() || '未命名资料'}</strong>
  </>;
}

// 私有媒体仅在接近视口时申请，签名随卡片卸载释放，不跨账号或版本复用。
export function LibraryCover({ item }: { item: LibraryResource }) {
  const holder = useRef<HTMLSpanElement>(null);
  const [url, setUrl] = useState<string | null>();
  const [attempt, setAttempt] = useState(0);
  const needsImage = item.hasCover || item.form === 'IMAGE_TEXT';
  useEffect(() => {
    if (!needsImage || !holder.current) return;
    let cancelled = false;
    const read = () => {
      api<LibraryResourceDetail>(`/learning-library/resources/${item.id}`)
        .then(detail => { if (!cancelled) setUrl(noteCover(detail) ?? null); })
        .catch(() => { if (!cancelled) setUrl(null); });
    };
    if (typeof IntersectionObserver === 'undefined') {
      read();
      return () => { cancelled = true; };
    }
    const observer = new IntersectionObserver(entries => {
      if (cancelled || !entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      read();
    }, { rootMargin: '240px' });
    observer.observe(holder.current);
    return () => { cancelled = true; observer.disconnect(); };
  }, [needsImage, item.id, attempt]);

  return <span ref={holder} className="library-cover-slot">
    <NoteCover {...item} url={url} onError={() => {
      setUrl(null);
      if (!attempt) setAttempt(1);
    }} />
  </span>;
}
