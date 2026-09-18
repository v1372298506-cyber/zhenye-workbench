import { describe, expect, it } from 'vitest';
import { createLibraryStorage, storageMode } from './create-storage';
import { LocalLibraryStorage } from './storage';
import { OssLibraryStorage, ossConfigFromEnv } from './oss-storage';

/**
 * 测试里只用一眼可辨的假凭据。真实密钥不得进入代码库、测试输出或文档，
 * 生产环境由服务器 .env 注入，这里只验证读取与校验逻辑。
 */
const fakeCredentials = {
  OSS_REGION: 'oss-cn-test',
  OSS_BUCKET: 'test-bucket',
  OSS_ACCESS_KEY_ID: 'FAKE-KEY-ID-FOR-TEST',
  OSS_ACCESS_KEY_SECRET: 'FAKE-KEY-SECRET-FOR-TEST',
};

describe('存储模式解析', () => {
  it('默认本地，仅显式配置 oss 才切换', () => {
    expect(storageMode({})).toBe('local');
    expect(storageMode({ LEARNING_LIBRARY_STORAGE: 'oss' })).toBe('oss');
    expect(storageMode({ LEARNING_LIBRARY_STORAGE: 'OSS' })).toBe('oss');
    expect(storageMode({ LEARNING_LIBRARY_STORAGE: ' oss ' })).toBe('oss');
  });

  it('无法识别的值一律按本地处理，不会误判成对象存储', () => {
    expect(storageMode({ LEARNING_LIBRARY_STORAGE: 'aliyun' })).toBe('local');
    expect(storageMode({ LEARNING_LIBRARY_STORAGE: '' })).toBe('local');
  });
});

describe('OSS 配置读取', () => {
  it('四项齐全才返回配置', () => {
    const config = ossConfigFromEnv(fakeCredentials);
    expect(config).toMatchObject({ region: 'oss-cn-test', bucket: 'test-bucket' });
    expect(config?.secure).toBe(true);
  });

  it('缺任意一项都返回 null，不用默认值凑一个假配置', () => {
    for (const key of Object.keys(fakeCredentials)) {
      const partial: Record<string, string> = { ...fakeCredentials };
      delete partial[key];
      expect(ossConfigFromEnv(partial), `缺少 ${key} 时不应返回配置`).toBeNull();
    }
  });

  it('只有空白字符等同于未配置', () => {
    expect(ossConfigFromEnv({ ...fakeCredentials, OSS_BUCKET: '   ' })).toBeNull();
  });

  it('可选 endpoint 缺省不出现，显式关闭 https 才生效', () => {
    expect(ossConfigFromEnv(fakeCredentials)?.endpoint).toBeUndefined();
    expect(ossConfigFromEnv({ ...fakeCredentials, OSS_ENDPOINT: 'oss-cn-test.internal' })?.endpoint).toBe('oss-cn-test.internal');
    expect(ossConfigFromEnv({ ...fakeCredentials, OSS_SECURE: 'false' })?.secure).toBe(false);
  });
});

describe('存储实现选择', () => {
  it('未配置时使用本地实现', () => {
    expect(createLibraryStorage({})).toBeInstanceOf(LocalLibraryStorage);
  });

  it('配置为 oss 且凭据完整时使用 OSS 实现', () => {
    expect(createLibraryStorage({ ...fakeCredentials, LEARNING_LIBRARY_STORAGE: 'oss' })).toBeInstanceOf(OssLibraryStorage);
  });

  it('配置为 oss 但凭据不完整时直接报错，绝不静默回落本地磁盘', () => {
    // 静默回落会让生产环境以为内容进了对象存储、实际留在服务器上，
    // 而且界面上完全看不出来，等发现时已积累了大量不该留的文件。
    expect(() => createLibraryStorage({ LEARNING_LIBRARY_STORAGE: 'oss' })).toThrow('OSS_STORAGE_NOT_CONFIGURED');
    expect(() => createLibraryStorage({ ...fakeCredentials, OSS_ACCESS_KEY_SECRET: '', LEARNING_LIBRARY_STORAGE: 'oss' }))
      .toThrow('OSS_STORAGE_NOT_CONFIGURED');
  });

  it('报错信息里不含凭据内容', () => {
    try {
      createLibraryStorage({ LEARNING_LIBRARY_STORAGE: 'oss', OSS_ACCESS_KEY_SECRET: 'SHOULD-NOT-LEAK' });
      throw new Error('本应抛错');
    } catch (error) {
      expect((error as Error).message).toBe('OSS_STORAGE_NOT_CONFIGURED');
      expect((error as Error).message).not.toContain('SHOULD-NOT-LEAK');
    }
  });
});

describe('OSS 适配器的本地校验路径', () => {
  const storage = new OssLibraryStorage({
    region: fakeCredentials.OSS_REGION,
    bucket: fakeCredentials.OSS_BUCKET,
    accessKeyId: fakeCredentials.OSS_ACCESS_KEY_ID,
    accessKeySecret: fakeCredentials.OSS_ACCESS_KEY_SECRET,
    secure: true,
  });

  it('越权或穿越路径的 key 直接判定为不存在，不发网络请求', async () => {
    expect(await storage.verifyObject('../../etc/passwd')).toEqual({ exists: false, sizeBytes: 0, mimeType: null });
    expect(await storage.verifyObject('')).toEqual({ exists: false, sizeBytes: 0, mimeType: null });
  });

  it('非法 key 的删除是静默无操作，不抛异常', async () => {
    await expect(storage.deleteObject('other-bucket/a.jpg')).resolves.toBeUndefined();
  });
});
