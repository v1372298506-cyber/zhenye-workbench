import { LocalLibraryStorage } from './storage';
import type { LibraryStorage } from './storage';
import { OssLibraryStorage, ossConfigFromEnv } from './oss-storage';

export type StorageMode = 'local' | 'oss';

export const storageMode = (env: Record<string, string | undefined> = process.env): StorageMode =>
  String(env.LEARNING_LIBRARY_STORAGE ?? 'local').trim().toLowerCase() === 'oss' ? 'oss' : 'local';

/**
 * 选择存储实现。
 *
 * 默认 local，仅用于开发与自动化测试——内容会落在服务器磁盘上，不符合
 * 「内容不落工作台服务器」这条业务要求。
 *
 * 配置为 oss 但凭据不完整时**直接抛错**，绝不静默回落到本地磁盘：
 * 否则生产环境会以为内容进了对象存储、实际却留在服务器上，
 * 而这种错误在界面上完全看不出来，等发现时已积累了大量不该留的文件。
 */
export const createLibraryStorage = (env: Record<string, string | undefined> = process.env): LibraryStorage => {
  if (storageMode(env) === 'local') return new LocalLibraryStorage();
  const config = ossConfigFromEnv(env);
  if (!config) throw new Error('OSS_STORAGE_NOT_CONFIGURED');
  return new OssLibraryStorage(config);
};
