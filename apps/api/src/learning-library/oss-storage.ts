import OSS from 'ali-oss';
import { buildObjectKey, objectKeyError } from './storage';
import type { LibraryStorage, ObjectInfo, UploadTicket, UploadTicketInput } from './storage';

/**
 * 私有阿里云 OSS 适配器。
 *
 * 凭据只允许经服务器环境变量注入：长期 AccessKey、STS 主凭据不得出现在浏览器、
 * 代码库、日志、测试输出或任何文档里。这里只读取，绝不记录、绝不回传。
 *
 * 授权模型用「服务端签发的单对象短期地址」而不是把 STS 交给浏览器：
 * 上传授权只覆盖一个 object key，浏览器即使被篡改也拿不到列举、读取或覆盖
 * 其他稿件对象的能力，这正好满足「上传授权只给本次草稿前缀的最小权限」。
 */
export type OssConfig = {
  region: string;
  bucket: string;
  accessKeyId: string;
  accessKeySecret: string;
  endpoint?: string;
  secure: boolean;
};

/** 上传授权有效期。够慢网络下的手机端传完一张图，又不至于长时间留口子。 */
const uploadExpiresSeconds = 15 * 60;
/**
 * 视频会按 Range 分段读取；5 分钟签名会让正在播放的长课在中段下一次取片段时变成
 * 403，浏览器随后从头回退。读取地址只针对一个不可枚举的对象，且不落库，故延长到
 * 一个学习时段，避免播放和拖动进度条被中断。
 */
const readExpiresSeconds = 3 * 60 * 60;

/**
 * 从环境变量读取配置。缺任意一项就返回 null，由调用方决定是报错还是回落，
 * 绝不在这里给出带默认值的假配置——那会让生产以为自己接上了对象存储。
 */
export const ossConfigFromEnv = (env: Record<string, string | undefined> = process.env): OssConfig | null => {
  const region = String(env.OSS_REGION ?? '').trim();
  const bucket = String(env.OSS_BUCKET ?? '').trim();
  const accessKeyId = String(env.OSS_ACCESS_KEY_ID ?? '').trim();
  const accessKeySecret = String(env.OSS_ACCESS_KEY_SECRET ?? '').trim();
  if (!region || !bucket || !accessKeyId || !accessKeySecret) return null;
  const endpoint = String(env.OSS_ENDPOINT ?? '').trim();
  return { region, bucket, accessKeyId, accessKeySecret, endpoint: endpoint || undefined, secure: env.OSS_SECURE !== 'false' };
};

export class OssLibraryStorage implements LibraryStorage {
  private readonly client: OSS;
  constructor(config: OssConfig) {
    this.client = new OSS({
      region: config.region,
      bucket: config.bucket,
      accessKeyId: config.accessKeyId,
      accessKeySecret: config.accessKeySecret,
      ...(config.endpoint ? { endpoint: config.endpoint } : {}),
      secure: config.secure,
    });
  }

  async createUploadTicket(input: UploadTicketInput): Promise<UploadTicket> {
    const objectKey = buildObjectKey(input);
    // Content-Type 必须进签名，浏览器直传时要带一模一样的值，否则 OSS 拒签。
    const uploadUrl = this.client.signatureUrl(objectKey, {
      method: 'PUT',
      expires: uploadExpiresSeconds,
      'Content-Type': input.mimeType,
    });
    return {
      objectKey,
      uploadUrl,
      method: 'PUT',
      headers: { 'Content-Type': input.mimeType },
      expiresAt: new Date(Date.now() + uploadExpiresSeconds * 1000).toISOString(),
    };
  }

  async verifyObject(objectKey: string): Promise<ObjectInfo> {
    if (objectKeyError(objectKey)) return { exists: false, sizeBytes: 0, mimeType: null };
    try {
      const result = await this.client.head(objectKey);
      const headers = (result?.res?.headers ?? {}) as Record<string, string>;
      const sizeBytes = Number(headers['content-length'] ?? 0);
      return { exists: true, sizeBytes: Number.isFinite(sizeBytes) ? sizeBytes : 0, mimeType: headers['content-type'] ?? null };
    } catch {
      // 对象不存在与网络异常一律按「未完成」处理：不能凭异常类型就认定上传成功。
      return { exists: false, sizeBytes: 0, mimeType: null };
    }
  }

  async createReadUrl(objectKey: string, expiresInSeconds = readExpiresSeconds): Promise<string> {
    return this.client.signatureUrl(objectKey, { expires: expiresInSeconds });
  }

  async deleteObject(objectKey: string): Promise<void> {
    if (objectKeyError(objectKey)) return;
    try {
      await this.client.delete(objectKey);
    } catch {
      // 孤儿对象清理是尽力而为，缺失等同于已清理，不阻断业务。
    }
  }
}
