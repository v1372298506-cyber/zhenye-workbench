import { describe, expect, it, vi } from 'vitest';
import { api,apiUrl, isAbsoluteUrl,setAccessToken,setDepartmentTeam, uploadToTicket } from './api';

describe('在途 GET 隔离',()=>{
  it('不缓存完成结果，也不合并写入请求',async()=>{
    const fetchMock=vi.fn().mockResolvedValue({ok:true,status:200,json:async()=>({ok:true})});vi.stubGlobal('fetch',fetchMock);
    try{await Promise.all([api('/example'),api('/example')]);expect(fetchMock).toHaveBeenCalledTimes(1);await api('/example');expect(fetchMock).toHaveBeenCalledTimes(2);await Promise.all([api('/example',{method:'POST'}),api('/example',{method:'POST'})]);expect(fetchMock).toHaveBeenCalledTimes(4);}finally{vi.unstubAllGlobals();}
  });
  it('账号切换不会共用结果，延迟启动也保留调用时的身份',async()=>{
    const fetchMock=vi.fn().mockResolvedValue({ok:true,status:200,json:async()=>({ok:true})});vi.stubGlobal('fetch',fetchMock);
    try{setAccessToken(undefined);const anonymous=api('/identity');setAccessToken('test-account-a');const first=api('/identity');setAccessToken('test-account-b');const second=api('/identity');await Promise.all([anonymous,first,second]);expect(fetchMock).toHaveBeenCalledTimes(3);const headers=fetchMock.mock.calls.map(call=>call[1].headers.Authorization);expect(headers).toEqual([undefined,'Bearer test-account-a','Bearer test-account-b']);}finally{setAccessToken(undefined);vi.unstubAllGlobals();}
  });
  it('按小组隔离在途查询，授权撤回后重新读取个人工作台身份',async()=>{
    const fetchMock=vi.fn().mockResolvedValue({ok:true,status:200,json:async()=>({ok:true})});
    vi.stubGlobal('fetch',fetchMock);
    vi.stubGlobal('sessionStorage',{setItem:vi.fn(),removeItem:vi.fn()});
    try {
      setAccessToken('test-department-lead');
      setDepartmentTeam('team-a');const first=api('/members');
      setDepartmentTeam('team-b');const second=api('/members');
      await Promise.all([first,second]);
      expect(fetchMock.mock.calls.map(call=>call[1].headers['X-Workbench-Department-Team'])).toEqual(['team-a','team-b']);
      fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({error:'DEPARTMENT_TEAM_FORBIDDEN'}),{status:403}));
      await api('/me');
      expect(fetchMock.mock.calls.slice(-2).map(call=>call[1].headers['X-Workbench-Department-Team'])).toEqual(['team-b',undefined]);
    } finally {setAccessToken(undefined);vi.unstubAllGlobals();}
  });
});

describe('对象存储上传地址', () => {
  it('保留 OSS 的绝对签名地址，不能加上工作台 API 前缀', () => {
    const signed = 'https://private-bucket.oss-cn-example.aliyuncs.com/learning-library/a.mp4?signature=short-lived';
    expect(isAbsoluteUrl(signed)).toBe(true);
    expect(apiUrl(signed)).toBe(signed);
  });

  it('本地对象存储地址仍经由工作台 API', () => {
    expect(isAbsoluteUrl('/api/learning-library/local-objects?key=a')).toBe(false);
    expect(apiUrl('/api/learning-library/local-objects?key=a')).toBe('/api/learning-library/local-objects?key=a');
  });

  it('直传 OSS 时不附带工作台登录令牌', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
    vi.stubGlobal('fetch', fetchMock);
    try {
      await uploadToTicket({ uploadUrl: 'https://private-bucket.oss-cn-example.aliyuncs.com/object', headers: { 'Content-Type': 'video/mp4' } }, new File(['test'], 'clip.mp4', { type: 'video/mp4' }));
      expect(fetchMock).toHaveBeenCalledWith('https://private-bucket.oss-cn-example.aliyuncs.com/object', expect.objectContaining({
        method: 'PUT',
        headers: { 'Content-Type': 'video/mp4' },
      }));
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
