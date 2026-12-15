import { Alert, Button, Image } from 'antd';
import type { LibraryMediaItem } from '../../types';
import { signedUrl } from './library-shared';
import type { LibraryBody } from './library-body';

export function LibraryBodyContent({ body, media = [], onReauthorize }: { body: LibraryBody; media?: LibraryMediaItem[]; onReauthorize: () => void }) {
  return <div className="library-body-content"><Image.PreviewGroup>{body.blocks.map((block, index) => {
    if (block.type === 'text') return block.text && <p className="library-body-paragraph" key={index}>{block.text}</p>;
    if (block.type === 'update') return <section className="library-case-update" key={index}><h3><time dateTime={block.date}>{block.date}</time> · 案例进展</h3><p>{block.text}</p></section>;
    // Only resolve references through media authorized for this resource/revision.
    const item = media.find(item => item.index === block.mediaIndex);
    const image = item && (item.mimeType?.startsWith('image/') || (!item.mimeType && !item.url?.includes('.mp4')));
    return <figure className="library-body-figure" key={index}>{image && item.url
      ? <Image src={signedUrl(item.url)} alt={block.caption || '案例图片'} />
      : <Alert type="warning" message="正文图片暂不可读" action={<Button size="small" onClick={onReauthorize}>重新读取</Button>} />}
      {block.caption && <figcaption>{block.caption}</figcaption>}</figure>;
  })}</Image.PreviewGroup></div>;
}
