import { describe, expect, it, vi } from 'vitest';
import { apiUrl, isAbsoluteUrl, uploadToTicket } from './api';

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
