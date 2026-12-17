/**
 * 统一账号与密钥中心 AES-256-GCM 静态加密层。
 * 密文格式：`enc:v2:<ivHex>:<authTagHex>:<cipherHex>`。
 */
import crypto from 'node:crypto';
import { maskGenericSecret } from '../../shared/accounts-vault';

const ENC_V2_PREFIX = 'enc:v2:';

function collectVaultSeeds(customSecret?: string): string[] {
  if (customSecret && customSecret.trim()) {
    return [customSecret.trim()];
  }
  const raw = [
    process.env.STUDIO_VAULT_MASTER_KEY,
    process.env.UA_CREDENTIALS_SECRET,
    process.env.GA_BASIC_AUTH_PASSWORD,
    process.env.GA_ACCESS_PASSWORD,
    process.env.MYSQL_PASSWORD,
    'gameos-studio-vault-default-key-v1',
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

function deriveVaultKeyFromSeed(seed: string): Buffer {
  return crypto.createHash('sha256').update(`gameos:studio-vault:v2:${seed}`).digest();
}

function deriveVaultKey(customSecret?: string): Buffer {
  const seeds = collectVaultSeeds(customSecret);
  return deriveVaultKeyFromSeed(seeds[0] || 'gameos-studio-vault-default-key-v1');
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

export function decryptVaultSecretsMapWithMeta(
  raw: unknown,
  customSecret?: string,
): { secrets: Record<string, string>; usedFallbackKey: boolean } {
  if (!raw) return { secrets: {}, usedFallbackKey: false };
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof v === 'string' && v.trim()) out[k] = v.trim();
    }
    return { secrets: out, usedFallbackKey: true };
  }
  const str = String(raw).trim();
  if (!str) return { secrets: {}, usedFallbackKey: false };
  if (str.startsWith(ENC_V2_PREFIX)) {
    const parts = str.slice(ENC_V2_PREFIX.length).split(':');
    if (parts.length !== 3) return { secrets: {}, usedFallbackKey: false };
    const [ivHex, tagHex, dataHex] = parts;
    const iv = Buffer.from(ivHex, 'hex');
    const tag = Buffer.from(tagHex, 'hex');
    const data = Buffer.from(dataHex, 'hex');
    const seeds = collectVaultSeeds(customSecret);
    for (let i = 0; i < seeds.length; i += 1) {
      try {
        const key = deriveVaultKeyFromSeed(seeds[i]);
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
        decipher.setAuthTag(tag);
        const plain = Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
        const parsed = JSON.parse(plain) as Record<string, unknown>;
        const out: Record<string, string> = {};
        for (const [k, v] of Object.entries(parsed || {})) {
          if (typeof v === 'string' && v.trim()) out[k] = v.trim();
        }
        return { secrets: out, usedFallbackKey: i > 0 };
      } catch {
        // 尝试候选历史密钥，平滑兼容主密钥轮换
      }
    }
    return { secrets: {}, usedFallbackKey: false };
  }
  try {
    const parsed = JSON.parse(str) as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed || {})) {
      if (typeof v === 'string' && v.trim()) out[k] = v.trim();
    }
    return { secrets: out, usedFallbackKey: true };
  } catch {
    return { secrets: {}, usedFallbackKey: false };
  }
}

export function decryptVaultSecretsMap(
  raw: unknown,
  customSecret?: string,
): Record<string, string> {
  return decryptVaultSecretsMapWithMeta(raw, customSecret).secrets;
}

export function maskVaultSecretsMap(secrets: Record<string, string>): Record<string, string> {
  const masked: Record<string, string> = {};
  for (const [k, v] of Object.entries(secrets || {})) {
    if (!v) continue;
    masked[k] = maskGenericSecret(v);
  }
  return masked;
}
