import {
  ApiOutlined,
  CheckCircleOutlined,
  CloudSyncOutlined,
  CopyOutlined,
  DeleteOutlined,
  EditOutlined,
  KeyOutlined,
  MobileOutlined,
  PlusOutlined,
  ReloadOutlined,
  RocketOutlined,
  SafetyCertificateOutlined,
  SearchOutlined,
  SwapOutlined,
  TeamOutlined,
} from '@ant-design/icons';
import {
  Alert,
  Badge,
  Button,
  Card,
  Col,
  Collapse,
  DatePicker,
  Descriptions,
  Form,
  Input,
  Modal,
  Popconfirm,
  Radio,
  Row,
  Select,
  Space,
  Statistic,
  Switch,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs, { type Dayjs } from 'dayjs';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import {
  GAME_MANAGE_SCHEMA_VERSION,
  GM_ACCOUNT_TYPE_OPTIONS,
  GM_PERMISSION_OPTIONS,
  GM_ROLE_OPTIONS,
  MANAGE_ALL_GAMES_KEY,
  MANAGE_ALL_PLATFORMS_KEY,
  MANAGE_PLATFORM_OPTIONS,
  type ClientGameConfigResponse,
  type GameIdentityHealthRow,
  type GmAccountRecord,
  type GmAccountType,
  type GmRole,
  type PendingClaimCodeRecord,
  type RecentGameUser,
} from '../../shared/game-manage';
import { ALL_GAMES, getGameDescriptor } from '../../shared/games';
import { GameIcon } from '../components/GameIcon';
import { ReleaseManagePanel } from '../components/ReleaseManagePanel';
import { TesterManagePanel } from '../components/TesterManagePanel';
import { WxMpMemberManagePanel } from '../components/WxMpMemberManagePanel';
import { fetchJson } from '../fetchJson';

const { Text, Paragraph } = Typography;

interface AccountsListResponse {
  ok: boolean;
  accounts?: GmAccountRecord[];
  error?: string;
}

interface RecentUsersResponse {
  ok: boolean;
  users?: RecentGameUser[];
}

interface ClaimCodesResponse {
  ok: boolean;
  claim_codes?: PendingClaimCodeRecord[];
  error?: string;
}

interface IdentityHealthResponse {
  ok: boolean;
  games?: GameIdentityHealthRow[];
  error?: string;
}

interface VerifyResponse {
  ok: boolean;
  client_response?: ClientGameConfigResponse;
  matched_records?: GmAccountRecord[];
  error?: string;
}

interface GmFormValues {
  game_key: string;
  platform: string;
  account_type: GmAccountType;
  account_id: string;
  label?: string;
  role: GmRole;
  permissions: string[];
  enabled: boolean;
  expires_at?: Dayjs | null;
}

const CLOUDBASE_BASE_URL =
  'https://rosa-env-d7grf78r5dbd37323.service.tcloudbase.com/game-analysis';
const PUBLISH_AUTH_LOGIN_URL =
  'https://rosa-env-d7grf78r5dbd37323.service.tcloudbase.com/publish-auth/v1/auth/login';
const CLOUDBASE_CONFIG_URL = `${CLOUDBASE_BASE_URL}/api/client/v1/game-config`;
const CLOUDBASE_CLAIM_URL = `${CLOUDBASE_BASE_URL}/api/client/v1/identity/claim-code`;
const PUBLIC_CONFIG_URL = 'https://luckygua.cn/game-analysis/api/client/v1/game-config';

const PERM_LABEL_MAP = new Map(GM_PERMISSION_OPTIONS.map((p) => [p.key, p.label]));
const PLATFORM_LABEL_MAP = new Map(MANAGE_PLATFORM_OPTIONS.map((p) => [p.value, p.label]));

function formatTs(ts: number | null | undefined): string {
  if (!ts) return '—';
  return dayjs(ts).format('YYYY-MM-DD HH:mm');
}

function formatRelativeTime(ts: number | null | undefined): string {
  if (!ts) return '—';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return `${diffSec} 秒前`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`;
  return dayjs(ts).format('MM-DD HH:mm');
}

function formatRemainSec(expiresAt: number): string {
  const sec = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000));
  if (sec <= 0) return '已过期';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}分${s}秒` : `${s}秒`;
}

function formatDeviceText(u: {
  device_brand?: string;
  device_model?: string;
  device_system?: string;
  app_version?: string;
}): string {
  const model = u.device_model || u.device_brand || '';
  const parts = [model, u.device_system, u.app_version ? `v${u.app_version}` : ''].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : '未知机型';
}

function copyText(text: string, tip: string): void {
  if (!navigator.clipboard) {
    message.info(text);
    return;
  }
  void navigator.clipboard.writeText(text).then(
    () => message.success(tip),
    () => message.warning('复制失败，请手动选中复制'),
  );
}

export function ManagePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialGame = searchParams.get('game') || 'all';
  const initialTab = searchParams.get('tab') || 'releases';

  const [activeTab, setActiveTab] = useState<string>(initialTab);
  const [gameFilter, setGameFilter] = useState<string>(initialGame);
  const [includeGlobal, setIncludeGlobal] = useState<boolean>(true);
  const [keyword, setKeyword] = useState<string>('');
  const [accounts, setAccounts] = useState<GmAccountRecord[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string>('');

  // 新增/编辑弹窗
  const [modalOpen, setModalOpen] = useState<boolean>(false);
  const [editing, setEditing] = useState<GmAccountRecord | null>(null);
  const [saving, setSaving] = useState<boolean>(false);
  const [form] = Form.useForm<GmFormValues>();
  const watchedGameKey = Form.useWatch('game_key', form);
  const watchedAccountType = Form.useWatch('account_type', form);
  const [modalRecentUsers, setModalRecentUsers] = useState<RecentGameUser[]>([]);
  const [modalRecentLoading, setModalRecentLoading] = useState<boolean>(false);

  // OpenID → UnionID 转换器弹窗与行级转换状态
  const [convertModalOpen, setConvertModalOpen] = useState<boolean>(false);
  const [convertInput, setConvertInput] = useState<string>('');
  const [convertGameKey, setConvertGameKey] = useState<string>('all');
  const [convertLoading, setConvertLoading] = useState<boolean>(false);
  const [convertingRowId, setConvertingRowId] = useState<number | null>(null);
  const [convertResult, setConvertResult] = useState<{
    found: boolean;
    open_id: string;
    union_id: string;
    game_key: string;
    player_code: string;
    device_model: string;
    last_seen_at: number | null;
    already_global_gm: boolean;
    hint: string;
  } | null>(null);

  // 真机认领码（6 位诊断码）
  const [claimCodes, setClaimCodes] = useState<PendingClaimCodeRecord[]>([]);
  const [claimLoading, setClaimLoading] = useState<boolean>(false);
  const [manualClaimCode, setManualClaimCode] = useState<string>('');
  const [manualClaimLabel, setManualClaimLabel] = useState<string>('');
  const [approvingCode, setApprovingCode] = useState<string>('');

  // 活跃真机按机型定位（存量老游戏零改包急救）
  const [lookupGame, setLookupGame] = useState<string>(
    initialGame !== 'all' && initialGame !== MANAGE_ALL_GAMES_KEY ? initialGame : 'biehuang',
  );
  const [lookupWindowMin, setLookupWindowMin] = useState<number>(60);
  const [lookupKeyword, setLookupKeyword] = useState<string>('');
  const [lookupIncludeAnon, setLookupIncludeAnon] = useState<boolean>(false);
  const [lookupUsers, setLookupUsers] = useState<RecentGameUser[]>([]);
  const [lookupLoading, setLookupLoading] = useState<boolean>(false);
  const [ingestingNow, setIngestingNow] = useState<boolean>(false);

  // 13 款游戏身份健康度
  const [healthRows, setHealthRows] = useState<GameIdentityHealthRow[]>([]);
  const [healthLoading, setHealthLoading] = useState<boolean>(false);

  // 在线联调器
  const [verifyGame, setVerifyGame] = useState<string>('biehuang');
  const [verifyPlatform, setVerifyPlatform] = useState<string>('wechat');
  const [verifyUserId, setVerifyUserId] = useState<string>('');
  const [verifyUnionId, setVerifyUnionId] = useState<string>('');
  const [verifying, setVerifying] = useState<boolean>(false);
  const [verifyResult, setVerifyResult] = useState<VerifyResponse | null>(null);

  const loadAccounts = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const params = new URLSearchParams();
      if (gameFilter && gameFilter !== 'all') {
        params.set('game', gameFilter);
        params.set('include_global', includeGlobal ? '1' : '0');
      }
      if (keyword.trim()) {
        params.set('keyword', keyword.trim());
      }
      const res = await fetchJson<AccountsListResponse>(`/api/manage/gm/accounts?${params.toString()}`);
      if (!res.ok) throw new Error(res.error || '加载 GM 账号失败');
      setAccounts(res.accounts || []);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [gameFilter, includeGlobal, keyword]);

  const loadClaimCodes = useCallback(async () => {
    setClaimLoading(true);
    try {
      const params = new URLSearchParams();
      if (gameFilter && gameFilter !== 'all' && gameFilter !== MANAGE_ALL_GAMES_KEY) {
        params.set('game', gameFilter);
      }
      const res = await fetchJson<ClaimCodesResponse>(`/api/manage/gm/claim-codes?${params.toString()}`);
      if (res.ok && res.claim_codes) {
        setClaimCodes(res.claim_codes);
      }
    } catch {
      // 忽略静默轮询异常
    } finally {
      setClaimLoading(false);
    }
  }, [gameFilter]);

  const loadLookupUsers = useCallback(async () => {
    if (!lookupGame) return;
    setLookupLoading(true);
    try {
      const params = new URLSearchParams({
        game: lookupGame,
        window_minutes: String(lookupWindowMin),
        include_anon: lookupIncludeAnon ? '1' : '0',
        limit: '30',
      });
      if (lookupKeyword.trim()) params.set('keyword', lookupKeyword.trim());
      const res = await fetchJson<RecentUsersResponse>(`/api/manage/gm/recent-users?${params.toString()}`);
      setLookupUsers(res.ok && res.users ? res.users : []);
    } catch {
      setLookupUsers([]);
    } finally {
      setLookupLoading(false);
    }
  }, [lookupGame, lookupWindowMin, lookupKeyword, lookupIncludeAnon]);

  const loadIdentityHealth = useCallback(async () => {
    setHealthLoading(true);
    try {
      const res = await fetchJson<IdentityHealthResponse>('/api/manage/gm/identity-health');
      if (res.ok && res.games) setHealthRows(res.games);
    } catch {
      // ignore
    } finally {
      setHealthLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAccounts();
    void loadClaimCodes();
  }, [loadAccounts, loadClaimCodes]);

  useEffect(() => {
    if (activeTab === 'claim') {
      void loadClaimCodes();
      void loadLookupUsers();
      void loadIdentityHealth();
    }
  }, [activeTab, loadClaimCodes, loadLookupUsers, loadIdentityHealth]);

  // 弹窗打开且选中具体游戏时，辅助拉取最近活跃玩家
  useEffect(() => {
    if (!modalOpen || editing) {
      setModalRecentUsers([]);
      return;
    }
    if (!watchedGameKey || watchedGameKey === MANAGE_ALL_GAMES_KEY) {
      setModalRecentUsers([]);
      return;
    }
    let cancelled = false;
    setModalRecentLoading(true);
    void fetchJson<RecentUsersResponse>(
      `/api/manage/gm/recent-users?game=${encodeURIComponent(watchedGameKey)}&limit=25`,
    )
      .then((res) => {
        if (!cancelled) setModalRecentUsers(res.ok && res.users ? res.users : []);
      })
      .catch(() => {
        if (!cancelled) setModalRecentUsers([]);
      })
      .finally(() => {
        if (!cancelled) setModalRecentLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [modalOpen, editing, watchedGameKey]);

  const handleGameFilterChange = (next: string) => {
    setGameFilter(next);
    const nextParams = new URLSearchParams(searchParams);
    if (!next || next === 'all') nextParams.delete('game');
    else nextParams.set('game', next);
    setSearchParams(nextParams, { replace: true });
    if (next && next !== 'all' && next !== MANAGE_ALL_GAMES_KEY) {
      setVerifyGame(next);
      setLookupGame(next);
    }
  };

  const openCreateModal = (prefill?: Partial<GmFormValues>) => {
    setEditing(null);
    const defaultGame =
      prefill?.game_key ??
      (gameFilter && gameFilter !== 'all' ? gameFilter : 'biehuang');
    const defaultType: GmAccountType =
      prefill?.account_type ?? (defaultGame === MANAGE_ALL_GAMES_KEY ? 'unionid' : 'openid');
    form.setFieldsValue({
      game_key: defaultGame,
      platform: prefill?.platform ?? (defaultType === 'unionid' ? 'wechat' : MANAGE_ALL_PLATFORMS_KEY),
      account_type: defaultType,
      account_id: prefill?.account_id ?? '',
      label: prefill?.label ?? '',
      role: prefill?.role ?? 'admin',
      permissions: prefill?.permissions ?? ['*'],
      enabled: prefill?.enabled ?? true,
      expires_at: prefill?.expires_at ?? null,
    });
    setModalOpen(true);
  };

  const openEditModal = (rec: GmAccountRecord) => {
    setEditing(rec);
    form.setFieldsValue({
      game_key: rec.game_key,
      platform: rec.platform,
      account_type: rec.account_type || 'openid',
      account_id: rec.account_id,
      label: rec.label,
      role: rec.role,
      permissions: rec.permissions.length > 0 ? rec.permissions : ['*'],
      enabled: rec.enabled,
      expires_at: rec.expires_at ? dayjs(rec.expires_at) : null,
    });
    setModalOpen(true);
  };

  const handleAccountTypeChange = (nextType: GmAccountType) => {
    if (!editing) {
      if (nextType === 'unionid') {
        form.setFieldValue('game_key', MANAGE_ALL_GAMES_KEY);
        if (form.getFieldValue('platform') === MANAGE_ALL_PLATFORMS_KEY) {
          form.setFieldValue('platform', 'wechat');
        }
      } else if (form.getFieldValue('game_key') === MANAGE_ALL_GAMES_KEY) {
        form.setFieldValue('game_key', lookupGame || 'biehuang');
      }
    }
  };

  const handlePermissionsChange = (vals: string[]) => {
    if (vals.length === 0) {
      form.setFieldValue('permissions', ['*']);
      return;
    }
    const prev: string[] = form.getFieldValue('permissions') || [];
    if (vals.includes('*') && !prev.includes('*')) {
      form.setFieldValue('permissions', ['*']);
    } else if (vals.includes('*') && vals.length > 1) {
      form.setFieldValue('permissions', vals.filter((v) => v !== '*'));
    }
  };

  const handleSave = async () => {
    const values = await form.validateFields();
    setSaving(true);
    try {
      const payload = {
        game_key: values.game_key,
        platform: values.platform,
        account_type: values.account_type,
        account_id: values.account_id.trim(),
        label: (values.label || '').trim(),
        role: values.role,
        permissions: values.permissions,
        enabled: values.enabled,
        expires_at: values.expires_at ? values.expires_at.valueOf() : null,
      };
      if (editing) {
        const res = await fetchJson<{ ok: boolean; error?: string }>(
          `/api/manage/gm/accounts/${editing.id}`,
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          },
        );
        if (!res.ok) throw new Error(res.error || '更新失败');
        message.success('GM 账号已更新');
      } else {
        const res = await fetchJson<{
          ok: boolean;
          created_count?: number;
          updated_count?: number;
          error?: string;
        }>('/api/manage/gm/accounts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (!res.ok) throw new Error(res.error || '保存失败');
        message.success(
          `已保存（新增 ${res.created_count || 0} 条，更新 ${res.updated_count || 0} 条）`,
        );
      }
      setModalOpen(false);
      await loadAccounts();
    } catch (e) {
      message.error(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const handleApproveClaimCode = async (
    code: string,
    targetMode: 'unionid_global' | 'game_openid',
    customLabel?: string,
  ) => {
    const cleaned = code.trim().replace(/\s+/g, '');
    if (!cleaned) {
      message.warning('请输入 6 位认领码');
      return;
    }
    setApprovingCode(`${cleaned}:${targetMode}`);
    try {
      const res = await fetchJson<{ ok: boolean; error?: string; record?: GmAccountRecord }>(
        `/api/manage/gm/claim-codes/${encodeURIComponent(cleaned)}/approve`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            target_mode: targetMode,
            label: customLabel?.trim() || undefined,
            role: 'admin',
            permissions: ['*'],
          }),
        },
      );
      if (!res.ok) throw new Error(res.error || '认领失败');
      message.success(
        targetMode === 'unionid_global'
          ? '已认领为「UnionID 全局 GM」，全游戏通用生效！'
          : '已认领为本游戏 GM，手机端切回前台或点刷新即可生效！',
      );
      setManualClaimCode('');
      setManualClaimLabel('');
      await Promise.all([loadAccounts(), loadClaimCodes()]);
    } catch (e) {
      message.error(e instanceof Error ? e.message : String(e));
    } finally {
      setApprovingCode('');
    }
  };

  const handleDeleteClaimCode = async (code: string) => {
    try {
      const res = await fetchJson<{ ok: boolean; error?: string }>(
        `/api/manage/gm/claim-codes/${encodeURIComponent(code)}`,
        { method: 'DELETE' },
      );
      if (!res.ok) throw new Error(res.error || '移除失败');
      await loadClaimCodes();
    } catch (e) {
      message.error(e instanceof Error ? e.message : String(e));
    }
  };

  const handleIngestNow = async () => {
    setIngestingNow(true);
    try {
      await fetchJson<{ ok?: boolean }>('/api/realtime/ingest-now', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ game: lookupGame }),
      });
      message.success('已拉取最新事件流，正在刷新活跃设备列表');
      await loadLookupUsers();
    } catch (e) {
      message.error(e instanceof Error ? e.message : '拉取事件失败');
    } finally {
      setIngestingNow(false);
    }
  };

  const handleQuickAddUserAsGm = async (
    u: RecentGameUser,
    mode: 'unionid_global' | 'game_openid',
  ) => {
    try {
      const isUnion = mode === 'unionid_global';
      if (isUnion && !u.union_id) {
        message.warning('该账号尚未获取到 UnionID');
        return;
      }
      const label = [u.device_model || u.device_brand || '真机设备', u.player_code ? `(${u.player_code})` : '']
        .filter(Boolean)
        .join(' ');
      const res = await fetchJson<{ ok: boolean; error?: string }>('/api/manage/gm/accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          game_key: isUnion ? MANAGE_ALL_GAMES_KEY : lookupGame,
          platform: u.platform || 'wechat',
          account_type: isUnion ? 'unionid' : 'openid',
          account_id: isUnion ? u.union_id : u.open_id || u.user_id,
          label,
          role: 'admin',
          permissions: ['*'],
          enabled: true,
        }),
      });
      if (!res.ok) throw new Error(res.error || '添加失败');
      message.success(isUnion ? '已设为全局 UnionID GM' : '已设为本游戏 GM');
      await loadAccounts();
    } catch (e) {
      message.error(e instanceof Error ? e.message : String(e));
    }
  };

  const handleToggleEnabled = async (rec: GmAccountRecord, enabled: boolean) => {
    try {
      const res = await fetchJson<{ ok: boolean; error?: string }>(
        `/api/manage/gm/accounts/${rec.id}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ enabled }),
        },
      );
      if (!res.ok) throw new Error(res.error || '切换失败');
      setAccounts((prev) => prev.map((item) => (item.id === rec.id ? { ...item, enabled } : item)));
      message.success(enabled ? '已启用该 GM 账号' : '已停用该 GM 账号');
    } catch (e) {
      message.error(e instanceof Error ? e.message : String(e));
    }
  };

  const handleDelete = async (rec: GmAccountRecord) => {
    try {
      const res = await fetchJson<{ ok: boolean; error?: string }>(
        `/api/manage/gm/accounts/${rec.id}`,
        { method: 'DELETE' },
      );
      if (!res.ok) throw new Error(res.error || '删除失败');
      message.success('已删除 GM 账号');
      await loadAccounts();
    } catch (e) {
      message.error(e instanceof Error ? e.message : String(e));
    }
  };

  const handleLookupUnionId = async (presetOpenId?: string, presetGameKey?: string) => {
    const targetOpen = (presetOpenId ?? convertInput).trim();
    const targetGame = presetGameKey ?? convertGameKey;
    if (!targetOpen) {
      message.warning('请输入要转换的 OpenID 或 8 位短码');
      return;
    }
    setConvertLoading(true);
    setConvertResult(null);
    try {
      const res = await fetchJson<{
        ok: boolean;
        found?: boolean;
        open_id?: string;
        union_id?: string;
        game_key?: string;
        player_code?: string;
        device_model?: string;
        last_seen_at?: number | null;
        already_global_gm?: boolean;
        hint?: string;
        error?: string;
      }>('/api/manage/gm/openid-to-unionid', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ open_id: targetOpen, game_key: targetGame }),
      });
      if (!res.ok) throw new Error(res.error || '查询失败');
      setConvertResult({
        found: Boolean(res.found),
        open_id: res.open_id || targetOpen,
        union_id: res.union_id || '',
        game_key: res.game_key || '',
        player_code: res.player_code || '',
        device_model: res.device_model || '',
        last_seen_at: res.last_seen_at ?? null,
        already_global_gm: Boolean(res.already_global_gm),
        hint: res.hint || '',
      });
    } catch (e) {
      message.error(e instanceof Error ? e.message : String(e));
    } finally {
      setConvertLoading(false);
    }
  };

  const handleConvertRowToUnionId = async (rec: GmAccountRecord) => {
    setConvertingRowId(rec.id);
    try {
      const res = await fetchJson<{
        ok: boolean;
        converted?: boolean;
        union_id?: string;
        hint?: string;
        error?: string;
      }>(`/api/manage/gm/accounts/${rec.id}/convert-to-unionid`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ replace_old: false }),
      });
      if (!res.ok) throw new Error(res.error || '转换失败');
      if (res.converted && res.union_id) {
        message.success(res.hint || `已转为全局 UnionID GM：${res.union_id}`);
        await loadAccounts();
      } else {
        setConvertInput(rec.account_id_norm);
        setConvertGameKey(rec.game_key || 'all');
        setConvertResult({
          found: false,
          open_id: rec.account_id_norm,
          union_id: '',
          game_key: rec.game_key,
          player_code: rec.resolved_player_code || '',
          device_model: rec.label || '',
          last_seen_at: null,
          already_global_gm: false,
          hint: res.hint || '该设备尚未上报 UnionID',
        });
        setConvertModalOpen(true);
      }
    } catch (e) {
      message.error(e instanceof Error ? e.message : String(e));
    } finally {
      setConvertingRowId(null);
    }
  };

  const handleAddConvertedUnionIdAsGm = async (unionId: string, label?: string) => {
    if (!unionId) return;
    try {
      const res = await fetchJson<{ ok: boolean; error?: string }>('/api/manage/gm/accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          game_key: MANAGE_ALL_GAMES_KEY,
          platform: 'wechat',
          account_type: 'unionid',
          account_id: unionId,
          label: label || '由 OpenID 转换的全局 GM',
          role: 'admin',
          permissions: ['*'],
          enabled: true,
        }),
      });
      if (!res.ok) throw new Error(res.error || '录入失败');
      message.success(`已录为全游戏全局 UnionID GM（${unionId}）！`);
      setConvertModalOpen(false);
      await loadAccounts();
    } catch (e) {
      message.error(e instanceof Error ? e.message : String(e));
    }
  };

  const handleVerify = async () => {
    if (!verifyUserId.trim() && !verifyUnionId.trim()) {
      message.warning('请输入要校验的 OpenID / 8位短码 或 UnionID');
      return;
    }
    setVerifying(true);
    try {
      const res = await fetchJson<VerifyResponse>('/api/manage/gm/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          game_key: verifyGame,
          platform: verifyPlatform,
          user_id: verifyUserId.trim() || undefined,
          union_id: verifyUnionId.trim() || undefined,
        }),
      });
      setVerifyResult(res);
    } catch (e) {
      message.error(e instanceof Error ? e.message : String(e));
    } finally {
      setVerifying(false);
    }
  };

  const stats = useMemo(() => {
    const now = Date.now();
    let activeCount = 0;
    let unionCount = 0;
    let openidCount = 0;
    let hitAccountCount = 0;
    for (const item of accounts) {
      const expired = item.expires_at != null && item.expires_at <= now;
      if (item.enabled && !expired) activeCount++;
      if (item.account_type === 'unionid') unionCount++;
      else openidCount++;
      if (item.hit_count > 0) hitAccountCount++;
    }
    return { activeCount, unionCount, openidCount, hitAccountCount };
  }, [accounts]);

  const gameScopeOptions = useMemo(
    () => [
      { value: 'all', label: '全部记录（不按游戏过滤）' },
      { value: MANAGE_ALL_GAMES_KEY, label: '仅看全局 GM（* 全部游戏生效）' },
      ...ALL_GAMES.map((g) => ({
        value: g.gameKey,
        label: `${g.displayName} (${g.gameKey})`,
      })),
    ],
    [],
  );

  const columns: ColumnsType<GmAccountRecord> = [
    {
      title: '适用游戏',
      dataIndex: 'game_key',
      width: 185,
      render: (gameKey: string, rec) => {
        if (gameKey === MANAGE_ALL_GAMES_KEY) {
          return (
            <Space direction="vertical" size={2}>
              <Tag color="gold" style={{ fontWeight: 600, marginInlineEnd: 0 }}>
                全部游戏（全局）
              </Tag>
              {rec.account_type !== 'unionid' && (
                <Tooltip title="微信/抖音 OpenID 按 AppID 隔离，配在全局 * 里无法匹配其它游戏，建议改用 UnionID">
                  <Tag color="warning" style={{ fontSize: 10, marginInlineEnd: 0 }}>
                    建议改用 UnionID
                  </Tag>
                </Tooltip>
              )}
            </Space>
          );
        }
        const desc = getGameDescriptor(gameKey);
        return (
          <Space size={8}>
            <GameIcon
              gameKey={gameKey}
              name={desc?.displayName || gameKey}
              className="manage-game-icon"
            />
            <div>
              <div style={{ fontWeight: 600, lineHeight: 1.25 }}>
                {desc?.displayName || gameKey}
              </div>
              <Text type="secondary" style={{ fontSize: 11 }}>
                {gameKey}
              </Text>
            </div>
          </Space>
        );
      },
    },
    {
      title: 'ID 类型 / 平台',
      key: 'type_plat',
      width: 136,
      render: (_, rec) => (
        <Space direction="vertical" size={4}>
          <Tag
            color={rec.account_type === 'unionid' ? 'purple' : 'geekblue'}
            style={{ marginInlineEnd: 0, fontWeight: 600 }}
          >
            {rec.account_type === 'unionid' ? 'UnionID 跨游' : 'OpenID 单游'}
          </Tag>
          <Tag
            color={rec.platform === MANAGE_ALL_PLATFORMS_KEY ? 'blue' : 'default'}
            style={{ marginInlineEnd: 0 }}
          >
            {PLATFORM_LABEL_MAP.get(rec.platform) || rec.platform}
          </Tag>
        </Space>
      ),
    },
    {
      title: '账号 ID（UnionID / OpenID）',
      dataIndex: 'account_id',
      width: 270,
      render: (_: string, rec) => (
        <div>
          <Space size={6}>
            <Text code style={{ fontSize: 12, wordBreak: 'break-all' }}>
              {rec.account_id}
            </Text>
            <Tooltip title="复制账号 ID">
              <Button
                type="text"
                size="small"
                icon={<CopyOutlined />}
                onClick={() => copyText(rec.account_id, '已复制账号 ID')}
              />
            </Tooltip>
          </Space>
          {rec.account_id_norm !== rec.account_id && (
            <div>
              <Text type="secondary" style={{ fontSize: 11 }}>
                归一化匹配键：{rec.account_id_norm}
              </Text>
            </div>
          )}
          {rec.account_type === 'openid' && rec.resolved_union_id && (
            <Space size={4} style={{ marginTop: 4 }}>
              <Tag color="purple" style={{ marginInlineEnd: 0, fontSize: 11 }}>
                已同步 UnionID
              </Tag>
              <Text code style={{ fontSize: 11 }}>
                {rec.resolved_union_id}
              </Text>
              <Button
                type="text"
                size="small"
                icon={<CopyOutlined />}
                onClick={() => copyText(rec.resolved_union_id!, '已复制对应 UnionID')}
              />
            </Space>
          )}
        </div>
      ),
    },
    {
      title: '备注',
      dataIndex: 'label',
      width: 150,
      render: (label: string) => label || <Text type="secondary">—</Text>,
    },
    {
      title: '角色 / 权限',
      key: 'role_perms',
      width: 200,
      render: (_, rec) => (
        <Space direction="vertical" size={4}>
          <Tag color={rec.role === 'admin' ? 'volcano' : 'cyan'}>
            {rec.role === 'admin' ? '超级 GM' : '测试员'}
          </Tag>
          <Space size={[4, 4]} wrap>
            {rec.permissions.map((perm) => (
              <Tag key={perm} style={{ marginInlineEnd: 0, fontSize: 11 }}>
                {perm === '*' ? '全部权限' : PERM_LABEL_MAP.get(perm) || perm}
              </Tag>
            ))}
          </Space>
        </Space>
      ),
    },
    {
      title: '有效期',
      dataIndex: 'expires_at',
      width: 135,
      render: (exp: number | null) => {
        if (!exp) return <Tag color="green">永久有效</Tag>;
        const expired = exp <= Date.now();
        return (
          <div>
            <Tag color={expired ? 'error' : 'processing'}>
              {expired ? '已过期' : '限时有效'}
            </Tag>
            <div style={{ fontSize: 11, color: '#64748b' }}>{formatTs(exp)}</div>
          </div>
        );
      },
    },
    {
      title: '客户端命中',
      key: 'hit',
      width: 135,
      render: (_, rec) => (
        <div>
          <div>
            <Badge
              status={rec.hit_count > 0 ? 'success' : 'default'}
              text={rec.hit_count > 0 ? `${rec.hit_count} 次` : '未命中'}
            />
          </div>
          <div style={{ fontSize: 11, color: '#64748b' }}>
            {rec.last_hit_at ? formatTs(rec.last_hit_at) : '等待真机校验'}
          </div>
        </div>
      ),
    },
    {
      title: '状态',
      dataIndex: 'enabled',
      width: 78,
      render: (enabled: boolean, rec) => (
        <Switch
          size="small"
          checked={enabled}
          checkedChildren="开"
          unCheckedChildren="关"
          onChange={(checked) => void handleToggleEnabled(rec, checked)}
        />
      ),
    },
    {
      title: '操作',
      key: 'actions',
      width: 215,
      fixed: 'right',
      render: (_, rec) => (
        <Space size={4}>
          {rec.account_type === 'openid' && (
            <Tooltip
              title={
                rec.resolved_union_id
                  ? `已同步 UnionID (${rec.resolved_union_id})，点击一键升级为全游戏全局 UnionID GM`
                  : '反查该 OpenID 对应的 UnionID 并一键升级为全游戏全局 GM'
              }
            >
              <Button
                type={rec.resolved_union_id ? 'primary' : 'default'}
                size="small"
                icon={<SwapOutlined />}
                loading={convertingRowId === rec.id}
                onClick={() => void handleConvertRowToUnionId(rec)}
              >
                转 UnionID
              </Button>
            </Tooltip>
          )}
          <Button type="link" size="small" icon={<EditOutlined />} onClick={() => openEditModal(rec)}>
            编辑
          </Button>
          <Popconfirm
            title="确定删除这条 GM 账号吗？"
            description="删除后该账号在客户端刷新权限后将失去 GM 入口。"
            okText="删除"
            cancelText="取消"
            onConfirm={() => void handleDelete(rec)}
          >
            <Button type="link" size="small" danger icon={<DeleteOutlined />}>
              删除
            </Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  const claimColumns: ColumnsType<PendingClaimCodeRecord> = [
    {
      title: '6 位认领码',
      dataIndex: 'code',
      width: 130,
      render: (code: string, rec) => (
        <div>
          <Text strong code style={{ fontSize: 16, letterSpacing: 1 }}>
            {code}
          </Text>
          <div style={{ fontSize: 11, color: '#64748b' }}>剩余 {formatRemainSec(rec.expires_at)}</div>
        </div>
      ),
    },
    {
      title: '来源游戏 / 平台',
      key: 'game',
      width: 175,
      render: (_, rec) => {
        const desc = getGameDescriptor(rec.game_key);
        return (
          <Space size={8}>
            <GameIcon
              gameKey={rec.game_key}
              name={desc?.displayName || rec.game_key}
              className="manage-game-icon"
            />
            <div>
              <div style={{ fontWeight: 600, fontSize: 13 }}>{desc?.displayName || rec.game_key}</div>
              <Tag style={{ fontSize: 10, marginInlineEnd: 0 }}>
                {PLATFORM_LABEL_MAP.get(rec.platform) || rec.platform}
              </Tag>
            </div>
          </Space>
        );
      },
    },
    {
      title: '真机机型 / 版本',
      key: 'device',
      width: 210,
      render: (_, rec) => (
        <div>
          <div style={{ fontWeight: 500 }}>{rec.device_model || rec.device_brand || '未知机型'}</div>
          <Text type="secondary" style={{ fontSize: 11 }}>
            {[rec.device_system, rec.app_version ? `v${rec.app_version}` : '', formatRelativeTime(rec.created_at)]
              .filter(Boolean)
              .join(' · ')}
          </Text>
        </div>
      ),
    },
    {
      title: '玩家身份（OpenID / UnionID / 短码）',
      key: 'identity',
      render: (_, rec) => (
        <Space direction="vertical" size={2}>
          <Space size={6} wrap>
            {rec.player_code && <Tag color="cyan">短码 {rec.player_code}</Tag>}
            {rec.union_id ? (
              <Tag color="purple">UnionID 就绪</Tag>
            ) : (
              <Tag>暂无 UnionID</Tag>
            )}
          </Space>
          <Text code style={{ fontSize: 11, wordBreak: 'break-all' }}>
            OpenID: {rec.open_id || rec.user_id || '—'}
          </Text>
          {rec.union_id && (
            <Text code style={{ fontSize: 11, wordBreak: 'break-all' }}>
              UnionID: {rec.union_id}
            </Text>
          )}
        </Space>
      ),
    },
    {
      title: '一键认领',
      key: 'action',
      width: 250,
      fixed: 'right',
      render: (_, rec) => (
        <Space wrap size={6}>
          {rec.union_id && (
            <Button
              type="primary"
              size="small"
              loading={approvingCode === `${rec.code}:unionid_global`}
              onClick={() => void handleApproveClaimCode(rec.code, 'unionid_global')}
            >
              认领为全局 UnionID GM
            </Button>
          )}
          <Button
            type={rec.union_id ? 'default' : 'primary'}
            size="small"
            loading={approvingCode === `${rec.code}:game_openid`}
            onClick={() => void handleApproveClaimCode(rec.code, 'game_openid')}
          >
            认领为本游 GM
          </Button>
          <Button
            type="text"
            size="small"
            danger
            onClick={() => void handleDeleteClaimCode(rec.code)}
          >
            移除
          </Button>
        </Space>
      ),
    },
  ];

  const lookupColumns: ColumnsType<RecentGameUser> = [
    {
      title: '最近活跃',
      dataIndex: 'last_seen_ts',
      width: 120,
      render: (ts: number, rec) => (
        <div>
          <div style={{ fontWeight: 600 }}>{formatRelativeTime(ts)}</div>
          <Text type="secondary" style={{ fontSize: 11 }}>
            {rec.last_event_name || '—'}
          </Text>
        </div>
      ),
    },
    {
      title: '手机机型 / 系统 / 版本',
      key: 'device',
      width: 220,
      render: (_, rec) => (
        <div>
          <div style={{ fontWeight: 500 }}>{rec.device_model || rec.device_brand || '未上报机型'}</div>
          <Text type="secondary" style={{ fontSize: 11 }}>
            {[rec.device_system, rec.app_version ? `v${rec.app_version}` : '', rec.platform]
              .filter(Boolean)
              .join(' · ')}
          </Text>
        </div>
      ),
    },
    {
      title: '账号身份（OpenID / 短码 / UnionID）',
      key: 'id',
      render: (_, rec) => (
        <Space direction="vertical" size={2}>
          <Space size={6} wrap>
            {rec.is_real_openid ? (
              <Tag color="green" style={{ marginInlineEnd: 0 }}>真实 OpenID</Tag>
            ) : (
              <Tag color="orange" style={{ marginInlineEnd: 0 }}>匿名 ID</Tag>
            )}
            {rec.player_code && (
              <Tag color="cyan" style={{ marginInlineEnd: 0 }}>短码 {rec.player_code}</Tag>
            )}
            {rec.union_id && (
              <Tag color="purple" style={{ marginInlineEnd: 0 }}>UnionID 已同步</Tag>
            )}
          </Space>
          <Space size={4}>
            <Text code style={{ fontSize: 11, wordBreak: 'break-all' }}>
              {rec.open_id || rec.user_id}
            </Text>
            <Button
              type="text"
              size="small"
              icon={<CopyOutlined />}
              onClick={() => copyText(rec.open_id || rec.user_id, '已复制 OpenID')}
            />
          </Space>
          {rec.union_id && (
            <Space size={4}>
              <Text type="secondary" style={{ fontSize: 11 }}>
                UnionID: {rec.union_id}
              </Text>
              <Button
                type="text"
                size="small"
                icon={<CopyOutlined />}
                onClick={() => copyText(rec.union_id, '已复制 UnionID')}
              />
            </Space>
          )}
        </Space>
      ),
    },
    {
      title: '快速操作',
      key: 'op',
      width: 210,
      fixed: 'right',
      render: (_, rec) => (
        <Space wrap size={6}>
          {rec.union_id && (
            <Button
              type="primary"
              size="small"
              onClick={() => void handleQuickAddUserAsGm(rec, 'unionid_global')}
            >
              + 全局 UnionID GM
            </Button>
          )}
          <Button
            size="small"
            type={rec.union_id ? 'default' : 'primary'}
            onClick={() => void handleQuickAddUserAsGm(rec, 'game_openid')}
          >
            + 本游 GM
          </Button>
        </Space>
      ),
    },
  ];

  const healthColumns: ColumnsType<GameIdentityHealthRow> = [
    {
      title: '游戏',
      dataIndex: 'game_key',
      width: 180,
      render: (gk: string, row) => (
        <Space size={8}>
          <GameIcon gameKey={gk} name={row.display_name} className="manage-game-icon" />
          <div>
            <div style={{ fontWeight: 600, fontSize: 13 }}>{row.display_name}</div>
            <Text type="secondary" style={{ fontSize: 11 }}>{gk}</Text>
          </div>
        </Space>
      ),
    },
    {
      title: '服务端登录密钥（免重配云函数）',
      key: 'secret',
      width: 190,
      render: (_, row) => (
        <Space size={6}>
          <Tag color={row.has_wx_secret ? 'green' : 'default'}>
            微信 {row.has_wx_secret ? '就绪' : '未配'}
          </Tag>
          <Tag color={row.has_dy_secret ? 'blue' : 'default'}>
            抖音 {row.has_dy_secret ? '就绪' : '未配'}
          </Tag>
        </Space>
      ),
    },
    {
      title: '近 7 天打点 OpenID 覆盖',
      key: 'ev',
      width: 220,
      render: (_, row) => {
        if (row.events_7d_total_users === 0) {
          return <Text type="secondary">近 7 天无事件</Text>;
        }
        const ratio = Math.round((row.events_7d_openid_users / row.events_7d_total_users) * 100);
        return (
          <Space size={6}>
            <Tag color={ratio >= 80 ? 'green' : ratio > 0 ? 'orange' : 'red'}>{ratio}%</Tag>
            <Text style={{ fontSize: 12 }}>
              OpenID {row.events_7d_openid_users} / 总 {row.events_7d_total_users}
            </Text>
          </Space>
        );
      },
    },
    {
      title: '统一身份档案 / UnionID',
      key: 'id',
      render: (_, row) => (
        <Space size={8}>
          <Text style={{ fontSize: 12 }}>档案 {row.identity_total}</Text>
          <Tag color={row.identity_union_count > 0 ? 'purple' : 'default'}>
            UnionID {row.identity_union_count}
          </Tag>
          {row.last_identity_seen_at && (
            <Text type="secondary" style={{ fontSize: 11 }}>
              最近 {formatRelativeTime(row.last_identity_seen_at)}
            </Text>
          )}
        </Space>
      ),
    },
  ];

  const sampleAuthSessionSnippet = `// 1) 可靠主路径（publish_sdk）：走独立 Serverless 云函数 publish-auth（绝不依赖 game-analysis 旁路）
import { PublishAuth, createAutoMiniGameAdapters } from '@gp/publish-sdk';
const adapters = createAutoMiniGameAdapters(); // 自动探测平台（先 tt 后 wx）
PublishAuth.init({ authBaseUrl: '${PUBLISH_AUTH_LOGIN_URL.replace('/v1/auth/login', '')}', gameKey: 'your_game_key', ...adapters });
const session = await PublishAuth.login();
// session => { userId: 'wx:xxx', openId, unionId, unionReady, token }

// 2) 纯旁路（game-analysis）：异步拉取 GM 权限与 8 位短码（经分重启/宕机时 fail-closed，不影响玩家登录）
const cfg = await GameManageClient.fetchGameConfig({
  gameKey: 'your_game_key',
  platform: session.platform,
  userId: session.userId,
  openId: session.openId,
  unionId: session.unionId,
  device: { brand, model, system },
  transport: adapters.transport,
});

// 3) 版本号连点 5 次 → 生成 5 分钟一次性 6 位诊断/认领码（合规中性提示，后台确认才授权）
const claim = await GameManageClient.requestClaimCode({
  gameKey: 'your_game_key',
  platform: session.platform,
  openId: session.openId,
  unionId: session.unionId,
  device: { brand, model, system },
  transport: adapters.transport,
});`;

  const sampleGameConfigJson = JSON.stringify(
    {
      ok: true,
      schema_version: GAME_MANAGE_SCHEMA_VERSION,
      game_key: verifyGame || 'biehuang',
      platform: verifyPlatform || 'wechat',
      server_time: 1796347200000,
      ttl_sec: 300,
      identity: {
        user_id: 'wx:o6_example_openid',
        open_id: 'o6_example_openid',
        union_id: 'oU_example_unionid',
        player_code: 'K7M3-9P2A',
        union_ready: true,
      },
      gm: {
        enabled: true,
        scope: 'global',
        matched_by: 'unionid',
        role: 'admin',
        permissions: ['*'],
        label: '胡毅真机微信',
        expires_at: null,
      },
      features: {},
    },
    null,
    2,
  );

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Card size="small">
        <Row gutter={[16, 12]} align="middle" justify="space-between">
          <Col>
            <Space wrap size={12}>
              <Space size={8}>
                <SafetyCertificateOutlined style={{ fontSize: 18, color: '#0f766e' }} />
                <Text strong style={{ fontSize: 15 }}>
                  通用游戏管理中心
                </Text>
                <Tag color="teal">标准协议 v{GAME_MANAGE_SCHEMA_VERSION}</Tag>
                <Tag color="purple">UnionID + 认领码已就绪</Tag>
              </Space>
              <Select
                value={gameFilter}
                onChange={handleGameFilterChange}
                style={{ minWidth: 240 }}
                options={gameScopeOptions}
              />
              {gameFilter !== 'all' && gameFilter !== MANAGE_ALL_GAMES_KEY && (
                <Space size={6}>
                  <Switch size="small" checked={includeGlobal} onChange={setIncludeGlobal} />
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    同时显示全局 GM (*)
                  </Text>
                </Space>
              )}
            </Space>
          </Col>
          <Col>
            <Space wrap>
              <Button
                icon={<ReloadOutlined />}
                onClick={() => {
                  void loadAccounts();
                  void loadClaimCodes();
                }}
                loading={loading}
              >
                刷新
              </Button>
              <Button
                icon={<MobileOutlined />}
                onClick={() => setActiveTab('claim')}
              >
                真机认领{claimCodes.length > 0 ? ` (${claimCodes.length})` : ''}
              </Button>
              <Button
                icon={<SwapOutlined />}
                onClick={() => {
                  setConvertResult(null);
                  setConvertModalOpen(true);
                }}
              >
                OpenID 转 UnionID
              </Button>
              <Button type="primary" icon={<PlusOutlined />} onClick={() => openCreateModal()}>
                新增 GM 账号
              </Button>
            </Space>
          </Col>
        </Row>
      </Card>

      <Row gutter={[12, 12]}>
        <Col xs={12} md={6}>
          <Card size="small">
            <Statistic title="当前生效 GM 账号" value={stats.activeCount} suffix={`/ ${accounts.length}`} />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small">
            <Statistic
              title="UnionID 跨游戏 GM"
              value={stats.unionCount}
              valueStyle={{ color: '#722ed1' }}
            />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small">
            <Statistic title="单游戏 OpenID GM" value={stats.openidCount} />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small" hoverable onClick={() => setActiveTab('claim')}>
            <Statistic
              title="待认领真机（5分钟内）"
              value={claimCodes.length}
              suffix="台"
              valueStyle={{ color: claimCodes.length > 0 ? '#0f766e' : undefined }}
            />
          </Card>
        </Col>
      </Row>

      {loadError && <Alert type="error" showIcon message={loadError} />}

      <Card>
        <Tabs
          activeKey={activeTab}
          onChange={(nextKey) => {
            setActiveTab(nextKey);
            const next = new URLSearchParams(searchParams);
            next.set('tab', nextKey);
            setSearchParams(next, { replace: true });
          }}
          items={[
            {
              key: 'releases',
              label: (
                <Space size={6}>
                  <RocketOutlined />
                  <span>版本管理与发外网</span>
                </Space>
              ),
              children: <ReleaseManagePanel gameFilter={gameFilter} />,
            },
            {
              key: 'testers',
              label: (
                <Space size={6}>
                  <TeamOutlined />
                  <span>成员管理（MP 全权 + 体验）</span>
                </Space>
              ),
              children: (
                <Space direction="vertical" size={20} style={{ width: '100%' }}>
                  <WxMpMemberManagePanel />
                  <TesterManagePanel />
                </Space>
              ),
            },
            {
              key: 'gm',
              label: (
                <Space size={6}>
                  <SafetyCertificateOutlined />
                  <span>GM 账号管理（UnionID 核心）</span>
                </Space>
              ),
              children: (
                <Space direction="vertical" size={12} style={{ width: '100%' }}>
                  <Row gutter={12} align="middle" justify="space-between">
                    <Col flex="380px">
                      <Input.Search
                        allowClear
                        placeholder="按 UnionID / OpenID / 备注 / gameKey 过滤"
                        prefix={<SearchOutlined />}
                        value={keyword}
                        onChange={(e) => setKeyword(e.target.value)}
                        onSearch={() => void loadAccounts()}
                      />
                    </Col>
                    <Col>
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        核心规则：<b>UnionID 命中优先（跨 14 款游戏一键通吃）</b>；客户端主路径仍以 OpenID 非阻塞放行，未下发 UnionID 时自动回退单游戏 OpenID 匹配。
                      </Text>
                    </Col>
                  </Row>

                  <Table<GmAccountRecord>
                    rowKey="id"
                    size="small"
                    loading={loading}
                    columns={columns}
                    dataSource={accounts}
                    scroll={{ x: 1320 }}
                    pagination={{ pageSize: 20, showSizeChanger: false }}
                    locale={{
                      emptyText: '暂无 GM 账号，可切到「真机认领 & 活跃定位」一键认领，或点击右上角手动添加。',
                    }}
                  />
                </Space>
              ),
            },
            {
              key: 'claim',
              label: (
                <Space size={6}>
                  <MobileOutlined />
                  <span>真机认领 & 活跃定位</span>
                  {claimCodes.length > 0 && <Badge count={claimCodes.length} size="small" />}
                </Space>
              ),
              children: (
                <Space direction="vertical" size={16} style={{ width: '100%' }}>
                  <Alert
                    type="info"
                    showIcon
                    message="三种合规拿号路径（从最快到零改包兜底）"
                    description={
                      <ul style={{ margin: '4px 0 0', paddingLeft: 18, fontSize: 12 }}>
                        <li>
                          <b>方式 1（已试点：宋江别慌张等新标准）</b>：手机端打开设置页 → <b>连点底部版本号 5 次</b> → 弹出 6 位诊断编号，下方直接一键认领为「本游 OpenID GM」或「全局 UnionID GM」，全程无需复制 28 位乱码。
                        </li>
                        <li>
                          <b>方式 2（全局 UnionID 治本）</b>：同主体微信小游戏绑定同一开放平台 + 内部测试微信号关注同主体公众号 → 静默登录自动带出同一 UnionID，配 1 条全局 GM 后全部微信小游戏自动生效。
                        </li>
                        <li>
                          <b>方式 3（存量老游戏零改包急救）</b>：手机打开任意老游戏切一下 → 下方「按机型定位活跃真机」点<b>立即拉取事件</b>，按自己手机机型与「几秒前活跃」直接锁定 OpenID。
                        </li>
                      </ul>
                    }
                  />

                  <Card
                    size="small"
                    title={
                      <Space size={8}>
                        <KeyOutlined style={{ color: '#0f766e' }} />
                        <span>6 位真机认领码（5 分钟有效 · 后台确认才生效）</span>
                      </Space>
                    }
                    extra={
                      <Button size="small" icon={<ReloadOutlined />} loading={claimLoading} onClick={() => void loadClaimCodes()}>
                        刷新待认领列表
                      </Button>
                    }
                  >
                    <Space direction="vertical" size={12} style={{ width: '100%' }}>
                      <Space wrap>
                        <Input
                          style={{ width: 180 }}
                          placeholder="输入 6 位认领码"
                          maxLength={8}
                          value={manualClaimCode}
                          onChange={(e) => setManualClaimCode(e.target.value)}
                        />
                        <Input
                          style={{ width: 220 }}
                          placeholder="备注名（可选，如：胡毅 iPhone）"
                          value={manualClaimLabel}
                          onChange={(e) => setManualClaimLabel(e.target.value)}
                        />
                        <Button
                          type="primary"
                          loading={approvingCode === `${manualClaimCode.trim()}:unionid_global`}
                          onClick={() => void handleApproveClaimCode(manualClaimCode, 'unionid_global', manualClaimLabel)}
                        >
                          按 UnionID 全局认领
                        </Button>
                        <Button
                          loading={approvingCode === `${manualClaimCode.trim()}:game_openid`}
                          onClick={() => void handleApproveClaimCode(manualClaimCode, 'game_openid', manualClaimLabel)}
                        >
                          按本游 OpenID 认领
                        </Button>
                      </Space>

                      <Table<PendingClaimCodeRecord>
                        rowKey="code"
                        size="small"
                        loading={claimLoading}
                        columns={claimColumns}
                        dataSource={claimCodes}
                        scroll={{ x: 1080 }}
                        pagination={false}
                        locale={{
                          emptyText: '当前 5 分钟内暂无待认领设备。可在《宋江别慌张》设置页连点版本号 5 次生成 6 位编号。',
                        }}
                      />
                    </Space>
                  </Card>

                  <Card
                    size="small"
                    title="按机型定位活跃真机（存量老游戏零改包快速捞 OpenID）"
                    extra={
                      <Space>
                        <Button
                          size="small"
                          icon={<CloudSyncOutlined />}
                          loading={ingestingNow}
                          onClick={() => void handleIngestNow()}
                        >
                          立即拉取最新事件
                        </Button>
                        <Button
                          size="small"
                          icon={<ReloadOutlined />}
                          loading={lookupLoading}
                          onClick={() => void loadLookupUsers()}
                        >
                          刷新
                        </Button>
                      </Space>
                    }
                  >
                    <Space direction="vertical" size={12} style={{ width: '100%' }}>
                      <Space wrap>
                        <Select
                          style={{ width: 220 }}
                          value={lookupGame}
                          onChange={setLookupGame}
                          options={ALL_GAMES.map((g) => ({
                            value: g.gameKey,
                            label: `${g.displayName} (${g.gameKey})`,
                          }))}
                        />
                        <Select
                          style={{ width: 140 }}
                          value={lookupWindowMin}
                          onChange={setLookupWindowMin}
                          options={[
                            { value: 10, label: '最近 10 分钟' },
                            { value: 60, label: '最近 1 小时' },
                            { value: 1440, label: '最近 24 小时' },
                            { value: 20160, label: '最近 14 天' },
                          ]}
                        />
                        <Input.Search
                          allowClear
                          style={{ width: 260 }}
                          placeholder="搜机型（如 iPhone / Mate）或 ID / 短码"
                          value={lookupKeyword}
                          onChange={(e) => setLookupKeyword(e.target.value)}
                          onSearch={() => void loadLookupUsers()}
                        />
                        <Space size={6}>
                          <Switch size="small" checked={lookupIncludeAnon} onChange={setLookupIncludeAnon} />
                          <Text type="secondary" style={{ fontSize: 12 }}>
                            包含匿名 ID
                          </Text>
                        </Space>
                      </Space>

                      <Table<RecentGameUser>
                        rowKey={(r) => `${r.platform}:${r.open_id || r.user_id}`}
                        size="small"
                        loading={lookupLoading}
                        columns={lookupColumns}
                        dataSource={lookupUsers}
                        scroll={{ x: 960 }}
                        pagination={{ pageSize: 10, showSizeChanger: false }}
                        locale={{
                          emptyText: '该时间窗内暂无活跃账号，可放宽时间窗或先点右上角「立即拉取最新事件」。',
                        }}
                      />
                    </Space>
                  </Card>

                  <Card
                    size="small"
                    title="全工作室游戏身份接入健康度（近 7 天 OpenID / UnionID 体检）"
                    extra={
                      <Button size="small" icon={<ReloadOutlined />} loading={healthLoading} onClick={() => void loadIdentityHealth()}>
                        重新体检
                      </Button>
                    }
                  >
                    <Table<GameIdentityHealthRow>
                      rowKey="game_key"
                      size="small"
                      loading={healthLoading}
                      columns={healthColumns}
                      dataSource={healthRows}
                      pagination={false}
                      scroll={{ x: 860 }}
                    />
                  </Card>
                </Space>
              ),
            },
            {
              key: 'standard',
              label: (
                <Space size={6}>
                  <ApiOutlined />
                  <span>在线联调 & 通用接入标准</span>
                </Space>
              ),
              children: (
                <Row gutter={[16, 16]}>
                  <Col xs={24} lg={10}>
                    <Card
                      size="small"
                      title="模拟客户端校验（不增加生产命中计数）"
                      extra={<Tag color="blue">v{GAME_MANAGE_SCHEMA_VERSION}</Tag>}
                    >
                      <Space direction="vertical" size={12} style={{ width: '100%' }}>
                        <div>
                          <Text type="secondary" style={{ fontSize: 12 }}>
                            目标游戏（game_key）
                          </Text>
                          <Select
                            style={{ width: '100%', marginTop: 4 }}
                            value={verifyGame}
                            onChange={setVerifyGame}
                            options={ALL_GAMES.map((g) => ({
                              value: g.gameKey,
                              label: `${g.displayName} (${g.gameKey})`,
                            }))}
                          />
                        </div>
                        <div>
                          <Text type="secondary" style={{ fontSize: 12 }}>
                            客户端平台（platform）
                          </Text>
                          <Select
                            style={{ width: '100%', marginTop: 4 }}
                            value={verifyPlatform}
                            onChange={setVerifyPlatform}
                            options={MANAGE_PLATFORM_OPTIONS.filter(
                              (p) => p.value !== MANAGE_ALL_PLATFORMS_KEY,
                            )}
                          />
                        </div>
                        <div>
                          <Text type="secondary" style={{ fontSize: 12 }}>
                            OpenID / user_id / 8 位短码（可选）
                          </Text>
                          <Input
                            style={{ marginTop: 4 }}
                            placeholder="例如 o6_bmjrPTlm6... / wx:o6_... / K7M3-9P2A"
                            value={verifyUserId}
                            onChange={(e) => setVerifyUserId(e.target.value)}
                            onPressEnter={() => void handleVerify()}
                          />
                        </div>
                        <div>
                          <Text type="secondary" style={{ fontSize: 12 }}>
                            UnionID（可选，用于验证跨游戏全局命中）
                          </Text>
                          <Input
                            style={{ marginTop: 4 }}
                            placeholder="例如 oU_xxxxx 或 wxu:oU_xxxxx"
                            value={verifyUnionId}
                            onChange={(e) => setVerifyUnionId(e.target.value)}
                            onPressEnter={() => void handleVerify()}
                          />
                        </div>
                        <Button
                          type="primary"
                          icon={<CheckCircleOutlined />}
                          loading={verifying}
                          onClick={() => void handleVerify()}
                          block
                        >
                          模拟调用 /api/client/v1/game-config
                        </Button>

                        {verifyResult && (
                          <Space direction="vertical" size={8} style={{ width: '100%' }}>
                            <Alert
                              showIcon
                              type={verifyResult.client_response?.gm.enabled ? 'success' : 'warning'}
                              message={
                                verifyResult.client_response?.gm.enabled
                                  ? `命中 GM 权限（来源：${
                                      verifyResult.client_response.gm.scope === 'global'
                                        ? '全局通配'
                                        : '当前游戏'
                                    } · 凭据：${
                                      verifyResult.client_response.gm.matched_by === 'unionid'
                                        ? 'UnionID'
                                        : 'OpenID'
                                    } · 角色：${verifyResult.client_response.gm.role}）`
                                  : '未命中任何有效 GM 规则（客户端将隐藏 GM 入口）'
                              }
                            />
                            <pre className="manage-code-block">
                              {JSON.stringify(verifyResult.client_response, null, 2)}
                            </pre>
                          </Space>
                        )}
                      </Space>
                    </Card>
                  </Col>

                  <Col xs={24} lg={14}>
                    <Card size="small" title="所有游戏通用身份与管理标准（Game Manage Standard v1）">
                      <Descriptions size="small" column={1} bordered>
                        <Descriptions.Item label="1. 可靠主路径登录（独立仓 publish_sdk）">
                          <Space wrap>
                            <Text code style={{ fontSize: 12 }}>{PUBLISH_AUTH_LOGIN_URL}</Text>
                            <Button
                              size="small"
                              icon={<CopyOutlined />}
                              onClick={() => copyText(PUBLISH_AUTH_LOGIN_URL, '已复制 publish-auth 登录地址')}
                            >
                              复制
                            </Button>
                          </Space>
                          <div style={{ fontSize: 11, color: '#64748b', marginTop: 4 }}>
                            由独立仓库 <code>publish_sdk</code> 部署的无状态高可靠 SCF 云函数承担，与 <code>game-analysis</code> 彻底物理隔离（经分重启/发版绝不影响登录）。已有独立云函数且需持有 <code>session_key</code> 的游戏（如 <code>biehuang-api</code>）继续走原云函数并透传 <code>unionId</code>。
                          </div>
                        </Descriptions.Item>
                        <Descriptions.Item label="2. 旁路配置与 GM 校验（game-analysis）">
                          <Space wrap>
                            <Text code style={{ fontSize: 12 }}>{CLOUDBASE_CONFIG_URL}</Text>
                            <Button
                              size="small"
                              icon={<CopyOutlined />}
                              onClick={() => copyText(CLOUDBASE_CONFIG_URL, '已复制 game-config 地址')}
                            >
                              复制
                            </Button>
                          </Space>
                          <div style={{ fontSize: 11, color: '#64748b', marginTop: 4 }}>
                            纯旁路异步非阻塞接口（fail-closed）；备用公网地址：<Text code style={{ fontSize: 11 }}>{PUBLIC_CONFIG_URL}</Text>。透传主路径拿到的 <code>open_id</code> + <code>union_id</code>，服务端自动分配 8 位短码并做 UnionID/OpenID 双重匹配。
                          </div>
                        </Descriptions.Item>
                        <Descriptions.Item label="3. 6 位真机认领码（版本号连点 5 次）">
                          <Space wrap>
                            <Text code style={{ fontSize: 12 }}>{CLOUDBASE_CLAIM_URL}</Text>
                            <Button
                              size="small"
                              icon={<CopyOutlined />}
                              onClick={() => copyText(CLOUDBASE_CLAIM_URL, '已复制 claim-code 地址')}
                            >
                              复制
                            </Button>
                          </Space>
                          <div style={{ fontSize: 11, color: '#64748b', marginTop: 4 }}>
                            生成 5 分钟一次性 6 位编号，客户端仅展示中性「诊断编号（请提供给客服人员）」，必须在本后台人工确认才生效，100% 过审且 fail-closed。
                          </div>
                        </Descriptions.Item>
                        <Descriptions.Item label="4. 微信 / 抖音 UnionID 跨游戏生效条件">
                          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12 }}>
                            <li><b>微信</b>：① 同主体小游戏全部绑定到同一微信开放平台；② 绑定一个同主体公众号，内部测试/研发微信号关注一次该公众号 → 此后全部小游戏静默登录自动带出同一 UnionID，无任何弹窗。</li>
                            <li><b>抖音</b>：同主体小游戏绑定同一抖音开放平台后，非匿名 <code>tt.login</code> 换取自动返回同一 UnionID。</li>
                          </ul>
                        </Descriptions.Item>
                      </Descriptions>

                      <Paragraph strong style={{ marginTop: 12, marginBottom: 6, fontSize: 12 }}>
                        主/旁路标准接入（登录走 @gp/publish-sdk，旁路管控走 @gp/analytics-sdk；Unity 参考 publish_sdk/packages/sdk-unity 与 code_2/GameManage.cs）
                      </Paragraph>
                      <pre className="manage-code-block">{sampleAuthSessionSnippet}</pre>

                      <Paragraph strong style={{ marginTop: 12, marginBottom: 6, fontSize: 12 }}>
                        标准响应体（schema_version = 1，兼容 UnionID + 短码档案）
                      </Paragraph>
                      <pre className="manage-code-block">{sampleGameConfigJson}</pre>
                    </Card>
                  </Col>
                </Row>
              ),
            },
          ]}
        />
      </Card>

      <Modal
        title={editing ? '编辑 GM 账号' : '新增 GM 账号'}
        open={modalOpen}
        onCancel={() => setModalOpen(false)}
        onOk={() => void handleSave()}
        confirmLoading={saving}
        okText="保存"
        cancelText="取消"
        width={560}
        destroyOnHidden
      >
        <Form<GmFormValues> form={form} layout="vertical">
          <Form.Item
            label="适用范围"
            name="game_key"
            rules={[{ required: true, message: '请选择适用游戏' }]}
          >
            <Select
              onChange={(nextGame: string) => {
                if (editing) return;
                if (nextGame === MANAGE_ALL_GAMES_KEY) {
                  form.setFieldValue('account_type', 'unionid');
                  if (form.getFieldValue('platform') === MANAGE_ALL_PLATFORMS_KEY) {
                    form.setFieldValue('platform', 'wechat');
                  }
                } else {
                  form.setFieldValue('account_type', 'openid');
                }
              }}
              options={[
                { value: MANAGE_ALL_GAMES_KEY, label: '全部游戏（全局 · 用 UnionID 跨全游戏生效）' },
                ...ALL_GAMES.map((g) => ({
                  value: g.gameKey,
                  label: `${g.displayName} (${g.gameKey}) · 单游戏 OpenID`,
                })),
              ]}
            />
          </Form.Item>

          {watchedGameKey === MANAGE_ALL_GAMES_KEY && watchedAccountType === 'openid' && (
            <Alert
              type="warning"
              showIcon
              style={{ marginBottom: 12 }}
              message="全局 (*) 规则需要用 UnionID 才能跨游戏生效；单游戏 OpenID 请上方改选具体游戏，或在高级设置中切换为 UnionID。"
            />
          )}

          {!editing && watchedGameKey && watchedGameKey !== MANAGE_ALL_GAMES_KEY && (
            <Form.Item label="点选近期活跃设备（选完自动填入完整纯 OpenID）">
              <Select
                allowClear
                showSearch
                optionFilterProp="label"
                loading={modalRecentLoading}
                placeholder={
                  modalRecentUsers.length > 0
                    ? '搜机型或短码，点一下自动填入下方'
                    : '暂无近期活跃记录，可直接粘贴 ID 或去「真机认领」Tab'
                }
                options={modalRecentUsers.map((u) => ({
                  value: u.open_id || u.user_id,
                  label: `${formatDeviceText(u)} · ${u.player_code ? `[${u.player_code}] ` : ''}${u.open_id || u.user_id}${u.union_id ? ' · UnionID就绪' : ''} · ${formatRelativeTime(u.last_seen_ts)}`,
                }))}
                onSelect={(selectedOpenId: string) => {
                  const matched = modalRecentUsers.find(
                    (u) => (u.open_id || u.user_id) === selectedOpenId,
                  );
                  const val =
                    watchedAccountType === 'unionid' && matched?.union_id
                      ? matched.union_id
                      : selectedOpenId;
                  const prev = String(form.getFieldValue('account_id') || '').trim();
                  const lines = prev ? prev.split(/[\r\n]+/).map((s) => s.trim()).filter(Boolean) : [];
                  if (!lines.includes(val)) {
                    form.setFieldValue('account_id', lines.length > 0 ? `${prev}\n${val}` : val);
                  }
                  if (!String(form.getFieldValue('label') || '').trim() && matched) {
                    const autoLabel = matched.device_model || matched.device_brand || '';
                    if (autoLabel) form.setFieldValue('label', autoLabel);
                  }
                }}
              />
            </Form.Item>
          )}

          <Form.Item
            label={
              watchedAccountType === 'unionid'
                ? 'UnionID 或 8 位玩家短码（无需加前缀）'
                : 'OpenID 或 8 位玩家短码（无需加 wx: 前缀）'
            }
            name="account_id"
            rules={[{ required: true, message: '请输入账号 ID 或 8 位短码' }]}
            extra={
              watchedAccountType === 'unionid'
                ? '直接贴纯 UnionID 或 8 位短码（如 YC9Y-4TUY），支持换行批量添加。'
                : '直接贴纯 OpenID 或 8 位短码（如 YC9Y-4TUY）即可，不用手敲 wx:（带了也会自动兼容）。'
            }
          >
            {editing ? (
              <Input placeholder="输入纯 ID 或 8 位短码" />
            ) : (
              <Input.TextArea
                rows={2}
                placeholder={
                  watchedAccountType === 'unionid'
                    ? '粘贴纯 UnionID 或 8 位短码（如 YC9Y-4TUY）'
                    : '粘贴纯 OpenID 或 8 位短码（如 YC9Y-4TUY），无需 wx: 开头'
                }
              />
            )}
          </Form.Item>

          <Form.Item label="备注（可选）" name="label">
            <Input placeholder="例如：胡毅真机 / QA测试机1" maxLength={120} />
          </Form.Item>

          <Collapse
            size="small"
            ghost
            style={{ marginBottom: 4, background: '#f8fafc', borderRadius: 8 }}
            items={[
              {
                key: 'advanced',
                forceRender: true,
                label: (
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    高级设置（默认：超级 GM · 全部权限 · 永久有效 ·{' '}
                    {watchedAccountType === 'unionid' ? 'UnionID' : 'OpenID'}）
                  </Text>
                ),
                children: (
                  <Space direction="vertical" size={8} style={{ width: '100%' }}>
                    <Row gutter={12}>
                      <Col span={14}>
                        <Form.Item
                          label="凭据类型"
                          name="account_type"
                          rules={[{ required: true, message: '请选择账号类型' }]}
                          style={{ marginBottom: 8 }}
                        >
                          <Radio.Group
                            size="small"
                            optionType="button"
                            buttonStyle="solid"
                            onChange={(e) => handleAccountTypeChange(e.target.value as GmAccountType)}
                            options={GM_ACCOUNT_TYPE_OPTIONS.map((opt) => ({
                              value: opt.value,
                              label: opt.value === 'unionid' ? 'UnionID (全局)' : 'OpenID (单游)',
                            }))}
                          />
                        </Form.Item>
                      </Col>
                      <Col span={10}>
                        <Form.Item
                          label="适用平台"
                          name="platform"
                          rules={[{ required: true, message: '请选择适用平台' }]}
                          style={{ marginBottom: 8 }}
                        >
                          <Select size="small" options={MANAGE_PLATFORM_OPTIONS} />
                        </Form.Item>
                      </Col>
                    </Row>

                    <Row gutter={12}>
                      <Col span={10}>
                        <Form.Item
                          label="GM 角色"
                          name="role"
                          rules={[{ required: true, message: '请选择角色' }]}
                          style={{ marginBottom: 8 }}
                        >
                          <Select
                            size="small"
                            options={GM_ROLE_OPTIONS.map((r) => ({
                              value: r.value,
                              label: r.label,
                            }))}
                          />
                        </Form.Item>
                      </Col>
                      <Col span={14}>
                        <Form.Item
                          label="授予能力"
                          name="permissions"
                          rules={[{ required: true, message: '请至少选择一项权限' }]}
                          style={{ marginBottom: 8 }}
                        >
                          <Select
                            size="small"
                            mode="multiple"
                            onChange={handlePermissionsChange}
                            options={GM_PERMISSION_OPTIONS.map((p) => ({
                              value: p.key,
                              label: p.label,
                            }))}
                          />
                        </Form.Item>
                      </Col>
                    </Row>

                    <Row gutter={12} align="middle">
                      <Col span={16}>
                        <Form.Item
                          label="过期时间（留空永久有效）"
                          name="expires_at"
                          style={{ marginBottom: 0 }}
                        >
                          <DatePicker
                            size="small"
                            showTime
                            style={{ width: '100%' }}
                            placeholder="不选则永久有效"
                            format="YYYY-MM-DD HH:mm"
                          />
                        </Form.Item>
                      </Col>
                      <Col span={8}>
                        <Form.Item
                          label="立即启用"
                          name="enabled"
                          valuePropName="checked"
                          style={{ marginBottom: 0 }}
                        >
                          <Switch size="small" checkedChildren="启用" unCheckedChildren="停用" />
                        </Form.Item>
                      </Col>
                    </Row>
                  </Space>
                ),
              },
            ]}
          />
        </Form>
      </Modal>

      <Modal
        open={convertModalOpen}
        title={
          <Space size={8}>
            <SwapOutlined style={{ color: '#722ed1' }} />
            <span>OpenID 转 UnionID（一键升级全游戏全局 GM）</span>
          </Space>
        }
        footer={null}
        width={620}
        onCancel={() => setConvertModalOpen(false)}
      >
        <Space direction="vertical" size={14} style={{ width: '100%' }}>
          <Alert
            type="info"
            showIcon
            message="工作原理：开放平台已绑定全部 14 款微信小游戏，真机登录一次即自动带出 UnionID"
            description="微信官方不开放仅凭 OpenID 直接反查 UnionID 的服务端接口；只要该手机在开放平台绑定完成后重新登录过一次游戏（若仍命中旧 7 天缓存，可在游戏设置页连点底部版本号 5 次强制重登），经分即自动入库 OpenID ↔ UnionID 映射，在此直接查询并一键转为全游戏 (*) 全局核心 GM。"
          />

          <Space.Compact style={{ width: '100%' }}>
            <Input
              placeholder="粘贴 OpenID（如 oT3AWx...）、wx:openid 或 8 位玩家短码"
              value={convertInput}
              onChange={(e) => setConvertInput(e.target.value)}
              onPressEnter={() => void handleLookupUnionId()}
            />
            <Button
              type="primary"
              loading={convertLoading}
              icon={<SwapOutlined />}
              onClick={() => void handleLookupUnionId()}
            >
              查询转换
            </Button>
          </Space.Compact>

          {accounts.filter((a) => a.account_type === 'openid').length > 0 && (
            <Space wrap size={6}>
              <Text type="secondary" style={{ fontSize: 12 }}>
                快捷填充已录入的 OpenID：
              </Text>
              {accounts
                .filter((a) => a.account_type === 'openid')
                .slice(0, 8)
                .map((a) => (
                  <Tag
                    key={a.id}
                    color={a.resolved_union_id ? 'purple' : 'blue'}
                    style={{ cursor: 'pointer' }}
                    onClick={() => {
                      setConvertInput(a.account_id_norm);
                      setConvertGameKey(a.game_key || 'all');
                      void handleLookupUnionId(a.account_id_norm, a.game_key || 'all');
                    }}
                  >
                    {a.label || a.account_id_norm.slice(0, 12)}
                    {a.resolved_union_id ? ' ✓有UnionID' : ''}
                  </Tag>
                ))}
            </Space>
          )}

          {convertResult && (
            <Alert
              type={convertResult.found ? 'success' : 'warning'}
              showIcon
              message={convertResult.found ? '已查到对应 UnionID' : '该 OpenID 暂未同步 UnionID'}
              description={
                <Space direction="vertical" size={8} style={{ width: '100%' }}>
                  <div style={{ fontSize: 12 }}>{convertResult.hint}</div>
                  {convertResult.found && (
                    <>
                      <Space wrap>
                        <Text strong>UnionID：</Text>
                        <Text code>{convertResult.union_id}</Text>
                        <Button
                          size="small"
                          icon={<CopyOutlined />}
                          onClick={() => copyText(convertResult.union_id, '已复制 UnionID')}
                        >
                          复制 UnionID
                        </Button>
                      </Space>
                      {!convertResult.already_global_gm && (
                        <Button
                          type="primary"
                          onClick={() =>
                            void handleAddConvertedUnionIdAsGm(
                              convertResult.union_id,
                              convertResult.device_model || undefined,
                            )
                          }
                        >
                          一键录为全游戏 (*) 全局 UnionID GM
                        </Button>
                      )}
                    </>
                  )}
                </Space>
              }
            />
          )}
        </Space>
      </Modal>
    </Space>
  );
}
