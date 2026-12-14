// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from '../../api';
import type { LibraryOptions, LibraryResourceDetail, User } from '../../types';
import { LibraryManageList } from './LibraryManageList';
import { LibraryReaderMedia } from './LibraryReaderMedia';
import { LibraryReview } from './LibraryReview';

vi.mock('../../api', () => ({ api: vi.fn(), apiUrl: (path: string) => path }));
vi.mock('./LibraryCover', () => ({ LibraryCover: () => <span />, videoMedia: (item: { mimeType: string }) => item.mimeType?.startsWith('video/') }));
vi.mock('./LibraryDetail', () => ({ LibraryDetail: () => <div>稿件预览</div> }));

const item: LibraryResourceDetail = {
  id: 'note', form: 'TEXT', category: 'CONTENT_SHARING', title: '选题复盘', summary: '复盘做法',
  tags: ['复盘'], status: 'PENDING_REVIEW', brandScope: 'SHARED', authorId: 'writer',
  updatedAt: '2026-12-14', publishedAt: null, statisticDate: null, reviewNote: null,
  hasCover: false, favorited: false, revisionVersion: 1, bodyUrl: '/body', coverUrl: null,
  isAuthor: false, canEdit: false, canReview: true, canArchive: true, canProposeShared: false,
  canPromoteShared: false, canHardDelete: false, sensitiveHints: [], media: [],
};
const options: LibraryOptions = {
  categories: [], forms: [], scopes: [], writableScopes: [], writableScope: null,
  choosesBrandScope: false, publishesDirectly: false, canReview: true, canManageCollections: false,
  limits: { maxImages: 12, maxImageBytes: 1e7, maxVideos: 1, maxVideoBytes: 1e8, maxTextChars: 50000 },
};
let host: HTMLDivElement, root: Root;
const data = { members: [{ id: 'writer', name: '作者小林' } as User], teams: [] };
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addListener: vi.fn(), removeListener: vi.fn() })));
  vi.mocked(api).mockReset();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

it('paginates and searches authorized resources by author without extra requests', async () => {
  const items = Array.from({ length: 14 }, (_, i) => ({ ...item, id: String(i), title: '笔记' + i, authorId: i === 13 ? 'writer' : 'other' }));
  await act(async () => root.render(<LibraryManageList items={items} data={data} onOpen={vi.fn()} actions={() => null} emptyText="没有稿件" />));
  expect(host.querySelectorAll('article')).toHaveLength(12);
  await act(async () => host.querySelector<HTMLElement>('.ant-pagination-item-2')!.click());
  expect(host.querySelectorAll('article')).toHaveLength(2);
  const input = host.querySelector<HTMLInputElement>('[aria-label="搜索稿件"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '作者小林');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(host.querySelectorAll('article')).toHaveLength(1);
  expect(host.textContent).toContain('笔记13');
  expect(api).not.toHaveBeenCalled();
});

it('changes the selected media and offers retry for unreadable media', async () => {
  const media = [{ index: 0, url: '/1.jpg', mimeType: 'image/jpeg' }, { index: 1, url: null, mimeType: null }];
  const retry = vi.fn();
  await act(async () => root.render(<LibraryReaderMedia media={media} coverUrl={null} onReauthorize={retry} />));
  expect(host.querySelector('.library-note-stage img')?.getAttribute('src')).toBe('/1.jpg');
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="下一张"]')!.click());
  expect(host.textContent).toContain('暂时无法读取媒体');
  await act(async () => Array.from(host.querySelectorAll('button')).find(button => button.textContent?.includes('重新读取'))!.click());
  expect(retry).toHaveBeenCalledOnce();
});

it('does not query the review queue for a viewer without review permission', async () => {
  await act(async () => root.render(<LibraryReview data={data} options={{ ...options, canReview: false }} onChanged={vi.fn()} />));
  expect(host.textContent).toContain('当前账号不是审核人');
  expect(api).not.toHaveBeenCalled();
});

it('blocks quick approval when refreshed detail no longer grants review permission', async () => {
  vi.mocked(api).mockImplementation(async path => path.includes('review-queue')
    ? { PENDING_REVIEW: [item], CHANGES_REQUESTED: [], PUBLISHED: [], ARCHIVED: [] }
    : { ...item, canReview: false });
  await act(async () => root.render(<LibraryReview data={data} options={options} onChanged={vi.fn()} />));
  await act(async () => Array.from(host.querySelectorAll('button')).find(button => button.textContent === '通过')!.click());
  expect(vi.mocked(api).mock.calls.every(([, init]) => !init?.method || init.method === 'GET')).toBe(true);
  expect(document.querySelector('.ant-modal')).toBeNull();
});
