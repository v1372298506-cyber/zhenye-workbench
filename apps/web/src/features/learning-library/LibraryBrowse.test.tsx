// @vitest-environment jsdom
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {expect,it,vi} from 'vitest';
import {api} from '../../api';
import type {LibraryOptions} from '../../types';
import {LibraryBrowse} from './LibraryBrowse';

vi.mock('../../api',()=>({api:vi.fn(),apiUrl:(path:string)=>path}));
vi.mock('./LibraryCollections',()=>({LibraryCollections:()=>null}));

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
    expect(buttons.map(button=>button.textContent)).toEqual(['获客','派单与质量','转化']);
    expect(queriedCategories()).toEqual(['PRIVATE_MESSAGE','CONTENT_SHARING']);
    await act(async()=>buttons[1].click());
    expect(buttons[1].getAttribute('aria-pressed')).toBe('true');
    expect(queriedCategories()).toEqual(['DAILY_LEAD_TOP']);
    await act(async()=>buttons[2].click());
    expect(queriedCategories()).toEqual(['CONSULTATION_FEEDBACK']);
  }finally{
    await act(async()=>root.unmount());
    vi.unstubAllGlobals();
  }
});
