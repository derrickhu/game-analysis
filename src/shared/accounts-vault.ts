/**
 * GameOS 统一账号与授权密钥中心（Accounts & Credentials Vault）共享契约与脱敏纯函数。
 *
 * 严格安全铁律：
 *   1. 所有密钥（AppSecret / AccessToken / RefreshToken / API Key / 对公敏感号）在服务端
 *      一律经 AES-256-GCM 静态加密落盘，GET 接口永远只返回脱敏摘要，绝不向前端透传明文；
 *   2. 所有新增、编辑、轮换、停用、删除均写入不可篡改审计流水；
 *   3. 统一收口 4 大域资产：广告投放账户（OAuth2）、开放平台/系统密钥库、五平台官号矩阵、企业主体档案。
 */
import type { WxChannelsAccountRecord } from './publishing';
import type { UaAccountRecord, UaOperatorSessionRecord } from './ua-ad-center';

export type VaultCredentialCategory =
  | 'ad_platform'
  | 'minigame_open'
  | 'publisher_api'
  | 'ai_media'
  | 'cloud_infra'
  | 'other';

export const VAULT_CATEGORY_META: Record<
  VaultCredentialCategory,
  { label: string; color: string; description: string }
> = {
  ad_platform: {
    label: '投放开放平台',
    color: 'blue',
    description: '巨量商业开放平台 / 腾讯广告 Marketing API / 快手磁力应用密钥',
  },
  minigame_open: {
    label: '小游戏开放平台',
    color: 'green',
    description: '微信开放平台第三方服务商 / 抖音开放平台提审与小游戏授权密钥',
  },
  publisher_api: {
    label: '小游戏流量主 API',
    color: 'cyan',
    description: '微信小游戏 / 抖音小游戏广告变现数据拉取 AppSecret 映射',
  },
  ai_media: {
    label: 'AI 模型与视频生成',
    color: 'purple',
    description: 'DeepSeek / Vertex AI / Vidu / ElevenLabs 等多模态生产密钥',
  },
  cloud_infra: {
    label: '云基础设施',
    color: 'gold',
    description: '腾讯云 CloudBase / COS / MySQL 与系统级回调签名密钥',
  },
  other: {
    label: '其他业务密钥',
    color: 'default',
    description: '第三方工具、Webhook 或自定义外部合作授权密钥',
  },
};

export type VaultCredentialStatus = 'active' | 'expiring_soon' | 'disabled';

export interface VaultCredentialRecord {
  id: string;
  numeric_id?: number;
  source: 'vault_db' | 'env_runtime';
  category: VaultCredentialCategory;
  provider_key: string;
  display_name: string;
  environment: 'production' | 'sandbox';
  owner_entity: string;
  public_identifier: string;
  callback_url: string;
  scopes_summary: string;
  secret_fields_masked: Record<string, string>;
  secret_fields_count: number;
  status: VaultCredentialStatus;
  expires_at: number | null;
  last_rotated_at: number | null;
  notes: string;
  created_at: number;
  updated_at: number;
}

export interface StudioCompanyEntityRecord {
  id: number;
  company_name: string;
  unified_social_credit_code: string;
  legal_rep_name: string;
  legal_rep_id_masked: string;
  established_date: string;
  business_term: string;
  registered_address: string;
  bank_name: string;
  bank_branch_code: string;
  bank_account_masked: string;
  contact_name: string;
  contact_phone: string;
  contact_email: string;
  ocean_org_id: string;
  ocean_xingtu_id: string;
  douyin_open_account: string;
  wechat_open_appid: string;
  is_primary: boolean;
  notes: string;
  created_at: number;
  updated_at: number;
}

export interface VaultAuditLogRecord {
  id: string;
  domain: 'credential' | 'company' | 'ad_account' | 'operator';
  entity_id: string;
  entity_label: string;
  action: string;
  actor: string;
  summary: string;
  created_at: number;
}

export interface AccountsVaultOverviewResponse {
  ok: true;
  generated_at: number;
  encryption_algorithm: 'AES-256-GCM';
  summary: {
    ad_accounts_total: number;
    ad_accounts_connected: number;
    ad_total_cash_cny: number;
    ad_total_incentive_cny: number;
    operators_total: number;
    operators_valid: number;
    vault_db_keys: number;
    env_runtime_keys: number;
    social_accounts_total: number;
    social_accounts_alive: number;
    companies_total: number;
  };
  ad_accounts: UaAccountRecord[];
  operator_sessions: UaOperatorSessionRecord[];
  vault_credentials: VaultCredentialRecord[];
  social_accounts: WxChannelsAccountRecord[];
  companies: StudioCompanyEntityRecord[];
  audit_logs: VaultAuditLogRecord[];
}

/**
 * 通用密钥严格脱敏：仅展示首尾极短片段，绝不泄露完整明文。
 */
export function maskGenericSecret(raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  if (s.length <= 6) return '******';
  if (s.length <= 12) return `${s.slice(0, 2)}***${s.slice(-2)}`;
  return `${s.slice(0, 3)}***${s.slice(-4)}`;
}

/**
 * 对公银行账号脱敏（如 3912****8582）。
 */
export function maskBankAccount(raw: unknown): string {
  const s = String(raw ?? '').replace(/\s+/g, '').trim();
  if (!s) return '';
  if (s.length <= 8) return '****';
  return `${s.slice(0, 4)}********${s.slice(-4)}`;
}

/**
 * 身份证号脱敏（如 1307**********0910）。
 */
export function maskIdCardNumber(raw: unknown): string {
  const s = String(raw ?? '').replace(/\s+/g, '').trim();
  if (!s) return '';
  if (s.length < 8) return '****';
  return `${s.slice(0, 4)}**********${s.slice(-4)}`;
}
