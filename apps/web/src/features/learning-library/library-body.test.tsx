// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { beijingDate, bodyTextOf, parseLibraryBody, serializeLibraryBody, type LibraryBody } from './library-body';
import { LibraryBodyContent } from './LibraryBodyContent';
import { LibraryBodyEditor } from './LibraryBodyEditor';

it('preserves old plain text and version-one articles when opening and saving', () => {
  for (const raw of ['旧案例\n原文', JSON.stringify({ format: 'workbench-learning-library-body', version: 1, text: '旧案例\n原文' })]) {
    const body = parseLibraryBody(raw);
    expect(bodyTextOf(body)).toBe('旧案例\n原文');
    expect(parseLibraryBody(serializeLibraryBody(body))).toEqual(body);
  }
});
it('round trips interleaved content and dated updates without storing signed URLs', () => {
  const body: LibraryBody = { blocks: [{ type: 'text', text: '原案例' }, { type: 'image', mediaIndex: 3, caption: '效果截图' },
    { type: 'update', date: '2026-12-15', text: '补充转化结果' }] };
  expect(parseLibraryBody(serializeLibraryBody(body))).toEqual(body);
  expect(serializeLibraryBody(body)).not.toContain('http');
  for (const blocks of [[{ type: 'image', mediaIndex: -1, caption: '' }], [{ type: 'update', date: '2026-02-30', text: 'bad' }], [{ type: 'html', html: '<script/>' }]]) {
    expect(() => parseLibraryBody(JSON.stringify({ format: 'workbench-learning-library-body', version: 2, blocks }))).toThrow('BODY_INVALID');
  }
});
let host: HTMLDivElement, root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addListener: vi.fn(), removeListener: vi.fn() })));
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });
it('renders text, authorized image and dated progress in order, escaping body text', async () => {
  const retry = vi.fn();
  await act(async () => root.render(<LibraryBodyContent onReauthorize={retry}
    media={[{ index: 3, url: '/authorized.jpg', mimeType: 'image/jpeg' }]}
    body={{ blocks: [{ type: 'text', text: '<script>alert(1)</script>' }, { type: 'image', mediaIndex: 3, caption: '截图' },
      { type: 'update', date: '2026-12-15', text: '后续结果' }, { type: 'image', mediaIndex: 5, caption: '' }] }} />));
  expect(host.querySelector('script')).toBeNull();
  expect(host.querySelector('figure img')?.getAttribute('src')).toBe('/api/authorized.jpg');
  expect(host.querySelector('time')?.dateTime).toBe('2026-12-15');
  expect(host.textContent).toContain('正文图片暂不可读');
  await act(async () => Array.from(host.querySelectorAll('button')).find(b => b.textContent === '重新读取')!.click());
  expect(retry).toHaveBeenCalledOnce();
});
it('appends dated progress without overwriting the original case and preserves it after reorder', async () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-14T17:00:00Z'));
  expect(beijingDate()).toBe('2026-12-15');
  function Editor() {
    const [value, setValue] = useState<LibraryBody>({ blocks: [{ type: 'text', text: '原案例' }] });
    return <><LibraryBodyEditor value={value} onChange={setValue} media={[]} disabled={false} /><output>{serializeLibraryBody(value)}</output></>;
  }
  await act(async () => root.render(<Editor />));
  await act(async () => Array.from(host.querySelectorAll('button')).find(b => b.textContent === '追加进展')!.click());
  const body = parseLibraryBody(host.querySelector('output')!.textContent!);
  expect(body.blocks[0]).toEqual({ type: 'text', text: '原案例' });
  expect(body.blocks[1]).toEqual({ type: 'update', date: '2026-12-15', text: '' });
  expect(host.querySelectorAll('textarea')).toHaveLength(2);
  await act(async () => Array.from(host.querySelectorAll('button')).filter(b => b.textContent?.replace(/\s/g, '') === '上移')[1].click());
  expect(parseLibraryBody(host.querySelector('output')!.textContent!).blocks[1]).toEqual({ type: 'text', text: '原案例' });
});

it('inserts an uploaded image and keeps the original paragraphs editable', async () => {
  function Editor() {
    const [value, setValue] = useState<LibraryBody>({ blocks: [{ type: 'text', text: '案例背景' }] });
    return <><LibraryBodyEditor value={value} onChange={setValue} media={[{ index: 2, url: '/signed.jpg', mimeType: 'image/jpeg' }]} disabled={false} /><output>{serializeLibraryBody(value)}</output></>;
  }
  await act(async () => root.render(<Editor />));
  await act(async () => host.querySelector('.ant-select-selector')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
  await act(async () => document.querySelector<HTMLElement>('.ant-select-item-option')!.click());
  await act(async () => Array.from(host.querySelectorAll('button')).find(b => b.textContent === '插入图片')!.click());
  const body = parseLibraryBody(host.querySelector('output')!.textContent!);
  expect(body.blocks).toEqual([{ type: 'text', text: '案例背景' }, { type: 'image', mediaIndex: 2, caption: '' }, { type: 'text', text: '' }]);
  expect(host.querySelector('.library-body-edit-block img')?.getAttribute('src')).toBe('/api/signed.jpg');
});
