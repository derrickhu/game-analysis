/**
 * 统一账号与密钥中心 AES-256-GCM 静态加密层。
 * 密文格式：`enc:v2:<ivHex>:<authTagHex>:<cipherHex>`。
 */
import crypto from 'node:crypto';
import { maskGenericSecret } from '../../shared/accounts-vault';

const ENC_V2_PREFIX = 'enc:v2:';

function deriveVaultKey(customSecret?: string): Buffer {
  const seed =
    String(
      customSecret ||
        process.env.STUDIO_VAULT_MASTER_KEY ||
        process.env.UA_CREDENTIALS_SECRET ||
        process.env.GA_BASIC_AUTH_PASSWORD ||
        process.env.GA_ACCESS_PASSWORD ||
        process.env.MYSQL_PASSWORD ||
        'gameos-studio-vault-default-key-v1',
    ).trim() || 'gameos-studio-vault-default-key-v1';
  return crypto.createHash('sha256').update(`gameos:studio-vault:v2:${seed}`).digest();
}

export function encryptVaultSecretsMap(
  secrets: Record<string, string> | null | undefined,
  customSecret?: string,
): string {
  const clean: Record<string, string> = {};
  if (secrets && typeof secrets === 'object') {
    for (const [k, v] of Object.entries(secrets)) {
      const key = String(k || '').trim().slice(0, 64);
      const val = String(v ?? '').trim();
      if (key && val) clean[key] = val;
    }
  }
  const key = deriveVaultKey(customSecret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(clean), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENC_V2_PREFIX}${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptVaultSecretsMap(
  raw: unknown,
  customSecret?: string,
): Record<string, string> {
  if (!raw) return {};
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof v === 'string' && v.trim()) out[k] = v.trim();
    }
    return out;
  }
  const str = String(raw).trim();
  if (!str) return {};
  if (str.startsWith(ENC_V2_PREFIX)) {
    const parts = str.slice(ENC_V2_PREFIX.length).split(':');
    if (parts.length !== 3) return {};
    try {
      const [ivHex, tagHex, dataHex] = parts;
      const key = deriveVaultKey(customSecret);
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
      decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
      const plain = Buffer.concat([
        decipher.update(Buffer.from(dataHex, 'hex')),
        decipher.final(),
      ]).toString('utf8');
      const parsed = JSON.parse(plain) as Record<string, unknown>;
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed || {})) {
        if (typeof v === 'string' && v.trim()) out[k] = v.trim();
      }
      return out;
    } catch {
      return {};
    }
  }
  try {
    const parsed = JSON.parse(str) as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed || {})) {
      if (typeof v === 'string' && v.trim()) out[k] = v.trim();
    }
    return out;
  } catch {
    return {};
  }
}

export function maskVaultSecretsMap(secrets: Record<string, string>): Record<string, string> {
  const masked: Record<string, string> = {};
  for (const [k, v] of Object.entries(secrets || {})) {
    if (!v) continue;
    masked[k] = maskGenericSecret(v);
  }
  return masked;
}
