/**
 * 经分「通用游戏管理」标准协议与常量定义（Game Manage Standard v1 · 纯旁路）。
 *
 * 架构边界（主/旁路物理隔离）：
 * - 登录主路径（换取 OpenID / UnionID）严格由独立仓 `publish_sdk`（publish-auth 无状态云函数）
 *   或各游戏独立 `*-api` 承担，绝不依赖 `game-analysis`。
 * - `game-analysis` 作为纯旁路服务，仅暴露两类客户端异步非阻塞接口（fail-closed）：
 *   1. GET / POST /api/client/v1/game-config    — 按 OpenID / UnionID 拉取 GM 权限与 8 位客服短码
 *   2. POST       /api/client/v1/identity/claim-code — 生成 5 分钟一次性 6 位真机诊断/认领码
 *
 * 协议版本号保持 GAME_MANAGE_SCHEMA_VERSION (1)，所有新增字段均为向后兼容增量追加。
 */

export const GAME_MANAGE_SCHEMA_VERSION = 1;

/** 适用全部游戏的通配 gameKey */
export const MANAGE_ALL_GAMES_KEY = '*';

/** 适用全部平台的通配 platform */
export const MANAGE_ALL_PLATFORMS_KEY = '*';

export type GmRole = 'admin' | 'tester';

export type GmMatchScope = 'game' | 'global' | 'none';

export type GmAccountType = 'openid' | 'unionid';

export type GmMatchedBy = 'unionid' | 'openid' | 'none';

export interface GmPermissionOption {
  key: string;
  label: string;
  description: string;
}

/**
 * 标准 GM 能力权限键。
 * - `*` 表示全权限（默认），各游戏客户端只需检查 `hasPermission(key)`：包含 `*` 或包含该 key 即放行。
 * - 各游戏可按需映射到自己的 GM 面板按钮，未使用的权限键忽略即可。
 */
export const GM_PERMISSION_OPTIONS: GmPermissionOption[] = [
  { key: '*', label: '全部权限 (*)', description: '放行游戏内所有 GM 能力（默认推荐）' },
  { key: 'grant', label: '发放物资 (grant)', description: '加货币、道具、体力、解锁英雄/装备等' },
  { key: 'skip_stage', label: '跳关/全开 (skip_stage)', description: '跳过关卡、解锁全部关卡或套用标准养成' },
  { key: 'difficulty', label: '难度微调 (difficulty)', description: '动态调整关卡血量/攻击等测试倍率' },
  { key: 'guide', label: '指引调试 (guide)', description: '重置或跳过新手指引流程' },
  { key: 'battle_gm', label: '局内调试 (battle_gm)', description: '战斗内直接胜利、失败结算、加局内货币等' },
  { key: 'wipe', label: '清档重置 (wipe)', description: '清空本地与云端存档（高危操作）' },
];

export const GM_ROLE_OPTIONS: Array<{ value: GmRole; label: string; description: string }> = [
  { value: 'admin', label: '超级 GM (admin)', description: '完整管理/研发测试权限' },
  { value: 'tester', label: '测试员 (tester)', description: 'QA 或体验测试账号' },
];

export const GM_ACCOUNT_TYPE_OPTIONS: Array<{
  value: GmAccountType;
  label: string;
  description: string;
}> = [
  {
    value: 'unionid',
    label: 'UnionID（跨游戏通用）',
    description: '同一开放平台主体下全游戏一致，配 1 次全局 GM (*) 即可通吃所有游戏',
  },
  {
    value: 'openid',
    label: 'OpenID（单游戏专属）',
    description: '微信/抖音按 AppID 隔离，仅在对应单个小游戏内有效',
  },
];

export const MANAGE_PLATFORM_OPTIONS: Array<{ value: string; label: string }> = [
  { value: MANAGE_ALL_PLATFORMS_KEY, label: '全平台 (*)' },
  { value: 'wechat', label: '微信 (wechat)' },
  { value: 'douyin', label: '抖音 (douyin)' },
  { value: 'taptap', label: 'TapTap (taptap)' },
  { value: 'huawei', label: '华为 (huawei)' },
  { value: 'kuaishou', label: '快手 (kuaishou)' },
  { value: 'h5', label: 'H5 / 网页 (h5)' },
  { value: 'anon', label: '匿名/本地 (anon)' },
];

