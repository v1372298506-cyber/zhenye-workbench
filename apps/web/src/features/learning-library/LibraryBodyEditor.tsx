import { useState } from 'react';
import { Button, DatePicker, Input, Select, Space } from 'antd';
import dayjs from 'dayjs';
import type { LibraryMediaItem } from '../../types';
import { beijingDate, type BodyBlock, type LibraryBody } from './library-body';
import { signedUrl } from './library-shared';

export function LibraryBodyEditor({ value, onChange, media, disabled }: { value: LibraryBody; onChange: (body: LibraryBody) => void; media: LibraryMediaItem[]; disabled: boolean }) {
  const [image, setImage] = useState<number>();
  const [cursor, setCursor] = useState<{ index: number; offset: number }>();
  const update = (index: number, block: BodyBlock) => onChange({ blocks: value.blocks.map((old, i) => i === index ? block : old) });
  const insertImage = () => {
    if (image === undefined) return;
    const block: BodyBlock = { type: 'image', mediaIndex: image, caption: '' };
    const current = cursor && value.blocks[cursor.index];
    if (cursor && current?.type === 'text') {
      const blocks = [...value.blocks];
      blocks.splice(cursor.index, 1, { type: 'text', text: current.text.slice(0, cursor.offset) }, block, { type: 'text', text: current.text.slice(cursor.offset) });
      onChange({ blocks });
    } else onChange({ blocks: [...value.blocks, block, { type: 'text', text: '' }] });
    setCursor(undefined);
  };
  const move = (index: number, direction: number) => {
    const blocks = [...value.blocks];
    [blocks[index], blocks[index + direction]] = [blocks[index + direction], blocks[index]];
    onChange({ blocks }); setCursor(undefined);
  };
  return <div id="library-editor-body" className="library-body-editor">
    <Space wrap className="library-body-toolbar">
      <Select aria-label="选择正文图片" placeholder="选择已上传图片" value={image} onChange={setImage} disabled={disabled} style={{ width: 170 }}
        options={media.filter(m => m.mimeType?.startsWith('image/') || (!m.mimeType && !m.url?.includes('.mp4'))).map(m => ({ value: m.index, label: '图片 ' + (m.index + 1) }))} />
      <Button disabled={disabled || image === undefined} onClick={insertImage}>插入图片</Button>
      <Button disabled={disabled} onClick={() => onChange({ blocks: [...value.blocks, { type: 'text', text: '' }] })}>添加段落</Button>
      <Button disabled={disabled} onClick={() => onChange({ blocks: [...value.blocks, { type: 'update', date: beijingDate(), text: '' }] })}>追加进展</Button>
    </Space>
    {value.blocks.map((block, index) => <section className="library-body-edit-block" key={index}>
      {block.type === 'image' ? <>
        <img alt={'正文图片 ' + (block.mediaIndex + 1)} src={signedUrl(media.find(m => m.index === block.mediaIndex)?.url)} />
        <Input aria-label="图片说明" value={block.caption} disabled={disabled} placeholder="图片说明（选填）" onChange={e => update(index, { ...block, caption: e.target.value })} />
      </> : <>
        {block.type === 'update' && <Space><strong>案例进展</strong><DatePicker allowClear={false} aria-label="进展日期" value={dayjs(block.date)} disabled={disabled}
          onChange={date => date && update(index, { ...block, date: date.format('YYYY-MM-DD') })} /></Space>}
        <Input.TextArea aria-label={block.type === 'update' ? '进展内容' : index === 0 ? '正文' : '正文段落'} autoSize={{ minRows: block.type === 'update' ? 3 : 5, maxRows: 24 }}
          disabled={disabled} value={block.text} placeholder={block.type === 'update' ? '补充进展、转化结果或新的复盘，原内容会保留。' : '分享做法、话术或复盘心得。可在光标处插入图片。'}
          onSelect={e => block.type === 'text' && setCursor({ index, offset: e.currentTarget.selectionStart })}
          onChange={e => update(index, { ...block, text: e.target.value })} />
      </>}
      <Space className="library-body-block-actions"><Button size="small" disabled={disabled || index === 0} onClick={() => move(index, -1)}>上移</Button>
        <Button size="small" disabled={disabled || index === value.blocks.length - 1} onClick={() => move(index, 1)}>下移</Button>
        <Button size="small" disabled={disabled} onClick={() => { onChange({ blocks: value.blocks.filter((_, i) => i !== index) }); setCursor(undefined); }}>移除段落</Button></Space>
    </section>)}
  </div>;
}
