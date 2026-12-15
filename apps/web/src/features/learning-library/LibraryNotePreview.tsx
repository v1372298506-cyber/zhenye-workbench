import { LibraryBodyContent } from './LibraryBodyContent';
import type { LibraryBody } from './library-body';
import { useState } from 'react';
import { Button, Segmented } from 'antd';
import { LeftOutlined, RightOutlined } from '@ant-design/icons';
import type { LibraryCategory, LibraryForm, LibraryResourceDetail } from '../../types';
import { categoryLabels, signedUrl } from './library-shared';
import { NoteCover, noteCover, videoMedia } from './LibraryCover';

type PreviewProps = {
  author: string;
  detail?: LibraryResourceDetail;
  category: LibraryCategory;
  form: LibraryForm;
  title: string;
  summary: string;
  body: LibraryBody | string;
  tags: string[];
  onRefresh: () => void;
};

export function LibraryNotePreview({ author, detail, category, form, title, summary, body, tags, onRefresh }: PreviewProps) {
  const [mode, setMode] = useState('笔记预览');
  const [index, setIndex] = useState(0);
  const [failedUrl, setFailedUrl] = useState<string | null>();
  const media = detail?.media ?? [];
  const current = media[index];
  const cover = noteCover(detail);
  const displayCover = mode === '封面预览';
  const source = displayCover ? cover : current?.url;
  const failed = source ? source === failedUrl : !displayCover && !!current;
  const retry = <Button type="link" onClick={() => { setFailedUrl(undefined); onRefresh(); }}>重新读取媒体</Button>;

  return <aside aria-label="投稿实时预览" className="library-preview">
    <Segmented block value={mode} options={['笔记预览', '封面预览']} onChange={setMode} />
    <div className="library-phone">
      <div className="library-phone-screen" key={mode}>
        <div className="library-phone-author">
          <span className="library-author"><i>{author.slice(0, 1)}</i>{author}</span>
          <small>{categoryLabels[category]}</small>
        </div>
        {displayCover ? <div className="library-phone-cover">
          {failed ? retry : <NoteCover summary={summary} form={form} category={category} title={title} url={cover} onError={() => setFailedUrl(cover)} />}
        </div> : <>
          {current && <div className="library-slides">
            {failed ? retry : videoMedia(current)
              ? <video controls preload="metadata" src={signedUrl(source)} poster={signedUrl(cover)} onError={() => setFailedUrl(source)} />
              : <img src={signedUrl(source)} alt={`投稿图片 ${index + 1}`} onError={() => setFailedUrl(source)} />}
            {media.length > 1 && <div className="library-slide-nav">
              <Button size="small" type="text" icon={<LeftOutlined />} aria-label="上一张" disabled={!index} onClick={() => setIndex(index - 1)} />
              {index + 1} / {media.length}
              <Button size="small" type="text" icon={<RightOutlined />} aria-label="下一张" disabled={index >= media.length - 1} onClick={() => setIndex(index + 1)} />
            </div>}
          </div>}
          <div className="library-phone-text">
            <strong>{title || '在这里预览标题'}</strong>
            {summary && <p>{summary}</p>}
            <LibraryBodyContent body={typeof body === 'string' ? { blocks: [{ type: 'text', text: body }] } : body} media={media} onReauthorize={onRefresh} />
            <span>{tags.map(tag => '#' + tag).join('  ')}</span>
          </div>
        </>}
      </div>
    </div>
  </aside>;
}
