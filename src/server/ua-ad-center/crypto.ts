/**
 * AI 投放中心凭证安全层：
 * - AES-256-GCM 静态加密落库（格式 `enc:v1:<ivHex>:<tagHex>:<cipherHex>`），防止数据库快照或日志泄露明文 Token/Secret；
 * - 向下 100% 兼容历史明文 JSON 读取，并在下次保存/同步时自动平滑升级为密文；
 * - 统一脱敏输出给前端，绝不透传明文密钥。
 */
import crypto from 'node:crypto';
import type { UaPlatform } from '../../shared/ua-ad-center';

export interface UaCredentialsPayload {
  client_id?: string;
  client_secret?: string;
  app_id?: string;
  app_secret?: string;
  access_token?: string;
  refresh_token?: string;
  user_action_set_id?: string;
  asset_id?: string;
  organization_id?: string;
  token_expires_at?: number;
}

const SECRET_KEYS = new Set(['client_secret', 'app_secret', 'access_token', 'refresh_token']);
const ENC_PREFIX = 'enc:v1:';

function collectCandidateSeeds(customSecret?: string): string[] {
  if (customSecret && customSecret.trim()) {
    return [customSecret.trim()];
  }
  const raw = [
    process.env.UA_CREDENTIALS_SECRET,
    process.env.STUDIO_VAULT_MASTER_KEY,
    process.env.GA_BASIC_AUTH_PASSWORD,
    process.env.GA_ACCESS_PASSWORD,
    process.env.MYSQL_PASSWORD,
    'gameos-ua-credentials-default-key-v1',
  ];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const s = String(item || '').trim();
    if (s && !seen.has(s)) {
      seen.add(s);
      out.push(s);
    }
  }
  return out;
}

function deriveAesKeyFromSeed(seed: string): Buffer {
  return crypto.createHash('sha256').update(`gameos:ua-creds:v1:${seed}`).digest();
}

function deriveAesKey(customSecret?: string): Buffer {
  const seeds = collectCandidateSeeds(customSecret);
  return deriveAesKeyFromSeed(seeds[0] || 'gameos-ua-credentials-default-key-v1');
}

export function isApprovalPinRequired(): boolean {
  return Boolean(String(process.env.UA_APPROVAL_PIN || '').trim());
}

export function verifyApprovalPin(inputPin?: string): boolean {
  const expected = String(process.env.UA_APPROVAL_PIN || '').trim();
  if (!expected) return true;
  const provided = String(inputPin || '').trim();
  if (!provided) return false;
  const a = crypto.createHash('sha256').update(expected).digest();
  const b = crypto.createHash('sha256').update(provided).digest();
  return crypto.timingSafeEqual(a, b);
}

export function encryptCredentialsPayload(
  creds: UaCredentialsPayload | null | undefined,
  customSecret?: string,
): string {
  const payload = creds && typeof creds === 'object' ? creds : {};
  const plain = JSON.stringify(payload);
  const key = deriveAesKey(customSecret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENC_PREFIX}${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptCredentialsPayloadWithMeta(
  raw: unknown,
  customSecret?: string,
): { payload: UaCredentialsPayload; usedFallbackKey: boolean } {
  if (!raw) return { payload: {}, usedFallbackKey: false };
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    return { payload: raw as UaCredentialsPayload, usedFallbackKey: true };
  }
  const str = String(raw).trim();
  if (!str) return { payload: {}, usedFallbackKey: false };

  if (str.startsWith(ENC_PREFIX)) {
    const parts = str.slice(ENC_PREFIX.length).split(':');
    if (parts.length !== 3) return { payload: {}, usedFallbackKey: false };
    const iv = Buffer.from(parts[0], 'hex');
    const tag = Buffer.from(parts[1], 'hex');
    const ciphertext = Buffer.from(parts[2], 'hex');
    const seeds = collectCandidateSeeds(customSecret);
    for (let i = 0; i < seeds.length; i += 1) {
      try {
        const key = deriveAesKeyFromSeed(seeds[i]);
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
        decipher.setAuthTag(tag);
        const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
        const parsed = JSON.parse(plain);
        return {
          payload: parsed && typeof parsed === 'object' ? (parsed as UaCredentialsPayload) : {},
          usedFallbackKey: i > 0,
        };
      } catch {
        // 尝试下一候选历史密钥以实现平滑密钥轮换
      }
    }
    return { payload: {}, usedFallbackKey: false };
  }

  try {
    const parsed = JSON.parse(str);
    return {
      payload: parsed && typeof parsed === 'object' ? (parsed as UaCredentialsPayload) : {},
      usedFallbackKey: true,
    };
  } catch {
    return { payload: {}, usedFallbackKey: false };
  }
}

export function decryptCredentialsPayload(
  raw: unknown,
  customSecret?: string,
): UaCredentialsPayload {
  return decryptCredentialsPayloadWithMeta(raw, customSecret).payload;
}

export function isEncryptedCredentialsBlob(raw: unknown): boolean {
  return typeof raw === 'string' && raw.trim().startsWith(ENC_PREFIX);
}

export function maskSecretValue(raw: string): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s.length <= 6) return '***';
  return `${s.slice(0, 3)}***${s.slice(-3)}`;
}

export function maskCredentialsForClient(
  creds: UaCredentialsPayload | null | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!creds || typeof creds !== 'object') return out;
  for (const [k, v] of Object.entries(creds)) {
    const str = String(v ?? '').trim();
    if (!str) continue;
    out[k] = SECRET_KEYS.has(k) ? maskSecretValue(str) : str;
  }
  return out;
}

export function hasLiveApiCredentials(
  platform: UaPlatform,
  creds: UaCredentialsPayload | null | undefined,
): boolean {
  if (!creds) return false;
  if (platform === 'tencent_ads') {
    return Boolean(creds.access_token && (creds.client_id || creds.user_action_set_id));
  }
  if (platform === 'ocean_engine') {
    return Boolean(creds.access_token && creds.app_id);
  }
  if (platform === 'wx_mp_boost') {
    return Boolean(creds.access_token);
  }
  return Boolean(creds.access_token);
}
