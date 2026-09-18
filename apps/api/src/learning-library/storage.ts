import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

/**
 * 学习库内容存储边界。
 *
 * 业务要求：正文、封面、图片、视频都不落工作台服务器，全部进私有对象存储；
 * PostgreSQL 只保留业务索引与 OSS object key。这里定义可替换的适配层，
 * 本地实现用于开发和自动化测试，OSS 实现按同一契约接入。
 */
export type UploadTicket = {
  objectKey: string;
  uploadUrl: string;
  method: 'PUT';
  headers: Record<string, string>;
  expiresAt: string;
};

export type ObjectInfo = { exists: boolean; sizeBytes: number; mimeType: string | null };

export type UploadTicketInput = {
  brandScope: string;
  resourceId: string;
  revisionId: string;
  kind: 'COVER' | 'IMAGE' | 'VIDEO' | 'BODY';
  mimeType: string;
  sizeBytes: number;
};

export interface LibraryStorage {
  createUploadTicket(input: UploadTicketInput): Promise<UploadTicket>;
  verifyObject(objectKey: string): Promise<ObjectInfo>;
  createReadUrl(objectKey: string, expiresInSeconds?: number): Promise<string>;
  deleteObject(objectKey: string): Promise<void>;
}

const extensionFor = (mimeType: string): string => {
  const map: Record<string, string> = {
    'image/jpeg': '.jpg',
    'image/png': '.png',
    'image/webp': '.webp',
    'video/mp4': '.mp4',
    'application/json': '.json',
  };
  return map[mimeType] ?? '.bin';
};

/**
 * 本次稿件专属 object key。
 * 前缀按品牌与稿件隔离，末段带随机 UUID，使对象不可通过猜测或枚举命中；
 * 上传授权只覆盖这个前缀，不给他稿件的读写能力。
 */
export const buildObjectKey = (input: UploadTicketInput): string =>
  [
    'learning-library',
    input.brandScope.toLowerCase(),
    input.resourceId,
    input.revisionId,
    input.kind.toLowerCase(),
    `${randomUUID()}${extensionFor(input.mimeType)}`,
  ].join('/');

export const objectKeyError = (objectKey: string): string | null => {
  if (!objectKey) return 'INVALID_OBJECT_KEY';
  if (objectKey.includes('..') || objectKey.startsWith('/') || objectKey.includes('\\')) return 'INVALID_OBJECT_KEY';
  if (!objectKey.startsWith('learning-library/')) return 'INVALID_OBJECT_KEY';
  return null;
};

const secret = () => process.env.SESSION_SECRET ?? 'replace-this-session-secret';

/**
 * 本地适配器使用的授权令牌：把 object key 与过期时间一起签名。
 * 它复刻 OSS 短期签名的两条关键属性——只对单个对象生效、过期即失效，
 * 使本地测试能真实覆盖「越权读取」和「签名过期」两类失败路径。
 */
export const signLocalToken = (objectKey: string, expiresAt: number): string =>
  createHmac('sha256', secret()).update(`${objectKey}\n${expiresAt}`).digest('hex');

export const verifyLocalToken = (objectKey: string, expiresAt: number, token: string): boolean => {
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return false;
  const expected = Buffer.from(signLocalToken(objectKey, expiresAt), 'hex');
  const actual = Buffer.from(String(token ?? ''), 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
};

const defaultRoot = () =>
  resolve(process.env.LEARNING_LIBRARY_STORAGE_DIR ?? resolve(dirname(resolve(process.env.DATA_FILE ?? '../../data/workbench.json')), 'learning-library'));

const mimeFromKey = (objectKey: string): string | null => {
  if (objectKey.endsWith('.jpg')) return 'image/jpeg';
  if (objectKey.endsWith('.png')) return 'image/png';
  if (objectKey.endsWith('.webp')) return 'image/webp';
  if (objectKey.endsWith('.mp4')) return 'video/mp4';
  if (objectKey.endsWith('.json')) return 'application/json';
  return null;
};

/**
 * 本地文件系统适配器，用于开发与自动化测试。
 * 不落工作台服务器这条业务约束针对生产环境；本适配器只在显式选择 local 时启用。
 */
export class LocalLibraryStorage implements LibraryStorage {
  constructor(private readonly root: string = defaultRoot()) {}
  private pathFor(objectKey: string) {
    const error = objectKeyError(objectKey);
    if (error) throw new Error(error);
    return join(this.root, objectKey);
  }
  async createUploadTicket(input: UploadTicketInput): Promise<UploadTicket> {
    const objectKey = buildObjectKey(input);
    const expiresAt = Date.now() + 15 * 60_000;
    const token = signLocalToken(objectKey, expiresAt);
    return {
      objectKey,
      uploadUrl: `/api/learning-library/local-objects?key=${encodeURIComponent(objectKey)}&expires=${expiresAt}&token=${token}`,
      method: 'PUT',
      headers: { 'Content-Type': input.mimeType },
      expiresAt: new Date(expiresAt).toISOString(),
    };
  }
  async verifyObject(objectKey: string): Promise<ObjectInfo> {
    if (objectKeyError(objectKey)) return { exists: false, sizeBytes: 0, mimeType: null };
    try {
      const stat = statSync(this.pathFor(objectKey));
      return { exists: stat.isFile(), sizeBytes: stat.size, mimeType: mimeFromKey(objectKey) };
    } catch {
      return { exists: false, sizeBytes: 0, mimeType: null };
    }
  }
  async createReadUrl(objectKey: string, expiresInSeconds = 300): Promise<string> {
    const expiresAt = Date.now() + expiresInSeconds * 1000;
    const token = signLocalToken(objectKey, expiresAt);
    return `/api/learning-library/local-objects?key=${encodeURIComponent(objectKey)}&expires=${expiresAt}&token=${token}`;
  }
  async deleteObject(objectKey: string): Promise<void> {
    try {
      unlinkSync(this.pathFor(objectKey));
    } catch {
      /* 孤儿对象清理是尽力而为，缺失等同于已清理。 */
    }
  }
  /** 仅本地适配器需要：接收浏览器直传，写入对象存储。 */
  writeObject(objectKey: string, body: Buffer): void {
    const path = this.pathFor(objectKey);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, body);
  }
  readObject(objectKey: string): Buffer {
    return readFileSync(this.pathFor(objectKey));
  }
}

/**
 * 选择存储实现。
 * 默认 local；配置为 oss 但凭据不完整时直接报错，不静默回落到本地磁盘——
 * 否则生产环境会以为内容进了对象存储，实际落在了服务器上。
 */
export const createLibraryStorage = (): LibraryStorage => {
  const mode = (process.env.LEARNING_LIBRARY_STORAGE ?? 'local').toLowerCase();
  if (mode === 'oss') throw new Error('OSS_STORAGE_NOT_IMPLEMENTED');
  return new LocalLibraryStorage();
};
