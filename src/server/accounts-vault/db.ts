/**
 * GameOS 统一账号与授权密钥中心（Accounts & Credentials Vault）存储与聚合服务。
 *
 * 3 张核心安全表：
 *   1) `studio_credential_vault`    全工作室第三方开放平台/AI/云 API 密钥托管（AES-256-GCM）
 *   2) `studio_company_entities`    企业主体营业执照、对公账户与开放平台主体映射档案
 *   3) `studio_vault_audit_logs`    不可篡改密钥与主体安全操作审计日志
 */
import type mysql from 'mysql2/promise';
import { ALL_GAMES } from '../../shared/games';
import {
  maskBankAccount,
  maskGenericSecret,
  maskIdCardNumber,
  type AccountsVaultOverviewResponse,
  type StudioCompanyEntityRecord,
  type VaultAuditLogRecord,
  type VaultCredentialCategory,
  type VaultCredentialRecord,
  type VaultCredentialStatus,
} from '../../shared/accounts-vault';
import { getMysqlPool, isMysqlMode } from '../db';
import { listTencentOperatorSessions, listUaAuditLogs, ensureUaAdCenterTables } from '../ua-ad-center';
import { listWxChannelsAccounts, ensureWxChannelsTables } from '../wx-channels-db';
import { mapAccountRow } from '../ua-ad-center/schema';
import {
  decryptVaultSecretsMap,
  decryptVaultSecretsMapWithMeta,
  encryptVaultSecretsMap,
  maskVaultSecretsMap,
} from './crypto';

const VALID_CATEGORIES = new Set<VaultCredentialCategory>([
  'ad_platform',
  'minigame_open',
  'publisher_api',
  'ai_media',
  'cloud_infra',
  'other',
]);
const VALID_STATUSES = new Set<VaultCredentialStatus>(['active', 'expiring_soon', 'disabled']);

let vaultReady = false;

function cleanStr(v: unknown, maxLen = 255): string {
  return String(v ?? '').trim().slice(0, maxLen);
}

