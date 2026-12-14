// @vitest-environment jsdom
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {expect,it,vi} from 'vitest';
import {api} from '../../api';
import type {LibraryOptions, LibraryResourceDetail} from '../../types';
import {LibraryNotePreview} from './LibraryNotePreview';
import {LibraryBrowse, LibraryCard} from './LibraryBrowse';

vi.mock('../../api',()=>({api:vi.fn(),apiUrl:(path:string)=>path}));

it('uses the three modules to fetch the matching resource categories',async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  vi.stubGlobal('matchMedia',vi.fn(()=>({matches:false,addListener:vi.fn(),removeListener:vi.fn()})));
  vi.mocked(api).mockResolvedValue({items:[],total:0});
  const options:LibraryOptions={
    categories:[
      {code:'PRIVATE_MESSAGE',label:'私信分享'},
      {code:'CONTENT_SHARING',label:'内容分享'},
      {code:'DAILY_LEAD_TOP',label:'每日客资 TOP 分享'},
      {code:'CONSULTATION_FEEDBACK',label:'咨询反馈总结分享'},
    ],
    forms:[],scopes:[],writableScopes:[],writableScope:null,choosesBrandScope:false,publishesDirectly:false,
    limits:{maxImages:0,maxImageBytes:0,maxVideos:0,maxVideoBytes:0,maxTextChars:0},
    canReview:false,canManageCollections:false,
  };
  const host=document.createElement('div');
  const root=createRoot(host);
  const queriedCategories=()=>{
    const [request]=vi.mocked(api).mock.lastCall!;
    return new URL(request,'http://localhost').searchParams.getAll('category');
  };
  try {
    await act(async()=>root.render(<LibraryBrowse data={{members:[],teams:[]}} options={options}
      refreshToken={0} onOpen={vi.fn()}/>));
    const buttons=Array.from(host.querySelectorAll<HTMLButtonElement>('nav button'));
    expect(buttons.map(button=>button.textContent?.trim())).toEqual(['合集','单篇资料','获客','派单与质量','转化']);
    expect(queriedCategories()).toEqual([]);
    await act(async()=>buttons[2].click());
    expect(queriedCategories()).toEqual(['PRIVATE_MESSAGE','CONTENT_SHARING']);
    await act(async()=>buttons[3].click());
    expect(buttons[3].getAttribute('aria-pressed')).toBe('true');
    expect(queriedCategories()).toEqual(['DAILY_LEAD_TOP']);
    await act(async()=>buttons[4].click());
    expect(queriedCategories()).toEqual(['CONSULTATION_FEEDBACK']);
  }finally{
    await act(async()=>root.unmount());
    vi.unstubAllGlobals();
  }
});

const note: LibraryResourceDetail = {
  id:'example',form:'IMAGE_TEXT',category:'CONTENT_SHARING',title:'选题复盘',summary:'从一个问题开始',
  tags:['复盘'],status:'PUBLISHED',brandScope:'SHARED',authorId:'author',updatedAt:'2026-12-14',
  publishedAt:null,statisticDate:null,reviewNote:null,hasCover:false,favorited:false,revisionVersion:1,
  bodyUrl:null,coverUrl:null,isAuthor:false,canEdit:false,canReview:false,canArchive:false,
  canProposeShared:false,canPromoteShared:false,canHardDelete:false,sensitiveHints:[],
  media:[{index:0,url:'/first.jpg',mimeType:'image/jpeg'},{index:1,url:'/second.jpg',mimeType:'image/jpeg'}],
};