const UNIONID_PREFIXES = [
  'unionid:',
  'wxu:',
  'weixinu:',
  'wechatu:',
  'dyu:',
  'douyinu:',
  'ttu:',
];

const OPENID_PREFIXES = [
  'openid:',
  'wx:',
  'weixin:',
  'wechat:',
  'dy:',
  'douyin:',
  'tt:',
  'taptap:',
  'hw:',
  'huawei:',
  'ks:',
  'kuaishou:',
  'h5:',
  'anon:',
];

const ALL_KNOWN_PREFIXES = [...UNIONID_PREFIXES, ...OPENID_PREFIXES];

/** 8 位客服短码字符表（剔除 0/O/1/I 防抄错） */
export const PLAYER_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

const PLAYER_CODE_RE = /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}-?[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}$/;

/** 识别并格式化 8 位玩家客服短码为 `XXXX-XXXX`；非短码返回空串。 */
export function normalizePlayerCode(raw?: string | null): string {
  const cleaned = String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
  if (!cleaned) return '';
  if (!PLAYER_CODE_RE.test(cleaned)) return '';
  const bare = cleaned.replace(/-/g, '');
  return `${bare.slice(0, 4)}-${bare.slice(4, 8)}`;
}

/** 判断输入是否是 8 位玩家短码（如 `K7M3-9P2A` 或 `K7M39P2A`）。 */
export function isPlayerCodeLike(raw?: string | null): boolean {
  return normalizePlayerCode(raw) !== '';
}

/** 根据前缀或显式值判断账号 ID 类型（`openid` | `unionid`）。 */
export function normalizeManageAccountType(
  rawType?: string | null,
  rawAccountId?: string | null,
): GmAccountType {
  const explicit = String(rawType || '').trim().toLowerCase();
  if (explicit === 'unionid' || explicit === 'union_id' || explicit === 'union') {
    return 'unionid';
  }
  const lowerAcc = String(rawAccountId || '').trim().toLowerCase();
  for (const prefix of UNIONID_PREFIXES) {
    if (lowerAcc.startsWith(prefix) && lowerAcc.length > prefix.length) {
      return 'unionid';
    }
  }
  return 'openid';
}

/**
 * 归一化玩家账号 ID：
 * 去掉常见平台或类型前缀（如 `wx:`、`wxu:`、`unionid:`、`dy:`），保留原始大小写（微信 ID 区分大小写）。
 * 这样后台无论粘贴纯 OpenID、UnionID、`wx:openid`、`wxu:unionid` 都能稳定匹配。
 */
export function normalizeManageAccountId(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  const lower = trimmed.toLowerCase();
  for (const prefix of ALL_KNOWN_PREFIXES) {
    if (lower.startsWith(prefix) && trimmed.length > prefix.length) {
      return trimmed.slice(prefix.length).trim();
    }
  }
  return trimmed;
}

/** 判断一个 user_id / open_id 是否像真实平台 OpenID（排除空串、anon_、anon:、local: 等）。 */
export function isRealPlatformOpenId(raw?: string | null): boolean {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith('anon:') ||
    lower.startsWith('anon_') ||
    lower.startsWith('local:') ||
    lower.startsWith('h5:') ||
    lower === 'unknown'
  ) {
    return false;
  }
  const norm = normalizeManageAccountId(trimmed);
  if (!norm || norm.length < 6) return false;
  const normLower = norm.toLowerCase();
  return !normLower.startsWith('anon_') && !normLower.startsWith('anon-');
}

/** 归一化平台标识；常见简写统一映射为经分标准平台名。 */
export function normalizeManagePlatform(raw?: string | null): string {
  const v = String(raw || '').trim().toLowerCase();
  if (!v || v === '*' || v === 'all') return MANAGE_ALL_PLATFORMS_KEY;
  if (v === 'wx' || v === 'weixin' || v === 'wechat') return 'wechat';
  if (v === 'dy' || v === 'tt' || v === 'toutiao' || v === 'douyin') return 'douyin';
  if (v === 'tap' || v === 'taptap') return 'taptap';
  if (v === 'hw' || v === 'huawei') return 'huawei';
  if (v === 'ks' || v === 'kuaishou') return 'kuaishou';
  if (v === 'web' || v === 'h5') return 'h5';
  if (v === 'anon' || v === 'anonymous' || v === 'local') return 'anon';
  return v.slice(0, 32);
}