export async function ensureAccountsVaultTables(): Promise<void> {
  if (vaultReady || !isMysqlMode()) return;
  const pool = await getMysqlPool();

  await pool.query(`
    CREATE TABLE IF NOT EXISTS studio_credential_vault (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      category VARCHAR(32) NOT NULL DEFAULT 'other',
      provider_key VARCHAR(64) NOT NULL,
      display_name VARCHAR(128) NOT NULL,
      environment VARCHAR(16) NOT NULL DEFAULT 'production',
      owner_entity VARCHAR(128) NOT NULL DEFAULT '深圳幸运呱科技有限公司',
      public_identifier VARCHAR(191) NOT NULL DEFAULT '',
      callback_url VARCHAR(512) NOT NULL DEFAULT '',
      scopes_summary VARCHAR(512) NOT NULL DEFAULT '',
      secrets_encrypted MEDIUMTEXT NULL,
      status VARCHAR(24) NOT NULL DEFAULT 'active',
      expires_at BIGINT NULL,
      last_rotated_at BIGINT NULL,
      notes VARCHAR(1000) NOT NULL DEFAULT '',
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL,
      UNIQUE KEY uq_scv_provider_pub (provider_key, public_identifier),
      KEY idx_scv_cat_status (category, status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS studio_company_entities (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      company_name VARCHAR(128) NOT NULL,
      unified_social_credit_code VARCHAR(32) NOT NULL,
      legal_rep_name VARCHAR(64) NOT NULL DEFAULT '',
      legal_rep_id_masked VARCHAR(32) NOT NULL DEFAULT '',
      established_date VARCHAR(24) NOT NULL DEFAULT '',
      business_term VARCHAR(32) NOT NULL DEFAULT '长期有效',
      registered_address VARCHAR(255) NOT NULL DEFAULT '',
      bank_name VARCHAR(128) NOT NULL DEFAULT '',
      bank_branch_code VARCHAR(32) NOT NULL DEFAULT '',
      bank_account_masked VARCHAR(48) NOT NULL DEFAULT '',
      sensitive_encrypted MEDIUMTEXT NULL,
      contact_name VARCHAR(64) NOT NULL DEFAULT '',
      contact_phone VARCHAR(32) NOT NULL DEFAULT '',
      contact_email VARCHAR(128) NOT NULL DEFAULT '',
      ocean_org_id VARCHAR(64) NOT NULL DEFAULT '',
      ocean_xingtu_id VARCHAR(64) NOT NULL DEFAULT '',
      douyin_open_account VARCHAR(64) NOT NULL DEFAULT '',
      wechat_open_appid VARCHAR(64) NOT NULL DEFAULT '',
      is_primary TINYINT(1) NOT NULL DEFAULT 0,
      notes VARCHAR(1000) NOT NULL DEFAULT '',
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL,
      UNIQUE KEY uq_sce_credit_code (unified_social_credit_code)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS studio_vault_audit_logs (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      domain VARCHAR(24) NOT NULL,
      entity_id VARCHAR(64) NOT NULL,
      entity_label VARCHAR(160) NOT NULL DEFAULT '',
      action VARCHAR(48) NOT NULL,
      actor VARCHAR(64) NOT NULL DEFAULT '管理员',
      summary VARCHAR(512) NOT NULL DEFAULT '',
      created_at BIGINT NOT NULL,
      KEY idx_sval_created (created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  // 幂等预置主公司主体档案（深圳幸运呱科技有限公司 · 已验证营业执照与开户申请书信息，敏感号脱敏存储）
  const now = Date.now();
  const wxGamesCount = ALL_GAMES.filter((g) => Boolean(g.wechatAppId)).length;
  const dyGamesCount = ALL_GAMES.filter((g) => Boolean(g.douyinAppId)).length;
  await pool.query(
    `INSERT IGNORE INTO studio_company_entities (
       company_name, unified_social_credit_code, legal_rep_name, legal_rep_id_masked,
       established_date, business_term, registered_address,
       bank_name, bank_branch_code, bank_account_masked,
       contact_name, contact_phone, contact_email,
       ocean_org_id, ocean_xingtu_id, douyin_open_account, wechat_open_appid,
       is_primary, notes, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
    [
      '深圳幸运呱科技有限公司',
      '91440300MAK8WUD0XB',
      '徐爱萍',
      '1307**********0910',
      '2026-03-09',
      '长期有效',
      '深圳市宝安区西乡街道劳动社区前海科兴科学园7号楼820',
      '中国光大银行股份有限公司深圳前海湾支行',
      '303584039126',
      '3912********8582',
      '徐艳',
      '186****6192',
      '364629673@qq.com',
      '1862187003503883',
      '1875412337822811',
      'rosaxu',
      cleanStr(process.env.WECHAT_OPEN_COMPONENT_APPID, 64),
      `主运营公司主体 · 巨量开放平台应用 AppID 1884735816124472 / 巨量AD 1875957370022019 / 已登记微信小游戏 ${wxGamesCount} 款、抖音小游戏 ${dyGamesCount} 款`,
      now,
      now,
    ],
  );

  vaultReady = true;
  await migrateVaultSecretsToPrimaryKey().catch(() => undefined);
}

/**
 * 统一账号密钥中心主密钥迁移：平滑把使用历史密码加密的密钥与企业敏感密文重加密到独立主密钥。
 */
export async function migrateVaultSecretsToPrimaryKey(): Promise<{ migrated: number }> {
  if (!isMysqlMode()) return { migrated: 0 };
  const pool = await getMysqlPool();
  let migrated = 0;
  const [credRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT id, secrets_encrypted FROM studio_vault_credentials WHERE secrets_encrypted IS NOT NULL AND secrets_encrypted <> ''`,
  );
  for (const r of credRows) {
    const { secrets, usedFallbackKey } = decryptVaultSecretsMapWithMeta(r.secrets_encrypted);
    if (!usedFallbackKey || Object.keys(secrets).length === 0) continue;
    await pool.query(`UPDATE studio_vault_credentials SET secrets_encrypted = ? WHERE id = ?`, [
      encryptVaultSecretsMap(secrets),
      r.id,
    ]);
    migrated += 1;
  }
  const [compRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT id, sensitive_encrypted FROM studio_company_entities WHERE sensitive_encrypted IS NOT NULL AND sensitive_encrypted <> ''`,
  );
  for (const r of compRows) {
    const { secrets, usedFallbackKey } = decryptVaultSecretsMapWithMeta(r.sensitive_encrypted);
    if (!usedFallbackKey || Object.keys(secrets).length === 0) continue;
    await pool.query(`UPDATE studio_company_entities SET sensitive_encrypted = ? WHERE id = ?`, [
      encryptVaultSecretsMap(secrets),
      r.id,
    ]);
    migrated += 1;
  }
  return { migrated };
}

export async function recordVaultAuditLog(input: {
  domain: 'credential' | 'company' | 'ad_account';
  entity_id: string | number;
  entity_label: string;
  action: string;
  actor?: string;
  summary: string;
}): Promise<void> {
  if (!isMysqlMode()) return;
  await ensureAccountsVaultTables();
  const pool = await getMysqlPool();
  await pool.query(
    `INSERT INTO studio_vault_audit_logs (domain, entity_id, entity_label, action, actor, summary, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      input.domain,
      cleanStr(input.entity_id, 64),
      cleanStr(input.entity_label, 160),
      cleanStr(input.action, 48),
      cleanStr(input.actor || '管理员', 64),
      cleanStr(input.summary, 512),
      Date.now(),
    ],
  );
}

function mapVaultCredentialRow(row: mysql.RowDataPacket): VaultCredentialRecord {
  const secrets = decryptVaultSecretsMap(row.secrets_encrypted);
  const masked = maskVaultSecretsMap(secrets);
  const catRaw = cleanStr(row.category, 32) as VaultCredentialCategory;
  const stRaw = cleanStr(row.status, 24) as VaultCredentialStatus;
  return {
    id: `db_${row.id}`,
    numeric_id: Number(row.id),
    source: 'vault_db',
    category: VALID_CATEGORIES.has(catRaw) ? catRaw : 'other',
    provider_key: cleanStr(row.provider_key, 64),
    display_name: cleanStr(row.display_name, 128),
    environment: row.environment === 'sandbox' ? 'sandbox' : 'production',
    owner_entity: cleanStr(row.owner_entity, 128),
    public_identifier: cleanStr(row.public_identifier, 191),
    callback_url: cleanStr(row.callback_url, 512),
    scopes_summary: cleanStr(row.scopes_summary, 512),
    secret_fields_masked: masked,
    secret_fields_count: Object.keys(masked).length,
    status: VALID_STATUSES.has(stRaw) ? stRaw : 'active',
    expires_at: row.expires_at ? Number(row.expires_at) : null,
    last_rotated_at: row.last_rotated_at ? Number(row.last_rotated_at) : null,
    notes: cleanStr(row.notes, 1000),
    created_at: Number(row.created_at || 0),
    updated_at: Number(row.updated_at || 0),
  };
}

function mapCompanyRow(row: mysql.RowDataPacket): StudioCompanyEntityRecord {
  return {
    id: Number(row.id),
    company_name: cleanStr(row.company_name, 128),
    unified_social_credit_code: cleanStr(row.unified_social_credit_code, 32),
    legal_rep_name: cleanStr(row.legal_rep_name, 64),
    legal_rep_id_masked: cleanStr(row.legal_rep_id_masked, 32),
    established_date: cleanStr(row.established_date, 24),
    business_term: cleanStr(row.business_term, 32) || '长期有效',
    registered_address: cleanStr(row.registered_address, 255),
    bank_name: cleanStr(row.bank_name, 128),
    bank_branch_code: cleanStr(row.bank_branch_code, 32),
    bank_account_masked: cleanStr(row.bank_account_masked, 48),
    contact_name: cleanStr(row.contact_name, 64),
    contact_phone: cleanStr(row.contact_phone, 32),
    contact_email: cleanStr(row.contact_email, 128),
    ocean_org_id: cleanStr(row.ocean_org_id, 64),
    ocean_xingtu_id: cleanStr(row.ocean_xingtu_id, 64),
    douyin_open_account: cleanStr(row.douyin_open_account, 64),
    wechat_open_appid: cleanStr(row.wechat_open_appid, 64),
    is_primary: Boolean(Number(row.is_primary || 0)),
    notes: cleanStr(row.notes, 1000),
    created_at: Number(row.created_at || 0),
    updated_at: Number(row.updated_at || 0),
  };
}

/**
 * 盘点云端运行时环境变量中已托管的核心平台密钥（只读脱敏摘要，绝不返回明文）。
 */
export function collectRuntimeEnvCredentialInventory(): VaultCredentialRecord[] {
  const now = Date.now();
  const list: VaultCredentialRecord[] = [];
  const publicBase = String(process.env.GA_PUBLIC_BASE_URL || 'https://www.luckygua.cn/game-analysis').replace(/\/$/, '');

  const pushIfPresent = (spec: {
    id: string;
    category: VaultCredentialCategory;
    provider_key: string;
    display_name: string;
    public_identifier: string;
    callback_url?: string;
    scopes_summary: string;
    secrets: Record<string, string | undefined>;
    notes: string;
  }) => {
    const masked: Record<string, string> = {};
    for (const [k, v] of Object.entries(spec.secrets)) {
      if (v && String(v).trim()) masked[k] = maskGenericSecret(v);
    }
    if (!spec.public_identifier && Object.keys(masked).length === 0) return;
    list.push({
      id: spec.id,
      source: 'env_runtime',
      category: spec.category,
      provider_key: spec.provider_key,
      display_name: spec.display_name,
      environment: 'production',
      owner_entity: '深圳幸运呱科技有限公司',
      public_identifier: spec.public_identifier,
      callback_url: spec.callback_url || '',
      scopes_summary: spec.scopes_summary,
      secret_fields_masked: masked,
      secret_fields_count: Object.keys(masked).length,
      status: 'active',
      expires_at: null,
      last_rotated_at: null,
      notes: spec.notes,
      created_at: now,
      updated_at: now,
    });
  };

  pushIfPresent({
    id: 'env_ocean_engine_app',
    category: 'ad_platform',
    provider_key: 'ocean_engine_app',
    display_name: '巨量商业开放平台 · 幸运呱GameOS投放中心',
    public_identifier: cleanStr(process.env.OCEAN_ENGINE_APP_ID, 64),
    callback_url: `${publicBase}/api/ua/oauth/ocean_engine/callback`,
    scopes_summary: '账号资金 / 投放读写 / v3.0 自定义报表 / 小游戏资产 / 事件回传',
    secrets: { OCEAN_ENGINE_APP_SECRET: process.env.OCEAN_ENGINE_APP_SECRET },
    notes: '云托管 EnvParams 加密托管 · OAuth2 授权与自动续期核心应用密钥',
  });

  pushIfPresent({
    id: 'env_tencent_ads_app',
    category: 'ad_platform',
    provider_key: 'tencent_ads_app',
    display_name: '腾讯广告开放平台 · Marketing API v3.0',
    public_identifier: cleanStr(process.env.TENCENT_ADS_CLIENT_ID, 64),
    callback_url: `${publicBase}/api/ua/oauth/tencent_ads/callback`,
    scopes_summary: 'ads_management / ads_insights / user_actions / account_management',
    secrets: {
      TENCENT_ADS_CLIENT_SECRET: process.env.TENCENT_ADS_CLIENT_SECRET,
      TENCENT_ADS_ACCESS_TOKEN: process.env.TENCENT_ADS_ACCESS_TOKEN,
      TENCENT_ADS_REFRESH_TOKEN: process.env.TENCENT_ADS_REFRESH_TOKEN,
    },
    notes: '云托管 EnvParams 托管 · 支撑广点通日报拉取、余额查询与 oCPX 回传',
  });

  pushIfPresent({
    id: 'env_wechat_open_component',
    category: 'minigame_open',
    provider_key: 'wechat_open_component',
    display_name: '微信开放平台 · 第三方服务商（免扫提审）',
    public_identifier: cleanStr(process.env.WECHAT_OPEN_COMPONENT_APPID, 64),
    callback_url: `${publicBase}/api/wechat/open/events`,
    scopes_summary: '小游戏代码提审 / 发布 / 成员授权 / 票据回调',
    secrets: {
      WECHAT_OPEN_COMPONENT_SECRET: process.env.WECHAT_OPEN_COMPONENT_SECRET,
      WECHAT_OPEN_TOKEN: process.env.WECHAT_OPEN_TOKEN,
      WECHAT_OPEN_AES_KEY: process.env.WECHAT_OPEN_AES_KEY,
    },
    notes: '云托管 EnvParams 托管',
  });

  const wxMappingsCount = (() => {
    try {
      const arr = JSON.parse(process.env.WECHAT_PUBLISHER_GAME_MAPPINGS_JSON || '[]');
      return Array.isArray(arr) ? arr.length : 0;
    } catch {
      return 0;
    }
  })();
  if (wxMappingsCount > 0) {
    pushIfPresent({
      id: 'env_wechat_publisher_batch',
      category: 'publisher_api',
      provider_key: 'wechat_publisher_api',
      display_name: `微信小游戏流量主 API 密钥池（${wxMappingsCount} 款游戏）`,
      public_identifier: `${wxMappingsCount} 款小游戏 AppID 映射`,
      scopes_summary: '每小时自动拉取微信小游戏广告曝光、点击、eCPM 与实结收入',
      secrets: { WECHAT_PUBLISHER_GAME_MAPPINGS_JSON: process.env.WECHAT_PUBLISHER_GAME_MAPPINGS_JSON },
      notes: `云托管 EnvParams 托管 · 定时调度 ${cleanStr(process.env.WECHAT_PUBLISHER_INGEST_CRON, 64) || '5 0,2,8-23 * * *'}`,
    });
  }

  const dyMappingsCount = (() => {
    try {
      const arr = JSON.parse(process.env.DOUYIN_PUBLISHER_GAME_MAPPINGS_JSON || '[]');
      return Array.isArray(arr) ? arr.length : 0;
    } catch {
      return 0;
    }
  })();
  if (dyMappingsCount > 0) {
    pushIfPresent({
      id: 'env_douyin_publisher_batch',
      category: 'publisher_api',
      provider_key: 'douyin_publisher_api',
      display_name: `抖音小游戏流量主 API 密钥池（${dyMappingsCount} 款游戏）`,
      public_identifier: `${dyMappingsCount} 款字节小游戏 AppID 映射`,
      scopes_summary: '每小时自动拉取抖音小游戏 IAA 广告变现与活跃数据',
      secrets: { DOUYIN_PUBLISHER_GAME_MAPPINGS_JSON: process.env.DOUYIN_PUBLISHER_GAME_MAPPINGS_JSON },
      notes: `云托管 EnvParams 托管 · 定时调度 ${cleanStr(process.env.DOUYIN_PUBLISHER_INGEST_CRON, 64) || '20 0,8-23 * * *'}`,
    });
  }

  pushIfPresent({
    id: 'env_tencentcloud_tcb',
    category: 'cloud_infra',
    provider_key: 'tencentcloud_cloudbase',
    display_name: '腾讯云 CloudBase / COS API 凭证',
    public_identifier: cleanStr(process.env.TCB_ENV || 'rosa-env-d7grf78r5dbd37323', 64),
    scopes_summary: '云托管 / 云函数 / COS 静态素材存储 / 埋点入湖',
    secrets: {
      TENCENTCLOUD_SECRET_ID: process.env.TENCENTCLOUD_SECRET_ID,
      TENCENTCLOUD_SECRET_KEY: process.env.TENCENTCLOUD_SECRET_KEY,
    },
    notes: '云托管 EnvParams 托管',
  });

  pushIfPresent({
    id: 'env_deepseek_llm',
    category: 'ai_media',
    provider_key: 'deepseek_llm',
    display_name: `DeepSeek 大模型 API（${process.env.DEEPSEEK_MODEL || 'deepseek-chat'}）`,
    public_identifier: cleanStr(process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com', 128),
    scopes_summary: 'AI 达人私信回复分析 / S 级爆款文案生成 / 舆情意图分类',
    secrets: { DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY },
    notes: '云托管 EnvParams 托管',
  });

  return list;
}

export async function upsertVaultCredential(input: {
  id?: number;
  category: VaultCredentialCategory;
  provider_key: string;
  display_name: string;
  environment?: 'production' | 'sandbox';
  owner_entity?: string;
  public_identifier?: string;
  callback_url?: string;
  scopes_summary?: string;
  secrets?: Record<string, string>;
  status?: VaultCredentialStatus;
  expires_at?: number | null;
  notes?: string;
  actor?: string;
}): Promise<VaultCredentialRecord> {
  await ensureAccountsVaultTables();
  const pool = await getMysqlPool();
  const now = Date.now();
  const category = VALID_CATEGORIES.has(input.category) ? input.category : 'other';
  const providerKey = cleanStr(input.provider_key, 64);
  const displayName = cleanStr(input.display_name, 128);
  if (!providerKey || !displayName) {
    throw new Error('请填写平台标识 provider_key 与密钥名称 display_name');
  }
  const status = input.status && VALID_STATUSES.has(input.status) ? input.status : 'active';
  const pubId = cleanStr(input.public_identifier, 191);

  let existing: mysql.RowDataPacket | null = null;
  if (input.id && Number.isInteger(Number(input.id)) && Number(input.id) > 0) {
    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT * FROM studio_credential_vault WHERE id = ? LIMIT 1`,
      [Number(input.id)],
    );
    existing = rows[0] || null;
  } else {
    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT * FROM studio_credential_vault WHERE provider_key = ? AND public_identifier = ? LIMIT 1`,
      [providerKey, pubId],
    );
    existing = rows[0] || null;
  }

  // 合并已有加密密钥，防止仅编辑备注/回调时误清空原密钥
  const prevSecrets = existing ? decryptVaultSecretsMap(existing.secrets_encrypted) : {};
  let rotated = false;
  const mergedSecrets: Record<string, string> = { ...prevSecrets };
  if (input.secrets && typeof input.secrets === 'object') {
    for (const [k, v] of Object.entries(input.secrets)) {
      const ck = cleanStr(k, 64);
      const cv = String(v ?? '').trim();
      if (!ck || !cv) continue;
      if (mergedSecrets[ck] !== cv) rotated = true;
      mergedSecrets[ck] = cv;
    }
  }
  const encrypted = encryptVaultSecretsMap(mergedSecrets);
  const lastRotatedAt = rotated ? now : existing?.last_rotated_at ? Number(existing.last_rotated_at) : now;

  let recordId: number;
  if (existing) {
    recordId = Number(existing.id);
    await pool.query(
      `UPDATE studio_credential_vault
          SET category = ?, provider_key = ?, display_name = ?, environment = ?,
              owner_entity = ?, public_identifier = ?, callback_url = ?, scopes_summary = ?,
              secrets_encrypted = ?, status = ?, expires_at = ?, last_rotated_at = ?,
              notes = ?, updated_at = ?
        WHERE id = ?`,
      [
        category,
        providerKey,
        displayName,
        input.environment === 'sandbox' ? 'sandbox' : 'production',
        cleanStr(input.owner_entity || existing.owner_entity || '深圳幸运呱科技有限公司', 128),
        pubId,
        cleanStr(input.callback_url ?? existing.callback_url, 512),
        cleanStr(input.scopes_summary ?? existing.scopes_summary, 512),
        encrypted,
        status,
        input.expires_at !== undefined ? input.expires_at : existing.expires_at,
        lastRotatedAt,
        cleanStr(input.notes ?? existing.notes, 1000),
        now,
        recordId,
      ],
    );
  } else {
    const [res] = await pool.query<mysql.ResultSetHeader>(
      `INSERT INTO studio_credential_vault (
         category, provider_key, display_name, environment, owner_entity,
         public_identifier, callback_url, scopes_summary, secrets_encrypted,
         status, expires_at, last_rotated_at, notes, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        category,
        providerKey,
        displayName,
        input.environment === 'sandbox' ? 'sandbox' : 'production',
        cleanStr(input.owner_entity || '深圳幸运呱科技有限公司', 128),
        pubId,
        cleanStr(input.callback_url, 512),
        cleanStr(input.scopes_summary, 512),
        encrypted,
        status,
        input.expires_at ?? null,
        lastRotatedAt,
        cleanStr(input.notes, 1000),
        now,
        now,
      ],
    );
    recordId = Number(res.insertId);
  }

  await recordVaultAuditLog({
    domain: 'credential',
    entity_id: `db_${recordId}`,
    entity_label: displayName,
    action: existing ? (rotated ? 'rotate_secret' : 'update') : 'create',
    actor: input.actor || '负责人',
    summary: `${existing ? (rotated ? '轮换加密密钥' : '更新托管配置') : '新增加密密钥托管'} · ${providerKey}${pubId ? ` (${pubId})` : ''}`,
  });

  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM studio_credential_vault WHERE id = ? LIMIT 1`,
    [recordId],
  );
  return mapVaultCredentialRow(rows[0]);
}

export async function updateVaultCredentialStatus(
  id: number,
  status: VaultCredentialStatus,
  actor = '负责人',
): Promise<boolean> {
  await ensureAccountsVaultTables();
  const pool = await getMysqlPool();
  const st = VALID_STATUSES.has(status) ? status : 'active';
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT display_name FROM studio_credential_vault WHERE id = ? LIMIT 1`,
    [id],
  );
  if (!rows[0]) return false;
  await pool.query(
    `UPDATE studio_credential_vault SET status = ?, updated_at = ? WHERE id = ?`,
    [st, Date.now(), id],
  );
  await recordVaultAuditLog({
    domain: 'credential',
    entity_id: `db_${id}`,
    entity_label: cleanStr(rows[0].display_name, 128),
    action: st === 'disabled' ? 'disable' : 'enable',
    actor,
    summary: `状态切换为 ${st}`,
  });
  return true;
}

