import { afterEach, describe, expect, it } from 'vitest';
import { rmSync } from 'node:fs';
import { LocalLibraryStorage, buildObjectKey, objectKeyError, signLocalToken, verifyLocalToken } from './storage';

const root = `/tmp/workbench-learning-storage-${process.pid}`;
const storage = new LocalLibraryStorage(root);
const base = { brandScope: 'ZHENYAN', resourceId: 'r1', revisionId: 'v1', mimeType: 'image/jpeg', sizeBytes: 1024 };

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('object key 生成', () => {
  it('按品牌与稿件隔离，并带随机段防止枚举猜测', () => {
    const key = buildObjectKey({ ...base, kind: 'IMAGE' });
    expect(key.startsWith('learning-library/zhenyan/r1/v1/image/')).toBe(true);
    expect(key.endsWith('.jpg')).toBe(true);
    expect(buildObjectKey({ ...base, kind: 'IMAGE' })).not.toBe(key);
  });

  it('不同稿件的 key 不共享前缀，上传授权无法跨稿件', () => {
    const a = buildObjectKey({ ...base, kind: 'IMAGE' });
    const b = buildObjectKey({ ...base, resourceId: 'r2', kind: 'IMAGE' });
    expect(a.split('/').slice(0, 3).join('/')).not.toBe(b.split('/').slice(0, 3).join('/'));
  });

  it('拒绝越权与穿越路径的 key', () => {
    expect(objectKeyError('')).toBe('INVALID_OBJECT_KEY');
    expect(objectKeyError('/etc/passwd')).toBe('INVALID_OBJECT_KEY');
    expect(objectKeyError('learning-library/../../etc/passwd')).toBe('INVALID_OBJECT_KEY');
    expect(objectKeyError('learning-library/a\\b')).toBe('INVALID_OBJECT_KEY');
    expect(objectKeyError('other-bucket/a.jpg')).toBe('INVALID_OBJECT_KEY');
    expect(objectKeyError('learning-library/zhenyan/r1/v1/image/x.jpg')).toBeNull();
  });
});

describe('短期签名', () => {
  it('有效签名通过校验', () => {
    const expiresAt = Date.now() + 60_000;
    expect(verifyLocalToken('learning-library/a.jpg', expiresAt, signLocalToken('learning-library/a.jpg', expiresAt))).toBe(true);
  });

  it('签名只对单个对象生效，换 key 即失效', () => {
    const expiresAt = Date.now() + 60_000;
    const token = signLocalToken('learning-library/a.jpg', expiresAt);
    expect(verifyLocalToken('learning-library/b.jpg', expiresAt, token)).toBe(false);
  });

  it('过期签名失效', () => {
    const expiresAt = Date.now() - 1;
    expect(verifyLocalToken('learning-library/a.jpg', expiresAt, signLocalToken('learning-library/a.jpg', expiresAt))).toBe(false);
  });

  it('伪造或篡改的签名失效', () => {
    const expiresAt = Date.now() + 60_000;
    expect(verifyLocalToken('learning-library/a.jpg', expiresAt, 'deadbeef')).toBe(false);
    expect(verifyLocalToken('learning-library/a.jpg', expiresAt, '')).toBe(false);
  });
});

describe('本地适配器', () => {
  it('签发上传授权后对象尚未存在，核验返回不存在', async () => {
    const ticket = await storage.createUploadTicket({ ...base, kind: 'IMAGE' });
    expect(ticket.method).toBe('PUT');
    expect((await storage.verifyObject(ticket.objectKey)).exists).toBe(false);
  });

  it('写入后可核验出体积与类型，供完成提交时校验', async () => {
    const ticket = await storage.createUploadTicket({ ...base, kind: 'IMAGE' });
    storage.writeObject(ticket.objectKey, Buffer.from('hello'));
    const info = await storage.verifyObject(ticket.objectKey);
    expect(info).toEqual({ exists: true, sizeBytes: 5, mimeType: 'image/jpeg' });
  });

  it('读取地址带过期时间且可重复签发', async () => {
    const ticket = await storage.createUploadTicket({ ...base, kind: 'IMAGE' });
    const url = await storage.createReadUrl(ticket.objectKey);
    expect(url).toContain('expires=');
    expect(url).toContain('token=');
    expect(decodeURIComponent(url)).toContain(ticket.objectKey);
  });

  it('删除对象是幂等的，缺失不报错，便于清理孤儿草稿', async () => {
    await expect(storage.deleteObject('learning-library/missing/x.jpg')).resolves.toBeUndefined();
    const ticket = await storage.createUploadTicket({ ...base, kind: 'IMAGE' });
    storage.writeObject(ticket.objectKey, Buffer.from('x'));
    await storage.deleteObject(ticket.objectKey);
    expect((await storage.verifyObject(ticket.objectKey)).exists).toBe(false);
  });

  it('核验越权 key 时返回不存在，不抛异常泄露路径信息', async () => {
    expect((await storage.verifyObject('../../etc/passwd')).exists).toBe(false);
  });
});