/** 归一化权限列表，确保非空且去重。 */
export function normalizeGmPermissions(input?: unknown): string[] {
  if (!Array.isArray(input)) return ['*'];
  const cleaned = Array.from(
    new Set(
      input
        .map((item) => String(item || '').trim())
        .filter((item) => item.length > 0 && item.length <= 48),
    ),
  );
  if (cleaned.length === 0 || cleaned.includes('*')) return ['*'];
  return cleaned;
}

export interface GmAccountRecord {
  id: number;
  game_key: string;
  platform: string;
  account_type: GmAccountType;
  account_id: string;
  account_id_norm: string;
  label: string;
  role: GmRole;
  permissions: string[];
  enabled: boolean;
  expires_at: number | null;
  created_at: number;
  updated_at: number;
  last_hit_at: number | null;
  hit_count: number;
  /** 仅对 openid 记录生效：从身份档案/认领码反查出的已同步 UnionID（可直接一键转全局 GM） */
  resolved_union_id?: string;
  resolved_player_code?: string;
}

export interface ClientIdentitySummary {
  user_id: string;
  open_id: string;
  union_id: string;
  player_code: string;
  union_ready: boolean;
}

export interface ClientGmConfig {
  enabled: boolean;
  scope: GmMatchScope;
  matched_by: GmMatchedBy;
  role: GmRole | 'none';
  permissions: string[];
  label: string;
  expires_at: number | null;
}

export interface ClientReleaseControl {
  min_version: string;
  latest_version: string;
  force_update: boolean;
  maintenance_mode: boolean;
  notice: string;
  channel: string;
  trial_approved_version: string;
  gray_percent: number;
  in_gray_bucket: boolean;
  feature_flags: Record<string, boolean | number | string>;
  updated_at: number;
}

export interface ClientCrossPromoItem {
  rule_id: number;
  target_game_key: string;
  target_app_id: string;
  slot: string;
  title: string;
  subtitle: string;
  badge_text: string;
  gift_code: string;
  creative_id: string;
  campaign_id: string;
  utm_query: string;
  weight: number;
  min_cleared_stage: number;
}

export interface ClientGameConfigResponse {
  ok: true;
  schema_version: number;
  game_key: string;
  platform: string;
  server_time: number;
  ttl_sec: number;
  identity: ClientIdentitySummary;
  gm: ClientGmConfig;
  /** 自主可控运行时版本闸门与灰度开关（向后兼容增量字段） */
  release_control?: ClientReleaseControl;
  /** 工作室 15 游矩阵远程热配互推入口（向后兼容增量字段，无规则时为空数组） */
  cross_promo?: ClientCrossPromoItem[];
  /** 预留：后续通用功能开关统一挂载在此，客户端无需改接口。 */
  features: Record<string, boolean | number | string>;
}

export interface ClientClaimCodeResponse {
  ok: true;
  claim_code: string;
  expires_at: number;
  expires_in_sec: number;
  identity: ClientIdentitySummary;
}

export interface PlayerIdentityRecord {
  id: number;
  game_key: string;
  platform: string;
  open_id: string;
  user_id: string;
  union_id: string;
  player_code: string;
  device_brand: string;
  device_model: string;
  device_system: string;
  app_version: string;
  first_seen_at: number;
  last_seen_at: number;
}

export interface PendingClaimCodeRecord {
  code: string;
  game_key: string;
  platform: string;
  user_id: string;
  open_id: string;
  union_id: string;
  player_code: string;
  device_brand: string;
  device_model: string;
  device_system: string;
  app_version: string;
  created_at: number;
  expires_at: number;
  claimed_at: number | null;
  claimed_gm_id: number | null;
}

export interface RecentGameUser {
  user_id: string;
  open_id: string;
  union_id: string;
  player_code: string;
  account_id_norm: string;
  platform: string;
  device_brand: string;
  device_model: string;
  device_system: string;
  app_version: string;
  last_event_name: string;
  last_seen_ts: number;
  is_real_openid: boolean;
}

export interface GameIdentityHealthRow {
  game_key: string;
  display_name: string;
  has_wx_secret: boolean;
  has_dy_secret: boolean;
  events_7d_total_users: number;
  events_7d_openid_users: number;
  events_7d_anon_users: number;
  identity_total: number;
  identity_union_count: number;
  last_identity_seen_at: number | null;
}