export async function deleteVaultCredential(id: number, actor = '负责人'): Promise<boolean> {
  await ensureAccountsVaultTables();
  const pool = await getMysqlPool();
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT display_name FROM studio_credential_vault WHERE id = ? LIMIT 1`,
    [id],
  );
  if (!rows[0]) return false;
  await pool.query(`DELETE FROM studio_credential_vault WHERE id = ?`, [id]);
  await recordVaultAuditLog({
    domain: 'credential',
    entity_id: `db_${id}`,
    entity_label: cleanStr(rows[0].display_name, 128),
    action: 'delete',
    actor,
    summary: '已从加密密钥库永久移除',
  });
  return true;
}

export async function upsertStudioCompanyEntity(input: {
  id?: number;
  company_name: string;
  unified_social_credit_code: string;
  legal_rep_name?: string;
  legal_rep_id_number?: string;
  established_date?: string;
  business_term?: string;
  registered_address?: string;
  bank_name?: string;
  bank_branch_code?: string;
  bank_account_number?: string;
  contact_name?: string;
  contact_phone?: string;
  contact_email?: string;
  ocean_org_id?: string;
  ocean_xingtu_id?: string;
  douyin_open_account?: string;
  wechat_open_appid?: string;
  is_primary?: boolean;
  notes?: string;
  actor?: string;
}): Promise<StudioCompanyEntityRecord> {
  await ensureAccountsVaultTables();
  const pool = await getMysqlPool();
  const now = Date.now();
  const companyName = cleanStr(input.company_name, 128);
  const creditCode = cleanStr(input.unified_social_credit_code, 32).toUpperCase();
  if (!companyName || !creditCode) {
    throw new Error('公司名称与统一社会信用代码不能为空');
  }

  let existing: mysql.RowDataPacket | null = null;
  if (input.id && Number.isInteger(Number(input.id)) && Number(input.id) > 0) {
    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT * FROM studio_company_entities WHERE id = ? LIMIT 1`,
      [Number(input.id)],
    );
    existing = rows[0] || null;
  } else {
    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT * FROM studio_company_entities WHERE unified_social_credit_code = ? LIMIT 1`,
      [creditCode],
    );
    existing = rows[0] || null;
  }

  const prevSensitive = existing ? decryptVaultSecretsMap(existing.sensitive_encrypted) : {};
  const nextSensitive: Record<string, string> = { ...prevSensitive };
  if (input.legal_rep_id_number && !input.legal_rep_id_number.includes('*')) {
    nextSensitive.legal_rep_id_number = input.legal_rep_id_number.trim();
  }
  if (input.bank_account_number && !input.bank_account_number.includes('*')) {
    nextSensitive.bank_account_number = input.bank_account_number.trim();
  }
  const encryptedSensitive = encryptVaultSecretsMap(nextSensitive);
  const idMasked =
    input.legal_rep_id_number && !input.legal_rep_id_number.includes('*')
      ? maskIdCardNumber(input.legal_rep_id_number)
      : cleanStr(existing?.legal_rep_id_masked, 32);
  const bankMasked =
    input.bank_account_number && !input.bank_account_number.includes('*')
      ? maskBankAccount(input.bank_account_number)
      : cleanStr(existing?.bank_account_masked, 48);

  let recordId: number;
  if (existing) {
    recordId = Number(existing.id);
    await pool.query(
      `UPDATE studio_company_entities
          SET company_name = ?, unified_social_credit_code = ?, legal_rep_name = ?,
              legal_rep_id_masked = ?, established_date = ?, business_term = ?,
              registered_address = ?, bank_name = ?, bank_branch_code = ?,
              bank_account_masked = ?, sensitive_encrypted = ?,
              contact_name = ?, contact_phone = ?, contact_email = ?,
              ocean_org_id = ?, ocean_xingtu_id = ?, douyin_open_account = ?,
              wechat_open_appid = ?, is_primary = ?, notes = ?, updated_at = ?
        WHERE id = ?`,
      [
        companyName,
        creditCode,
        cleanStr(input.legal_rep_name ?? existing.legal_rep_name, 64),
        idMasked,
        cleanStr(input.established_date ?? existing.established_date, 24),
        cleanStr(input.business_term ?? existing.business_term, 32) || '长期有效',
        cleanStr(input.registered_address ?? existing.registered_address, 255),
        cleanStr(input.bank_name ?? existing.bank_name, 128),
        cleanStr(input.bank_branch_code ?? existing.bank_branch_code, 32),
        bankMasked,
        encryptedSensitive,
        cleanStr(input.contact_name ?? existing.contact_name, 64),
        cleanStr(input.contact_phone ?? existing.contact_phone, 32),
        cleanStr(input.contact_email ?? existing.contact_email, 128),
        cleanStr(input.ocean_org_id ?? existing.ocean_org_id, 64),
        cleanStr(input.ocean_xingtu_id ?? existing.ocean_xingtu_id, 64),
        cleanStr(input.douyin_open_account ?? existing.douyin_open_account, 64),
        cleanStr(input.wechat_open_appid ?? existing.wechat_open_appid, 64),
        input.is_primary !== undefined ? (input.is_primary ? 1 : 0) : Number(existing.is_primary || 0),
        cleanStr(input.notes ?? existing.notes, 1000),
        now,
        recordId,
      ],
    );
  } else {
    const [res] = await pool.query<mysql.ResultSetHeader>(
      `INSERT INTO studio_company_entities (
         company_name, unified_social_credit_code, legal_rep_name, legal_rep_id_masked,
         established_date, business_term, registered_address,
         bank_name, bank_branch_code, bank_account_masked, sensitive_encrypted,
         contact_name, contact_phone, contact_email,
         ocean_org_id, ocean_xingtu_id, douyin_open_account, wechat_open_appid,
         is_primary, notes, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        companyName,
        creditCode,
        cleanStr(input.legal_rep_name, 64),
        idMasked,
        cleanStr(input.established_date, 24),
        cleanStr(input.business_term, 32) || '长期有效',
        cleanStr(input.registered_address, 255),
        cleanStr(input.bank_name, 128),
        cleanStr(input.bank_branch_code, 32),
        bankMasked,
        encryptedSensitive,
        cleanStr(input.contact_name, 64),
        cleanStr(input.contact_phone, 32),
        cleanStr(input.contact_email, 128),
        cleanStr(input.ocean_org_id, 64),
        cleanStr(input.ocean_xingtu_id, 64),
        cleanStr(input.douyin_open_account, 64),
        cleanStr(input.wechat_open_appid, 64),
        input.is_primary ? 1 : 0,
        cleanStr(input.notes, 1000),
        now,
        now,
      ],
    );
    recordId = Number(res.insertId);
  }

  await recordVaultAuditLog({
    domain: 'company',
    entity_id: recordId,
    entity_label: companyName,
    action: existing ? 'update_entity' : 'create_entity',
    actor: input.actor || '负责人',
    summary: `${existing ? '更新' : '登记'}公司主体档案（信用代码 ${creditCode}）`,
  });

  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM studio_company_entities WHERE id = ? LIMIT 1`,
    [recordId],
  );
  return mapCompanyRow(rows[0]);
}

export async function deleteStudioCompanyEntity(id: number, actor = '负责人'): Promise<boolean> {
  await ensureAccountsVaultTables();
  const pool = await getMysqlPool();
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT company_name FROM studio_company_entities WHERE id = ? LIMIT 1`,
    [id],
  );
  if (!rows[0]) return false;
  await pool.query(`DELETE FROM studio_company_entities WHERE id = ?`, [id]);
  await recordVaultAuditLog({
    domain: 'company',
    entity_id: id,
    entity_label: cleanStr(rows[0].company_name, 128),
    action: 'delete_entity',
    actor,
    summary: '已移除公司主体档案',
  });
  return true;
}