it('uses the first image when no cover is set and keeps bookmarking separate from opening',async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  vi.mocked(api).mockResolvedValue(note);
  const host=document.createElement('div');
  const root=createRoot(host);
  const open=vi.fn(),favorite=vi.fn();
  try {
    await act(async()=>root.render(<LibraryCard item={note} author="作者" onOpen={open} onFavorite={favorite}/>));
    expect(host.querySelector('img')?.getAttribute('src')).toBe('/first.jpg');
    await act(async()=>host.querySelector<HTMLButtonElement>('.library-bookmark')!.click());
    expect(api).toHaveBeenLastCalledWith('/learning-library/resources/example/favorite',{method:'POST'});
    expect(favorite).toHaveBeenCalledWith(note.id,true);
    expect(open).not.toHaveBeenCalled();
    await act(async()=>host.querySelector<HTMLButtonElement>('.library-open')!.click());
    expect(open).toHaveBeenCalledWith(note.id);
  }finally{
    await act(async()=>root.unmount());
    vi.unstubAllGlobals();
  }
});

it('updates the preview before saving and switches between slides and the selected cover',async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  const host=document.createElement('div');
  document.body.append(host);
  const root=createRoot(host);
  const render=(body:string)=>root.render(<LibraryNotePreview {...note} author="作者" body={body}
    detail={{...note,coverUrl:'/cover.jpg'}} onRefresh={vi.fn()}/>);
  try {
    await act(async()=>render('初稿'));
    await act(async()=>host.querySelector<HTMLButtonElement>('[aria-label="下一张"]')!.click());
    await act(async()=>render('修改后'));
    expect(host.textContent).toContain('修改后');
    expect(host.querySelector('img')?.getAttribute('src')).toBe('/second.jpg');
    await act(async()=>host.querySelectorAll<HTMLInputElement>('input[type=radio]')[1].click());
    expect(host.querySelector('img')?.getAttribute('src')).toBe('/cover.jpg');
  }finally{
    await act(async()=>root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('shows collection cards first and fetches only the selected collection on entry', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  vi.stubGlobal('matchMedia',vi.fn(()=>({matches:false,addListener:vi.fn(),removeListener:vi.fn()})));
  const collection={id:'course',title:'沟通训练合集',description:'按顺序学习',brandScope:'SHARED',itemCount:8,coverUrl:null};
  vi.mocked(api).mockReset();
  vi.mocked(api).mockImplementation(async path => path === '/learning-library/collections'
    ? { items: [collection] } : { items: [{ ...note, form:'TEXT',hasCover:false }], total:1 });
  const options: LibraryOptions = {
    categories:[],forms:[],scopes:[],writableScopes:[],writableScope:null,choosesBrandScope:false,
    publishesDirectly:false,canReview:false,canManageCollections:false,
    limits:{maxImages:12,maxImageBytes:1e7,maxVideos:1,maxVideoBytes:1e8,maxTextChars:50000},
  };
  const host=document.createElement('div'),root=createRoot(host);
  try{
    await act(async()=>root.render(<LibraryBrowse data={{members:[],teams:[]}} options={options} refreshToken={0} onOpen={vi.fn()}/>));
    expect(host.querySelector('.library-collection-copy')?.textContent).toContain('沟通训练合集');
    expect(host.querySelectorAll('.library-card')).toHaveLength(0);
    expect(vi.mocked(api).mock.calls.map(([path])=>path)).toEqual(['/learning-library/collections']);
    await act(async()=>host.querySelector<HTMLButtonElement>('.library-collection-open')!.click());
    expect(vi.mocked(api).mock.lastCall?.[0]).toBe('/learning-library/resources?collectionId=course');
    expect(host.querySelector('h2')?.textContent).toBe('沟通训练合集');
    expect(host.querySelectorAll('.library-card')).toHaveLength(1);
    const calls=vi.mocked(api).mock.calls.length;
    await act(async()=>host.querySelector<HTMLButtonElement>('.library-collection-heading button')!.click());
    expect(host.querySelectorAll('.library-card')).toHaveLength(0);
    expect(vi.mocked(api).mock.calls).toHaveLength(calls);
  } finally {
    await act(async()=>root.unmount());
    vi.unstubAllGlobals();
  }
});