export async function getAccountsVaultOverview(): Promise<AccountsVaultOverviewResponse> {
  await Promise.all([
    ensureAccountsVaultTables(),
    ensureUaAdCenterTables().catch(() => undefined),
    ensureWxChannelsTables().catch(() => undefined),
  ]);
  const pool = await getMysqlPool();

  const [
    [adAccRows],
    [vaultRows],
    [companyRows],
    [vaultAuditRows],
    socialAccounts,
    operatorSessions,
    uaAuditLogs,
  ] = await Promise.all([
    pool.query<mysql.RowDataPacket[]>(
      `SELECT * FROM ua_ad_accounts ORDER BY FIELD(platform,'ocean_engine','tencent_ads','wx_mp_boost','kuaishou_ads'), id DESC`,
    ),
    pool.query<mysql.RowDataPacket[]>(
      `SELECT * FROM studio_credential_vault ORDER BY FIELD(status,'active','expiring_soon','disabled'), updated_at DESC`,
    ),
    pool.query<mysql.RowDataPacket[]>(
      `SELECT * FROM studio_company_entities ORDER BY is_primary DESC, updated_at DESC`,
    ),
    pool.query<mysql.RowDataPacket[]>(
      `SELECT * FROM studio_vault_audit_logs ORDER BY created_at DESC LIMIT 40`,
    ),
    listWxChannelsAccounts().catch(() => []),
    listTencentOperatorSessions().catch(() => []),
    listUaAuditLogs(30).catch(() => []),
  ]);

  const adAccounts = adAccRows.map(mapAccountRow);
  const dbVaultCreds = vaultRows.map(mapVaultCredentialRow);
  const envVaultCreds = collectRuntimeEnvCredentialInventory();
  const vaultCredentials = [...dbVaultCreds, ...envVaultCreds];
  const companies = companyRows.map(mapCompanyRow);

  const mergedAuditLogs: VaultAuditLogRecord[] = [
    ...vaultAuditRows.map((r) => ({
      id: `vault_${r.id}`,
      domain: (r.domain === 'company' || r.domain === 'ad_account' || r.domain === 'operator'
        ? r.domain
        : 'credential') as VaultAuditLogRecord['domain'],
      entity_id: cleanStr(r.entity_id, 64),
      entity_label: cleanStr(r.entity_label, 160),
      action: cleanStr(r.action, 48),
      actor: cleanStr(r.actor, 64),
      summary: cleanStr(r.summary, 512),
      created_at: Number(r.created_at || 0),
    })),
    ...uaAuditLogs
      .filter((u) => u.entity_type === 'account' || u.entity_type === 'operator')
      .map((u) => ({
        id: `ua_${u.id}`,
        domain: (u.entity_type === 'operator' ? 'operator' : 'ad_account') as VaultAuditLogRecord['domain'],
        entity_id: u.entity_id,
        entity_label: u.entity_type === 'operator' ? `投放投手 #${u.entity_id}` : `投放账户 #${u.entity_id}`,
        action: u.action,
        actor: u.actor,
        summary: u.note,
        created_at: u.created_at,
      })),
  ]
    .sort((a, b) => b.created_at - a.created_at)
    .slice(0, 50);

  return {
    ok: true,
    generated_at: Date.now(),
    encryption_algorithm: 'AES-256-GCM',
    summary: {
      ad_accounts_total: adAccounts.length,
      ad_accounts_connected: adAccounts.filter((a) => a.status === 'connected').length,
      ad_total_cash_cny: Math.round(adAccounts.reduce((s, a) => s + a.cash_balance_cny, 0) * 100) / 100,
      ad_total_incentive_cny:
        Math.round(adAccounts.reduce((s, a) => s + a.incentive_credit_cny, 0) * 100) / 100,
      operators_total: operatorSessions.length,
      operators_valid: operatorSessions.filter((o) => o.is_valid).length,
      vault_db_keys: dbVaultCreds.length,
      env_runtime_keys: envVaultCreds.length,
      social_accounts_total: socialAccounts.length,
      social_accounts_alive: socialAccounts.filter((a) => a.session_alive).length,
      companies_total: companies.length,
    },
    ad_accounts: adAccounts,
    operator_sessions: operatorSessions,
    vault_credentials: vaultCredentials,
    social_accounts: socialAccounts,
    companies,
    audit_logs: mergedAuditLogs,
  };
}
