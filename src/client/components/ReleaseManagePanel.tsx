import {
  CheckCircleOutlined,
  CloseCircleOutlined,
  CopyOutlined,
  QrcodeOutlined,
  ReloadOutlined,
  RocketOutlined,
  RollbackOutlined,
  SafetyCertificateOutlined,
  SendOutlined,
  SettingOutlined,
  StopOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Col,
  Descriptions,
  Divider,
  Drawer,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Radio,
  Row,
  Slider,
  Space,
  Spin,
  Statistic,
  Switch,
  Table,
  Tag,
  Timeline,
  Tooltip,
  Typography,
  message,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useCallback, useEffect, useMemo, useState } from 'react';

import {
  RELEASE_STAGE_META,
  getReleaseStageLabel,
  type DouyinOpenPlatformStatusSummary,
  type GameReleaseDetailPayload,
  type GameReleaseOverviewRow,
  type GameReleaseRecord,
  type OpenPlatformStatusSummary,
  type ReleaseActionResult,
  type ReleaseAutomationJobRecord,
  type ReleasePlatform,
  type ReleaseRunnerStatusSummary,
  type WechatHistoryVersionItem,
} from '../../shared/game-release';
import { ALL_GAMES } from '../../shared/games';
import { fetchJson } from '../fetchJson';
import { GameIcon } from './GameIcon';

const { Text, Paragraph } = Typography;

interface OverviewResponse {
  ok: boolean;
  games?: GameReleaseOverviewRow[];
  open_platform?: OpenPlatformStatusSummary;
  douyin_open_platform?: DouyinOpenPlatformStatusSummary;
  runner_status?: ReleaseRunnerStatusSummary;
  synced_at?: number;
  error?: string;
}

interface QrResponse {
  ok: boolean;
  platform?: ReleasePlatform;
  data_url?: string;
  short_url?: string;
  expire_at?: number | null;
  test_channel?: string;
  version?: string;
  error?: string;
}

interface QrMetaState {
  data_url: string;
  short_url: string;
  expire_at: number | null;
  test_channel: string;
  version: string;
}

const EMPTY_QR_META: QrMetaState = {
  data_url: '',
  short_url: '',
  expire_at: null,
  test_channel: '',
  version: '',
};

interface ReleaseManagePanelProps {
  gameFilter: string;
}

function formatTs(ts: number | null | undefined): string {
  if (!ts) return '—';
  return dayjs(ts).format('YYYY-MM-DD HH:mm');
}

function formatElapsed(ts: number | null | undefined): string {
  if (!ts) return '';
  const diffMin = Math.max(0, Math.floor((Date.now() - Number(ts)) / 60_000));
  if (diffMin < 1) return '刚刚';
  if (diffMin < 60) return `${diffMin}分钟`;
  const hours = Math.floor(diffMin / 60);
  if (hours < 24) return `${hours}小时`;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `${days}天${remHours}小时` : `${days}天`;
}

function getEffectiveRelease(row: GameReleaseOverviewRow, platform: ReleasePlatform) {
  if (platform === 'douyin') {
    return row.active_douyin_audit_release || row.latest_douyin_release;
  }
  return row.active_audit_release || row.latest_release;
}

function getRowActionRank(row: GameReleaseOverviewRow, platform: ReleasePlatform): number {
  const rel = getEffectiveRelease(row, platform);
  const liveAudit =
    platform === 'douyin' ? row.douyin_live?.audit_status : row.wechat_live?.audit_status;
  if (rel?.stage === 'audit_approved' || rel?.stage === 'gray_releasing' || liveAudit?.status === 0) {
    return 0;
  }
  if (rel?.stage === 'audit_submitted' || liveAudit?.status === 2) {
    return 1;
  }
  if (rel?.stage === 'rejected' || liveAudit?.status === 1) {
    return 2;
  }
  if (rel?.stage === 'trial_uploaded' || rel?.stage === 'trial_verified') {
    return 3;
  }
  if (rel?.stage === 'released') {
    return 4;
  }
  return 5;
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

export function ReleaseManagePanel({ gameFilter }: ReleaseManagePanelProps) {
  const [activePlatform, setActivePlatform] = useState<ReleasePlatform>('wechat');
  const [onlyConfiguredDouyin, setOnlyConfiguredDouyin] = useState<boolean>(true);
  const [rows, setRows] = useState<GameReleaseOverviewRow[]>([]);
  const [openPlatform, setOpenPlatform] = useState<OpenPlatformStatusSummary | null>(null);
  const [douyinOpenPlatform, setDouyinOpenPlatform] =
    useState<DouyinOpenPlatformStatusSummary | null>(null);
  const [syncedAt, setSyncedAt] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string>('');

  // 单游戏版本工作台抽屉
  const [drawerGameKey, setDrawerGameKey] = useState<string>('');
  const [drawerPlatform, setDrawerPlatform] = useState<ReleasePlatform>('wechat');
  const [detail, setDetail] = useState<GameReleaseDetailPayload | null>(null);
  const [detailLoading, setDetailLoading] = useState<boolean>(false);
  const [trialQrMeta, setTrialQrMeta] = useState<QrMetaState>(EMPTY_QR_META);
  const [releaseQrUrl, setReleaseQrUrl] = useState<string>('');
  const [qrLoading, setQrLoading] = useState<boolean>(false);

  // 快捷二维码弹窗
  const [quickQrGame, setQuickQrGame] = useState<GameReleaseOverviewRow | null>(null);
  const [quickQrPlatform, setQuickQrPlatform] = useState<ReleasePlatform>('wechat');
  const [quickTrialQrMeta, setQuickTrialQrMeta] = useState<QrMetaState>(EMPTY_QR_META);
  const [quickReleaseQr, setQuickReleaseQr] = useState<string>('');
  const [quickQrLoading, setQuickQrLoading] = useState<boolean>(false);

  // 验收弹窗
  const [reviewTarget, setReviewTarget] = useState<{
    release: GameReleaseRecord;
    decision: 'approved' | 'rejected';
  } | null>(null);
  const [reviewNotes, setReviewNotes] = useState<string>('');
  const [reviewReviewer, setReviewReviewer] = useState<string>('胡毅');
  const [reviewBusy, setReviewBusy] = useState<boolean>(false);

  // 发外网 / 灰度弹窗
  const [publishTarget, setPublishTarget] = useState<GameReleaseRecord | null>(null);
  const [publishMode, setPublishMode] = useState<'full' | 'gray'>('full');
  const [publishGrayPct, setPublishGrayPct] = useState<number>(10);
  const [publishConfirmWx, setPublishConfirmWx] = useState<boolean>(false);
  const [publishSyncControl, setPublishSyncControl] = useState<boolean>(true);
  const [publishMinVer, setPublishMinVer] = useState<string>('');
  const [publishForceUpdate, setPublishForceUpdate] = useState<boolean>(false);
  const [publishNotice, setPublishNotice] = useState<string>('');
  const [publishBusy, setPublishBusy] = useState<boolean>(false);

  // 运行时闸门编辑表单
  const [controlForm] = Form.useForm();
  const [controlSaving, setControlSaving] = useState<boolean>(false);

  // 微信第三方平台接入与授权弹窗
  const [openModalOpen, setOpenModalOpen] = useState<boolean>(false);
  const [authUrlLoading, setAuthUrlLoading] = useState<boolean>(false);
  const [authUrls, setAuthUrls] = useState<{ pc_auth_url: string; mobile_auth_url: string } | null>(null);
  const [ticketTriggering, setTicketTriggering] = useState<boolean>(false);
  const [ticketResult, setTicketResult] = useState<{
    ok: boolean;
    message: string;
    request_ip?: string;
  } | null>(null);
  const [openCfgEditing, setOpenCfgEditing] = useState<boolean>(false);
  const [openCfgSaving, setOpenCfgSaving] = useState<boolean>(false);
  const [openCfgAppId, setOpenCfgAppId] = useState<string>('');
  const [openCfgSecret, setOpenCfgSecret] = useState<string>('');
  const [openCfgToken, setOpenCfgToken] = useState<string>('');
  const [openCfgAesKey, setOpenCfgAesKey] = useState<string>('');

  // 抖音第三方服务商接入与授权弹窗
  const [douyinOpenModalOpen, setDouyinOpenModalOpen] = useState<boolean>(false);
  const [douyinAuthUrlLoading, setDouyinAuthUrlLoading] = useState<boolean>(false);
  const [douyinAuthUrl, setDouyinAuthUrl] = useState<string>('');

  // 引导回执弹窗（非第三方授权模式操作时展示透明说明与复制文案）
  const [guideResult, setGuideResult] = useState<ReleaseActionResult | null>(null);

  // 本机双端发版执行器状态 + 实时扫码进度弹窗
  const [runnerStatus, setRunnerStatus] = useState<ReleaseRunnerStatusSummary | null>(null);
  const [activeRunnerJob, setActiveRunnerJob] = useState<ReleaseAutomationJobRecord | null>(null);

  useEffect(() => {
    if (!activeRunnerJob) return;
    if (!['pending', 'running', 'awaiting_scan'].includes(activeRunnerJob.status)) return;
    const timer = window.setInterval(async () => {
      try {
        const res = await fetchJson<{ ok: boolean; job?: ReleaseAutomationJobRecord }>(
          `/api/manage/releases/jobs/${activeRunnerJob.id}`,
        );
        if (res.ok && res.job) {
          setActiveRunnerJob(res.job);
          if (res.job.status === 'succeeded') {
            message.success(`发版执行器已完成：${res.job.step_text || '操作成功'}`);
            void loadOverview(false);
            if (drawerGameKey) void loadDetail(drawerGameKey, drawerPlatform, false);
          }
        }
      } catch {
        // ignore transient poll error
      }
    }, 2200);
    return () => window.clearInterval(timer);
  }, [activeRunnerJob?.id, activeRunnerJob?.status]);

  const loadOverview = useCallback(async (refreshRemote = false) => {
    setLoading(true);
    setLoadError('');
    try {
      const url = refreshRemote
        ? '/api/manage/releases/overview?refresh=1'
        : '/api/manage/releases/overview';
      const data = await fetchJson<OverviewResponse>(url);
      if (!data.ok) throw new Error(data.error || '加载版本总览失败');
      setRows(data.games || []);
      setOpenPlatform(data.open_platform || null);
      if (data.open_platform) {
        setOpenCfgAppId(data.open_platform.component_app_id || '');
        setOpenCfgToken(data.open_platform.token || '');
        setOpenCfgAesKey(data.open_platform.encoding_aes_key || '');
      }
      setDouyinOpenPlatform(data.douyin_open_platform || null);
      setRunnerStatus(data.runner_status || null);
      setSyncedAt(data.synced_at || Date.now());
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview(false);
  }, [loadOverview]);

  const loadDetail = useCallback(
    async (gameKey: string, platform: ReleasePlatform, refreshRemote = false) => {
      if (!gameKey) return;
      setDetailLoading(true);
      try {
        const qs = new URLSearchParams({ platform });
        if (refreshRemote) qs.set('refresh', '1');
        const url = `/api/manage/releases/${encodeURIComponent(gameKey)}?${qs.toString()}`;
        const data = await fetchJson<GameReleaseDetailPayload>(url);
        setDetail(data);
        const liveOnline =
          platform === 'douyin'
            ? data.douyin_live.online_version
            : data.wechat_live.online_version;
        controlForm.setFieldsValue({
          min_version: data.control.min_version,
          latest_version: data.control.latest_version || liveOnline || '',
          force_update: data.control.force_update,
          maintenance_mode: data.control.maintenance_mode,
          gray_percent: data.control.gray_percent,
          notice: data.control.notice,
          feature_flags_text:
            Object.keys(data.control.feature_flags || {}).length > 0
              ? JSON.stringify(data.control.feature_flags, null, 2)
              : '',
        });
      } catch (err) {
        message.error(err instanceof Error ? err.message : String(err));
      } finally {
        setDetailLoading(false);
      }
    },
    [controlForm],
  );

  const loadQrCodesForDrawer = useCallback(
    async (gameKey: string, platform: ReleasePlatform) => {
      setQrLoading(true);
      setTrialQrMeta(EMPTY_QR_META);
      setReleaseQrUrl('');
      try {
        const [trial, rel] = await Promise.all([
          fetchJson<QrResponse>(
            `/api/manage/releases/${encodeURIComponent(gameKey)}/qrcode?platform=${platform}&env=trial&format=base64`,
          ).catch(() => ({ ok: false }) as QrResponse),
          fetchJson<QrResponse>(
            `/api/manage/releases/${encodeURIComponent(gameKey)}/qrcode?platform=${platform}&env=release&format=base64`,
          ).catch(() => ({ ok: false }) as QrResponse),
        ]);
        if (trial.ok && trial.data_url) {
          setTrialQrMeta({
            data_url: trial.data_url,
            short_url: trial.short_url || '',
            expire_at: trial.expire_at ?? null,
            test_channel: trial.test_channel || '',
            version: trial.version || '',
          });
        }
        if (rel.ok && rel.data_url) setReleaseQrUrl(rel.data_url);
      } finally {
        setQrLoading(false);
      }
    },
    [],
  );

  const openWorkbench = useCallback(
    (gameKey: string, platform: ReleasePlatform = activePlatform) => {
      setDrawerGameKey(gameKey);
      setDrawerPlatform(platform);
      void loadDetail(gameKey, platform, false);
      void loadQrCodesForDrawer(gameKey, platform);
    },
    [activePlatform, loadDetail, loadQrCodesForDrawer],
  );

  const switchDrawerPlatform = useCallback(
    (nextPlatform: ReleasePlatform) => {
      if (!drawerGameKey || nextPlatform === drawerPlatform) return;
      setDrawerPlatform(nextPlatform);
      void loadDetail(drawerGameKey, nextPlatform, false);
      void loadQrCodesForDrawer(drawerGameKey, nextPlatform);
    },
    [drawerGameKey, drawerPlatform, loadDetail, loadQrCodesForDrawer],
  );

  const openQuickQr = useCallback(
    async (row: GameReleaseOverviewRow, platform: ReleasePlatform = activePlatform) => {
      setQuickQrGame(row);
      setQuickQrPlatform(platform);
      setQuickTrialQrMeta(EMPTY_QR_META);
      setQuickReleaseQr('');
      setQuickQrLoading(true);
      try {
        const [trial, rel] = await Promise.all([
          fetchJson<QrResponse>(
            `/api/manage/releases/${encodeURIComponent(row.game_key)}/qrcode?platform=${platform}&env=trial&format=base64`,
          ).catch(() => ({ ok: false }) as QrResponse),
          fetchJson<QrResponse>(
            `/api/manage/releases/${encodeURIComponent(row.game_key)}/qrcode?platform=${platform}&env=release&format=base64`,
          ).catch(() => ({ ok: false }) as QrResponse),
        ]);
        if (trial.ok && trial.data_url) {
          setQuickTrialQrMeta({
            data_url: trial.data_url,
            short_url: trial.short_url || '',
            expire_at: trial.expire_at ?? null,
            test_channel: trial.test_channel || '',
            version: trial.version || '',
          });
        }
        if (rel.ok && rel.data_url) setQuickReleaseQr(rel.data_url);
      } finally {
        setQuickQrLoading(false);
      }
    },
    [activePlatform],
  );

  const filteredRows = useMemo(() => {
    let list = rows;
    if (gameFilter && gameFilter !== 'all' && gameFilter !== '*') {
      list = list.filter((r) => r.game_key === gameFilter);
    }
    if (activePlatform === 'douyin' && onlyConfiguredDouyin) {
      list = list.filter((r) => Boolean(r.douyin_app_id || r.latest_douyin_release));
    }
    return [...list].sort((a, b) => {
      const ra = getRowActionRank(a, activePlatform);
      const rb = getRowActionRank(b, activePlatform);
      if (ra !== rb) return ra - rb;
      if (activePlatform === 'douyin') {
        const aHas = a.douyin_app_id ? 1 : 0;
        const bHas = b.douyin_app_id ? 1 : 0;
        if (aHas !== bHas) return bHas - aHas;
        return (b.latest_douyin_release?.updated_at || 0) - (a.latest_douyin_release?.updated_at || 0);
      }
      return (b.latest_release?.updated_at || 0) - (a.latest_release?.updated_at || 0);
    });
  }, [rows, gameFilter, activePlatform, onlyConfiguredDouyin]);

  const actionLists = useMemo(() => {
    const readyToPublish: Array<{
      game_key: string;
      display_name: string;
      release_id: number;
      release: GameReleaseRecord;
      version: string;
      updated_at: number;
    }> = [];
    const inAudit: Array<{
      game_key: string;
      display_name: string;
      release_id: number;
      release: GameReleaseRecord;
      version: string;
      updated_at: number;
      mp_alive: boolean;
    }> = [];
    for (const row of filteredRows) {
      const rel = getEffectiveRelease(row, activePlatform);
      if (!rel) continue;
      const liveAudit =
        activePlatform === 'douyin' ? row.douyin_live?.audit_status : row.wechat_live?.audit_status;
      if (rel.stage === 'audit_approved' || rel.stage === 'gray_releasing' || liveAudit?.status === 0) {
        readyToPublish.push({
          game_key: row.game_key,
          display_name: row.display_name,
          release_id: rel.id,
          release: rel,
          version: rel.version,
          updated_at: rel.updated_at,
        });
      } else if (rel.stage === 'audit_submitted' || liveAudit?.status === 2) {
        inAudit.push({
          game_key: row.game_key,
          display_name: row.display_name,
          release_id: rel.id,
          release: rel,
          version: rel.version,
          updated_at: rel.updated_at,
          mp_alive: Boolean(row.wx_mp_session?.session_alive),
        });
      }
    }
    return { readyToPublish, inAudit };
  }, [filteredRows, activePlatform]);

  const wxMpAliveCount = useMemo(
    () => rows.filter((r) => Boolean(r.wx_mp_session?.session_alive)).length,
    [rows],
  );

  const kpis = useMemo(() => {
    if (activePlatform === 'douyin') {
      const configuredRows = rows.filter((r) => Boolean(r.douyin_app_id));
      const total = configuredRows.length;
      const onlineCount = configuredRows.filter(
        (r) =>
          Boolean(r.douyin_live?.online_version) ||
          r.latest_douyin_release?.stage === 'released',
      ).length;
      const inAuditCount = actionLists.inAudit.length;
      const readyPublishCount = actionLists.readyToPublish.length;
      return { total, onlineCount, inAuditCount, readyPublishCount };
    }
    const total = rows.length;
    const onlineCount = rows.filter(
      (r) =>
        Boolean(r.wechat_live.online_version || r.wechat_live.last_rollback_version) ||
        r.latest_release?.stage === 'released',
    ).length;
    const inAuditCount = actionLists.inAudit.length;
    const readyPublishCount = actionLists.readyToPublish.length;
    return { total, onlineCount, inAuditCount, readyPublishCount };
  }, [rows, activePlatform, actionLists]);

  const douyinConfiguredCount = useMemo(
    () => rows.filter((r) => Boolean(r.douyin_app_id)).length,
    [rows],
  );
  const douyinPendingTotal = useMemo(
    () => rows.reduce((s, r) => s + (r.douyin_pending_qa_count || 0), 0),
    [rows],
  );

  const allWechatAppIdsText = useMemo(
    () => ALL_GAMES.map((g) => g.wechatAppId).filter(Boolean).join(';'),
    [],
  );

  const allDouyinAppIdsText = useMemo(
    () => ALL_GAMES.map((g) => g.douyinAppId).filter(Boolean).join(';'),
    [],
  );

  const handleConfirmReview = async () => {
    if (!reviewTarget) return;
    setReviewBusy(true);
    try {
      const res = await fetchJson<ReleaseActionResult>(
        `/api/manage/releases/${reviewTarget.release.id}/review`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            decision: reviewTarget.decision,
            reviewer: reviewReviewer,
            notes: reviewNotes,
            source: 'web',
          }),
        },
      );
      if (!res.ok) throw new Error(res.message || '验收操作失败');
      message.success(res.message);
      setReviewTarget(null);
      setReviewNotes('');
      void loadOverview(false);
      if (drawerGameKey) void loadDetail(drawerGameKey, drawerPlatform, false);
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setReviewBusy(false);
    }
  };

  const handleSubmitAudit = async (rel: GameReleaseRecord, autoApproveQa = false) => {
    try {
      const res = await fetchJson<ReleaseActionResult>(
        `/api/manage/releases/${rel.id}/submit-audit`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            actor: '胡毅',
            version_desc: rel.description,
            auto_approve_qa: autoApproveQa,
            source: 'web',
          }),
        },
      );
      if (res.executed_via === 'runner_queued' && res.job) {
        setActiveRunnerJob(res.job);
        message.info(res.message);
      } else if (res.executed_via === 'guided_only') {
        setGuideResult(res);
      } else if (res.ok) {
        message.success(res.message);
      } else {
        message.error(res.message);
      }
      void loadOverview(false);
      if (drawerGameKey) void loadDetail(drawerGameKey, drawerPlatform, false);
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleUndoAudit = async (rel: GameReleaseRecord) => {
    try {
      const res = await fetchJson<ReleaseActionResult>(
        `/api/manage/releases/${rel.id}/undo-audit`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ actor: '胡毅', source: 'web' }),
        },
      );
      if (res.executed_via === 'runner_queued' && res.job) {
        setActiveRunnerJob(res.job);
        message.info(res.message);
      } else if (res.executed_via === 'guided_only') {
        setGuideResult(res);
      } else if (res.ok) {
        message.success(res.message);
      } else {
        message.error(res.message);
      }
      void loadOverview(false);
      if (drawerGameKey) void loadDetail(drawerGameKey, drawerPlatform, false);
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    }
  };

  const openPublishModal = (rel: GameReleaseRecord, initialMode: 'full' | 'gray' = 'full') => {
    setPublishTarget(rel);
    setPublishMode(initialMode);
    setPublishGrayPct(rel.gray_percent > 0 && rel.gray_percent < 100 ? rel.gray_percent : 10);
    setPublishConfirmWx(false);
    setPublishSyncControl(true);
    setPublishMinVer(detail?.control.min_version || '');
    setPublishForceUpdate(Boolean(detail?.control.force_update));
    setPublishNotice(detail?.control.notice || '');
  };

  const handleConfirmPublish = async () => {
    if (!publishTarget) return;
    setPublishBusy(true);
    try {
      const res = await fetchJson<ReleaseActionResult>(
        `/api/manage/releases/${publishTarget.id}/publish`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: publishMode,
            gray_percent: publishMode === 'gray' ? publishGrayPct : 0,
            confirm_wx_released: publishConfirmWx,
            sync_runtime_control: publishSyncControl,
            min_version: publishSyncControl ? publishMinVer : undefined,
            force_update: publishSyncControl ? publishForceUpdate : undefined,
            notice: publishSyncControl ? publishNotice : undefined,
            actor: '胡毅',
            source: 'web',
          }),
        },
      );
      setPublishTarget(null);
      if (res.executed_via === 'runner_queued' && res.job) {
        setActiveRunnerJob(res.job);
        message.info(res.message);
      } else if (res.executed_via === 'guided_only') {
        setGuideResult(res);
      } else if (res.ok) {
        message.success(res.message);
      } else {
        message.error(res.message);
      }
      void loadOverview(false);
      if (drawerGameKey) void loadDetail(drawerGameKey, drawerPlatform, false);
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setPublishBusy(false);
    }
  };

  const handleRollback = async (item: WechatHistoryVersionItem) => {
    if (!drawerGameKey) return;
    try {
      const res = await fetchJson<ReleaseActionResult>(
        `/api/manage/releases/${encodeURIComponent(drawerGameKey)}/rollback`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            platform: 'wechat',
            target_version: item.user_version,
            target_app_version: item.app_version,
            reason: `人工触发回滚至历史版本 v${item.user_version}`,
            actor: '胡毅',
            source: 'web',
          }),
        },
      );
      if (res.executed_via === 'runner_queued' && res.job) {
        setActiveRunnerJob(res.job);
        message.info(res.message);
      } else if (res.executed_via === 'guided_only') {
        setGuideResult(res);
      } else if (res.ok) {
        message.success(res.message);
      } else {
        message.error(res.message);
      }
      void loadOverview(false);
      void loadDetail(drawerGameKey, drawerPlatform, true);
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleManualStage = async (
    releaseId: number,
    stage: 'trial_verified' | 'audit_submitted' | 'audit_approved' | 'released',
    okMsg: string,
  ) => {
    try {
      const res = await fetchJson<ReleaseActionResult>(
        `/api/manage/releases/${releaseId}/sync-stage`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            stage,
            actor: '胡毅',
            source: 'web',
          }),
        },
      );
      if (!res.ok) throw new Error(res.message || '状态更新失败');
      message.success(okMsg);
      void loadOverview(false);
      if (drawerGameKey) void loadDetail(drawerGameKey, drawerPlatform, false);
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRunnerSync = async (
    gameKey: string,
    platform: ReleasePlatform,
    opts?: { forceMpLogin?: boolean },
  ) => {
    try {
      const res = await fetchJson<ReleaseActionResult>(
        `/api/manage/releases/${encodeURIComponent(gameKey)}/runner-sync`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            platform,
            force_mp_login: Boolean(opts?.forceMpLogin),
            actor: '胡毅',
            source: 'web',
          }),
        },
      );
      if (res.executed_via === 'runner_queued' && res.job) {
        setActiveRunnerJob(res.job);
        message.info(res.message);
      } else if (res.ok) {
        message.success(res.message);
        void loadOverview(false);
        if (drawerGameKey) void loadDetail(drawerGameKey, drawerPlatform, false);
      } else {
        message.warning(res.message || '本机发版执行器暂未在线');
      }
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDouyinRollback = async () => {
    if (!drawerGameKey) return;
    try {
      const res = await fetchJson<ReleaseActionResult>(
        `/api/manage/releases/${encodeURIComponent(drawerGameKey)}/rollback`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            platform: 'douyin',
            reason: '人工触发抖音线上版本回滚至上一稳定版本',
            actor: '胡毅',
            source: 'web',
          }),
        },
      );
      if (res.executed_via === 'runner_queued' && res.job) {
        setActiveRunnerJob(res.job);
        message.info(res.message);
      } else if (res.executed_via === 'guided_only') {
        setGuideResult(res);
      } else if (res.ok) {
        message.success(res.message);
      } else {
        message.error(res.message);
      }
      void loadOverview(false);
      void loadDetail(drawerGameKey, 'douyin', true);
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveControl = async () => {
    if (!drawerGameKey) return;
    try {
      const vals = await controlForm.validateFields();
      let featureFlags: Record<string, boolean | number | string> = {};
      const rawJson = String(vals.feature_flags_text || '').trim();
      if (rawJson) {
        const parsed = JSON.parse(rawJson);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('特性开关必须是 JSON 对象，例如 {"new_event": true}');
        }
        featureFlags = parsed as Record<string, boolean | number | string>;
      }
      setControlSaving(true);
      const res = await fetchJson<{ ok: boolean; error?: string }>(
        `/api/manage/releases/${encodeURIComponent(drawerGameKey)}/control`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            min_version: vals.min_version || '',
            latest_version: vals.latest_version || '',
            force_update: Boolean(vals.force_update),
            maintenance_mode: Boolean(vals.maintenance_mode),
            gray_percent: Number(vals.gray_percent || 0),
            notice: vals.notice || '',
            feature_flags: featureFlags,
            actor: '胡毅',
            source: 'web',
          }),
        },
      );
      if (!res.ok) throw new Error(res.error || '保存失败');
      message.success('运行时版本闸门已保存并实时下发到小游戏端');
      void loadOverview(false);
      void loadDetail(drawerGameKey, drawerPlatform, false);
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setControlSaving(false);
    }
  };

  const handleGenerateAuthUrl = async () => {
    setAuthUrlLoading(true);
    try {
      const res = await fetchJson<{
        ok: boolean;
        pc_auth_url?: string;
        mobile_auth_url?: string;
        error?: string;
      }>('/api/manage/releases/open-platform/auth-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      if (!res.ok || !res.pc_auth_url) {
        throw new Error(res.error || '生成授权链接失败');
      }
      setAuthUrls({
        pc_auth_url: res.pc_auth_url,
        mobile_auth_url: res.mobile_auth_url || '',
      });
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setAuthUrlLoading(false);
    }
  };

  const handleTriggerPushTicket = async () => {
    setTicketTriggering(true);
    setTicketResult(null);
    try {
      const res = await fetchJson<{
        ok: boolean;
        message: string;
        request_ip?: string;
        wx_errcode?: number;
      }>('/api/manage/releases/open-platform/trigger-ticket', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      setTicketResult({ ok: res.ok, message: res.message, request_ip: res.request_ip });
      if (res.ok) {
        message.success('已触发微信推送 Ticket，3 秒后自动刷新状态');
        setTimeout(() => void loadOverview(false), 3500);
      }
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setTicketTriggering(false);
    }
  };

  const handleSaveOpenConfig = async () => {
    setOpenCfgSaving(true);
    try {
      const res = await fetchJson<{
        ok: boolean;
        open_platform?: OpenPlatformStatusSummary;
        error?: string;
      }>('/api/manage/releases/open-platform/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          component_app_id: openCfgAppId,
          component_secret: openCfgSecret || undefined,
          token: openCfgToken,
          encoding_aes_key: openCfgAesKey,
        }),
      });
      if (!res.ok) throw new Error(res.error || '保存第三方平台配置失败');
      if (res.open_platform) setOpenPlatform(res.open_platform);
      setOpenCfgSecret('');
      setOpenCfgEditing(false);
      message.success('微信第三方平台配置已实时生效（无需重启云托管）');
      void loadOverview(false);
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setOpenCfgSaving(false);
    }
  };

  const handleGenerateDouyinAuthUrl = async () => {
    setDouyinAuthUrlLoading(true);
    try {
      const res = await fetchJson<{
        ok: boolean;
        auth_url?: string;
        error?: string;
      }>('/api/manage/releases/douyin-open-platform/auth-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      if (!res.ok || !res.auth_url) {
        throw new Error(res.error || '生成抖音授权链接失败');
      }
      setDouyinAuthUrl(res.auth_url);
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setDouyinAuthUrlLoading(false);
    }
  };

  const overviewColumns: ColumnsType<GameReleaseOverviewRow> = [
    {
      title: '小游戏',
      dataIndex: 'game_key',
      width: 210,
      fixed: 'left',
      render: (gk: string, row) => (
        <Space size={10}>
          <GameIcon gameKey={gk} name={row.display_name} className="manage-game-icon" />
          <div>
            <div style={{ fontWeight: 600, fontSize: 13 }}>{row.display_name}</div>
            <Text type="secondary" style={{ fontSize: 11 }}>
              {gk} · {row.wechat_app_id || '无 AppID'}
            </Text>
          </div>
        </Space>
      ),
    },
    {
      title: '微信线上外网版本',
      key: 'online',
      width: 240,
      render: (_, row) => {
        const wl = row.wechat_live;
        if (wl.online_version) {
          return (
            <Space direction="vertical" size={2}>
              <Space size={6} wrap>
                <Tag color="green" style={{ fontWeight: 600, marginInlineEnd: 0 }}>
                  线上 v{wl.online_version}
                </Tag>
                {wl.gray_plan && wl.gray_plan.status === 1 && (
                  <Tag color="purple" style={{ marginInlineEnd: 0 }}>
                    微信灰度 {wl.gray_plan.gray_percentage}%
                  </Tag>
                )}
              </Space>
              <Text type="secondary" style={{ fontSize: 11 }} ellipsis={{ tooltip: wl.online_desc }}>
                {formatTs(wl.online_commit_time)} {wl.online_desc ? `· ${wl.online_desc}` : ''}
              </Text>
            </Space>
          );
        }
        if (wl.last_rollback_version) {
          return (
            <Space direction="vertical" size={2}>
              <Space size={6} wrap>
                <Tooltip title="已通过本机 1 次全局登录自动同步最新开发版并支持零扫码提审；如需自动盯审过审与一键发外网，可点工作台内「按需接入 MP 盯审」。">
                  <Tag color="blue" style={{ marginInlineEnd: 0 }}>
                    已上线 · 历史可回滚
                  </Tag>
                </Tooltip>
                {wl.gray_plan && wl.gray_plan.status === 1 && (
                  <Tag color="purple" style={{ marginInlineEnd: 0 }}>
                    灰度 {wl.gray_plan.gray_percentage}%
                  </Tag>
                )}
              </Space>
              <Text type="secondary" style={{ fontSize: 11 }}>
                上一可回滚历史版：v{wl.last_rollback_version}（共 {wl.history_versions.length} 个历史版）
              </Text>
            </Space>
          );
        }
        return (
          <Space direction="vertical" size={2}>
            <Tag>暂未发外网</Tag>
            {wl.sync_error && (
              <Text type="danger" style={{ fontSize: 11 }}>
                {wl.sync_error.slice(0, 48)}
              </Text>
            )}
          </Space>
        );
      },
    },
    {
      title: '体验版 / 审核中（自动同步）',
      key: 'trial',
      width: 260,
      render: (_, row) => {
        const wl = row.wechat_live;
        const activeAudit = row.active_audit_release || null;
        const rel = activeAudit || row.latest_release;
        const latestTrial = row.latest_release;
        const hasNewerTrial = Boolean(
          activeAudit && latestTrial && latestTrial.version !== activeAudit.version,
        );
        const expVer = activeAudit?.version || wl.exp_version || rel?.version || '';
        const expDesc = rel?.description || wl.exp_desc || '';
        const expTime = rel?.updated_at || wl.exp_commit_time || null;
        if (!expVer && !wl.audit_status) {
          return (
            <Text type="secondary" style={{ fontSize: 12 }}>
              {wl.third_party_authorized ? '当前无体验版' : '等待 AI 上传或第三方授权拉取'}
            </Text>
          );
        }
        const meta = rel
          ? RELEASE_STAGE_META[rel.stage] || RELEASE_STAGE_META.trial_uploaded
          : RELEASE_STAGE_META.trial_uploaded;
        return (
          <Space direction="vertical" size={2}>
            <Space size={6} wrap>
              {expVer && (
                <Text strong style={{ fontSize: 13 }}>
                  {activeAudit ? `在审 v${expVer}` : `体验 v${expVer}`}
                </Text>
              )}
              {wl.audit_status ? (
                <Tag
                  color={
                    wl.audit_status.status === 0
                      ? 'green'
                      : wl.audit_status.status === 1
                        ? 'red'
                        : 'processing'
                  }
                  style={{ marginInlineEnd: 0 }}
                >
                  {wl.audit_status.status_label}
                  {wl.audit_status.audit_version ? ` · v${wl.audit_status.audit_version}` : ''}
                </Tag>
              ) : rel ? (
                <Tag color={meta.color} style={{ marginInlineEnd: 0 }}>
                  {meta.label}
                </Tag>
              ) : null}
              {row.wx_mp_session && row.wx_mp_session.draft_versions.length > 0 && (
                <Tag color="geekblue" style={{ marginInlineEnd: 0 }}>
                  草稿 {row.wx_mp_session.draft_versions.length}
                </Tag>
              )}
              {hasNewerTrial && latestTrial && (
                <Tag color="default" style={{ marginInlineEnd: 0 }}>
                  新包 v{latestTrial.version}
                </Tag>
              )}
              {rel && rel.stage === 'gray_releasing' && rel.gray_percent > 0 && (
                <Tag color="purple" style={{ marginInlineEnd: 0 }}>
                  {rel.gray_percent}%
                </Tag>
              )}
            </Space>
            <Text type="secondary" style={{ fontSize: 11 }} ellipsis={{ tooltip: expDesc }}>
              {formatTs(expTime)}
              {expDesc ? ` · ${expDesc}` : ''}
            </Text>
          </Space>
        );
      },
    },
    {
      title: '小游戏端自主闸门',
      key: 'control',
      width: 200,
      render: (_, row) => {
        const c = row.control;
        return (
          <Space wrap size={4}>
            {c.maintenance_mode ? (
              <Tag color="red" icon={<StopOutlined />}>
                维护熔断中
              </Tag>
            ) : (
              <Tag color="default">正常对外</Tag>
            )}
            {c.min_version && (
              <Tag color={c.force_update ? 'volcano' : 'blue'}>
                {c.force_update ? '强更' : '最低'} ≥ v{c.min_version}
              </Tag>
            )}
            {c.gray_percent > 0 && <Tag color="purple">端内灰度 {c.gray_percent}%</Tag>}
          </Space>
        );
      },
    },
    {
      title: '微信通道 & 体验员',
      key: 'channel',
      width: 205,
      render: (_, row) => {
        const mp = row.wx_mp_session;
        const hasActiveAudit = Boolean(row.active_audit_release);
        return (
          <Space direction="vertical" size={2}>
            {mp?.session_alive ? (
              <Tooltip
                title={`后台纯 HTTP 轻量保活中（在审每 3 分钟极速盯盘、稳态每 15 分钟轻保活，零无头浏览器开销；最近同步：${formatTs(mp.last_synced_at)}）`}
              >
                <Tag color="green" style={{ marginInlineEnd: 0 }}>
                  后台HTTP盯审 · {formatElapsed(mp.last_synced_at) || '刚刚'}
                </Tag>
              </Tooltip>
            ) : runnerStatus?.wechat_online ? (
              <Space size={4} wrap>
                <Tooltip
                  title={
                    mp?.last_alive_at
                      ? `全局 1 登免扫码通道已覆盖开发版查询与零扫码提审（上次 MP 盯审已超时：${mp.last_error || '已过期'}；仅在发外网或自动盯审时需按需重扫）`
                      : '已复用 1 次全局登录自动同步开发版并支持零扫码提审，无需逐款登录 MP；仅在发外网或自动盯审过审时才需按需扫该游戏 MP'
                  }
                >
                  <Tag color="cyan" style={{ marginInlineEnd: 0 }}>
                    全局1登覆盖{mp?.last_synced_at ? ` · ${formatElapsed(mp.last_synced_at) || '刚刚'}` : ''}
                  </Tag>
                </Tooltip>
                {hasActiveAudit && (
                  <Tag color="orange" style={{ marginInlineEnd: 0 }}>
                    可接入盯审
                  </Tag>
                )}
              </Space>
            ) : (
              <Tag color="default" style={{ marginInlineEnd: 0 }}>
                执行器离线
              </Tag>
            )}
            <Text type="secondary" style={{ fontSize: 11 }}>
              体验成员：
              {row.wechat_live.experiencer_count != null
                ? `${row.wechat_live.experiencer_count} 人`
                : '—'}
            </Text>
          </Space>
        );
      },
    },
    {
      title: '操作',
      key: 'action',
      width: 280,
      fixed: 'right',
      render: (_, row) => (
        <Space size={6}>
          {runnerStatus?.wechat_online && (
            <Tooltip
              title={
                row.wx_mp_session?.session_alive
                  ? '后台纯 HTTP 秒查最新线上/审核/草稿三态（免扫码）'
                  : '走全局 1 登免扫码通道秒查最新开发版（不弹 MP 二维码）'
              }
            >
              <Button
                size="small"
                icon={<ReloadOutlined />}
                onClick={() => void handleRunnerSync(row.game_key, 'wechat')}
              >
                查进度
              </Button>
            </Tooltip>
          )}
          <Button
            size="small"
            icon={<QrcodeOutlined />}
            onClick={() => void openQuickQr(row, 'wechat')}
          >
            体验码
          </Button>
          <Button
            type="primary"
            size="small"
            icon={<RocketOutlined />}
            onClick={() => openWorkbench(row.game_key, 'wechat')}
          >
            版本工作台
          </Button>
        </Space>
      ),
    },
  ];

  const douyinOverviewColumns: ColumnsType<GameReleaseOverviewRow> = [
    {
      title: '小游戏（抖音）',
      dataIndex: 'game_key',
      width: 220,
      fixed: 'left',
      render: (gk: string, row) => (
        <Space size={10}>
          <GameIcon gameKey={gk} name={row.display_name} className="manage-game-icon" />
          <div>
            <div style={{ fontWeight: 600, fontSize: 13 }}>{row.display_name}</div>
            <Text type="secondary" style={{ fontSize: 11 }}>
              {gk} · {row.douyin_app_id || '未绑定抖音 AppID'}
            </Text>
          </div>
        </Space>
      ),
    },
    {
      title: '抖音线上外网版本',
      key: 'dy_online',
      width: 230,
      render: (_, row) => {
        const dl = row.douyin_live;
        if (dl?.online_version) {
          return (
            <Space direction="vertical" size={2}>
              <Tag color="green" style={{ fontWeight: 600, marginInlineEnd: 0 }}>
                线上 v{dl.online_version}
              </Tag>
              <Text type="secondary" style={{ fontSize: 11 }} ellipsis={{ tooltip: dl.online_desc }}>
                {formatTs(dl.online_commit_time)} {dl.online_desc ? `· ${dl.online_desc}` : ''}
              </Text>
            </Space>
          );
        }
        if (row.latest_douyin_release?.stage === 'released') {
          return (
            <Space direction="vertical" size={2}>
              <Tag color="green" style={{ marginInlineEnd: 0 }}>
                台账已发布 v{row.latest_douyin_release.version}
              </Tag>
              <Text type="secondary" style={{ fontSize: 11 }}>
                {formatTs(row.latest_douyin_release.released_at)}
              </Text>
            </Space>
          );
        }
        return (
          <Space direction="vertical" size={2}>
            <Tag>{dl?.third_party_authorized ? '暂未发外网' : '待服务商授权拉取'}</Tag>
            {dl?.sync_error && (
              <Text type="danger" style={{ fontSize: 11 }}>
                {dl.sync_error.slice(0, 48)}
              </Text>
            )}
          </Space>
        );
      },
    },
    {
      title: '抖音测试版 / 审核中（CLI 自动上报）',
      key: 'dy_trial',
      width: 280,
      render: (_, row) => {
        const dl = row.douyin_live;
        const activeDyAudit = row.active_douyin_audit_release || null;
        const rel = activeDyAudit || row.latest_douyin_release;
        const expVer = activeDyAudit?.version || dl?.exp_version || rel?.version || '';
        const expDesc = rel?.description || dl?.exp_desc || '';
        const expTime = rel?.updated_at || dl?.exp_commit_time || null;
        const expChannel = dl?.exp_channel || rel?.test_channel || '';
        const qrExpire = dl?.exp_qr_expire_at ?? rel?.qr_expire_at ?? null;
        const isExpired = Boolean(qrExpire && qrExpire < Date.now());
        if (!expVer && !dl?.audit_status) {
          return (
            <Text type="secondary" style={{ fontSize: 12 }}>
              等待 release_minigame.mjs --platform dy 自动上报
            </Text>
          );
        }
        const meta = rel
          ? RELEASE_STAGE_META[rel.stage] || RELEASE_STAGE_META.trial_uploaded
          : RELEASE_STAGE_META.trial_uploaded;
        const stageLabel = rel ? getReleaseStageLabel(rel.stage, 'douyin') : '测试版待验收';
        return (
          <Space direction="vertical" size={2}>
            <Space size={6} wrap>
              {expVer && (
                <Text strong style={{ fontSize: 13 }}>
                  测试 v{expVer}
                </Text>
              )}
              {expChannel && (
                <Tag color="geekblue" style={{ marginInlineEnd: 0 }}>
                  通道 {expChannel}
                </Tag>
              )}
              {dl?.audit_status ? (
                <Tag
                  color={
                    dl.audit_status.status === 0
                      ? 'blue'
                      : dl.audit_status.status === 1
                        ? 'red'
                        : 'processing'
                  }
                  style={{ marginInlineEnd: 0 }}
                >
                  {dl.audit_status.status_label}
                </Tag>
              ) : rel ? (
                <Tag color={meta.color} style={{ marginInlineEnd: 0 }}>
                  {stageLabel}
                </Tag>
              ) : null}
              {isExpired && (
                <Tag color="warning" style={{ marginInlineEnd: 0 }}>
                  测试码已过期
                </Tag>
              )}
            </Space>
            <Text type="secondary" style={{ fontSize: 11 }} ellipsis={{ tooltip: expDesc }}>
              {formatTs(expTime)}
              {expDesc ? ` · ${expDesc}` : ''}
            </Text>
          </Space>
        );
      },
    },
    {
      title: '小游戏端自主闸门',
      key: 'dy_control',
      width: 190,
      render: (_, row) => {
        const c = row.control;
        return (
          <Space wrap size={4}>
            {c.maintenance_mode ? (
              <Tag color="red" icon={<StopOutlined />}>
                维护熔断中
              </Tag>
            ) : (
              <Tag color="default">正常对外</Tag>
            )}
            {c.min_version && (
              <Tag color={c.force_update ? 'volcano' : 'blue'}>
                {c.force_update ? '强更' : '最低'} ≥ v{c.min_version}
              </Tag>
            )}
            {c.gray_percent > 0 && <Tag color="purple">端内灰度 {c.gray_percent}%</Tag>}
          </Space>
        );
      },
    },
    {
      title: '抖音直发通道 & 控制台',
      key: 'dy_channel',
      width: 190,
      render: (_, row) => (
        <Space direction="vertical" size={2}>
          {row.douyin_live?.third_party_authorized ? (
            <Tag color="green">服务商直发已授权</Tag>
          ) : row.douyin_live?.configured ? (
            <Tooltip title="已配 AppSecret（可实时拉抖音正式码）+ CLI 自动上报测试码；授权抖音第三方服务商后可一键提审/发外网/回滚">
              <Tag color="cyan">直连 + CLI 自动上报</Tag>
            </Tooltip>
          ) : (
            <Tag color="default">未配抖音密钥</Tag>
          )}
          {row.douyin_live?.console_url && (
            <a
              href={row.douyin_live.console_url}
              target="_blank"
              rel="noopener noreferrer"
              style={{ fontSize: 11 }}
            >
              抖音开放平台后台 ↗
            </a>
          )}
        </Space>
      ),
    },
    {
      title: '操作',
      key: 'dy_action',
      width: 275,
      fixed: 'right',
      render: (_, row) => (
        <Space size={6}>
          {runnerStatus?.douyin_online && row.douyin_app_id && (
            <Button
              size="small"
              icon={<ReloadOutlined />}
              onClick={() => void handleRunnerSync(row.game_key, 'douyin')}
            >
              查进度
            </Button>
          )}
          <Button
            size="small"
            icon={<QrcodeOutlined />}
            disabled={!row.douyin_app_id && !row.latest_douyin_release}
            onClick={() => void openQuickQr(row, 'douyin')}
          >
            测试码
          </Button>
          <Button
            type="primary"
            size="small"
            icon={<RocketOutlined />}
            onClick={() => openWorkbench(row.game_key, 'douyin')}
          >
            版本工作台
          </Button>
        </Space>
      ),
    },
  ];

  const releaseColumns: ColumnsType<GameReleaseRecord> = [
    {
      title: '版本 / 阶段',
      key: 'ver',
      width: 220,
      render: (_, rec) => {
        const meta = RELEASE_STAGE_META[rec.stage] || RELEASE_STAGE_META.trial_uploaded;
        const stageLabel = getReleaseStageLabel(rec.stage, drawerPlatform);
        return (
          <Space direction="vertical" size={2}>
            <Space size={6} wrap>
              <Text strong style={{ fontSize: 14 }}>
                v{rec.version}
              </Text>
              <Tag color={meta.color}>{stageLabel}</Tag>
              {rec.test_channel && (
                <Tag color="geekblue" style={{ marginInlineEnd: 0 }}>
                  通道 {rec.test_channel}
                </Tag>
              )}
            </Space>
            <Text type="secondary" style={{ fontSize: 11 }}>
              {formatTs(rec.updated_at)} · {rec.uploaded_by || 'devtools'}
              {rec.package_size_kb > 0 ? ` · ${(rec.package_size_kb / 1024).toFixed(2)} MB` : ''}
            </Text>
          </Space>
        );
      },
    },
    {
      title: '更新说明 & 验收记录',
      key: 'desc',
      render: (_, rec) => (
        <Space direction="vertical" size={2}>
          <Text style={{ fontSize: 12 }}>{rec.description || '—'}</Text>
          {rec.qa_status !== 'pending' && (
            <Text type={rec.qa_status === 'approved' ? 'success' : 'danger'} style={{ fontSize: 11 }}>
              {rec.qa_status === 'approved' ? '✅ 验收通过' : '❌ 已打回'}
              {rec.qa_reviewer ? ` (${rec.qa_reviewer})` : ''}
              {rec.qa_notes ? `：${rec.qa_notes}` : ''}
            </Text>
          )}
          {rec.wx_audit_reason && (
            <Text type="danger" style={{ fontSize: 11 }}>
              {drawerPlatform === 'douyin' ? '抖音审核意见' : '微信审核意见'}：{rec.wx_audit_reason}
            </Text>
          )}
          {rec.qr_short_url && (
            <Space size={6}>
              <Text type="secondary" style={{ fontSize: 11 }}>
                测试短链：
              </Text>
              <Button
                type="link"
                size="small"
                style={{ padding: 0, height: 'auto', fontSize: 11 }}
                icon={<CopyOutlined />}
                onClick={() => copyText(rec.qr_short_url || '', '已复制抖音测试短链')}
              >
                一键复制
              </Button>
            </Space>
          )}
        </Space>
      ),
    },
    {
      title: '自主可控操作',
      key: 'ops',
      width: 320,
      render: (_, rec) => (
        <Space wrap size={6}>
          {(rec.stage === 'trial_uploaded' || rec.stage === 'rejected') && (
            <>
              <Button
                type="primary"
                size="small"
                icon={<CheckCircleOutlined />}
                onClick={() => {
                  setReviewTarget({ release: rec, decision: 'approved' });
                  setReviewNotes('体验服核心玩法、广告、登录、存档验收通过');
                }}
              >
                验收通过
              </Button>
              <Popconfirm
                title={`确认 v${rec.version} 验收通过并直接提交审核？`}
                onConfirm={() => void handleSubmitAudit(rec, true)}
              >
                <Button size="small" icon={<SendOutlined />}>
                  验收并提审
                </Button>
              </Popconfirm>
              <Button
                danger
                size="small"
                icon={<CloseCircleOutlined />}
                onClick={() => {
                  setReviewTarget({ release: rec, decision: 'rejected' });
                  setReviewNotes('');
                }}
              >
                打回
              </Button>
            </>
          )}
          {rec.stage === 'trial_verified' && (
            <>
              <Button
                size="small"
                icon={<SendOutlined />}
                onClick={() => void handleSubmitAudit(rec)}
              >
                提审
              </Button>
              <Button
                type="primary"
                size="small"
                icon={<RocketOutlined />}
                onClick={() => openPublishModal(rec, 'full')}
              >
                发外网
              </Button>
              <Button
                size="small"
                onClick={() => openPublishModal(rec, 'gray')}
              >
                灰度
              </Button>
            </>
          )}
          {rec.stage === 'audit_submitted' && (
            <>
              {((rec.platform === 'wechat' && runnerStatus?.wechat_online) ||
                (rec.platform === 'douyin' && runnerStatus?.douyin_online)) && (
                <Button
                  type="primary"
                  size="small"
                  icon={<ReloadOutlined />}
                  onClick={() =>
                    void handleRunnerSync(
                      rec.game_key,
                      rec.platform === 'douyin' ? 'douyin' : 'wechat',
                    )
                  }
                >
                  查实时进度
                </Button>
              )}
              <Button
                size="small"
                onClick={() =>
                  void handleManualStage(rec.id, 'audit_approved', `v${rec.version} 已标为待发外网`)
                }
              >
                标为待发外网
              </Button>
              <Popconfirm
                title={`确认 v${rec.version} 已在后台发布外网？`}
                onConfirm={() =>
                  void handleManualStage(rec.id, 'released', `v${rec.version} 已标为已发外网`)
                }
              >
                <Button size="small">已发外网</Button>
              </Popconfirm>
              {(rec.platform === 'douyin' || runnerStatus?.wechat_online) && (
                <Popconfirm
                  title="确认撤回审核？"
                  onConfirm={() => void handleUndoAudit(rec)}
                >
                  <Button size="small">撤回审核</Button>
                </Popconfirm>
              )}
            </>
          )}
          {(rec.stage === 'audit_approved' || rec.stage === 'gray_releasing') && (
            <>
              {rec.platform === 'wechat' && !runnerStatus?.wechat_online ? (
                <>
                  <Button
                    type="primary"
                    size="small"
                    icon={<RocketOutlined />}
                    href="https://mp.weixin.qq.com/"
                    target="_blank"
                  >
                    去公众平台发布
                  </Button>
                  <Popconfirm
                    title={`确认 v${rec.version} 已在微信公众平台发外网？`}
                    onConfirm={() =>
                      void handleManualStage(rec.id, 'released', `v${rec.version} 已标为已发外网`)
                    }
                  >
                    <Button size="small">已发外网</Button>
                  </Popconfirm>
                </>
              ) : (
                <>
                  <Button
                    type="primary"
                    size="small"
                    icon={<RocketOutlined />}
                    onClick={() => openPublishModal(rec, 'full')}
                  >
                    全量发外网
                  </Button>
                  <Button size="small" onClick={() => openPublishModal(rec, 'gray')}>
                    {rec.platform === 'wechat' ? '分阶段灰度' : '调整灰度'}
                  </Button>
                  {rec.platform === 'wechat' && (
                    <Popconfirm
                      title={`确认 v${rec.version} 已在微信公众平台发外网？`}
                      onConfirm={() =>
                        void handleManualStage(rec.id, 'released', `v${rec.version} 已标为已发外网`)
                      }
                    >
                      <Button size="small">标已发</Button>
                    </Popconfirm>
                  )}
                </>
              )}
            </>
          )}
          {rec.stage === 'released' && (
            <Tag color="green" icon={<CheckCircleOutlined />}>
              当前外网已发布
            </Tag>
          )}
        </Space>
      ),
    },
  ];

  const isDouyinOverview = activePlatform === 'douyin';
  const isDouyinDrawer = drawerPlatform === 'douyin';
  const isDouyinQuickQr = quickQrPlatform === 'douyin';
  const isDouyinPublish = publishTarget?.platform === 'douyin' || isDouyinDrawer;
  const isDouyinGuide = Boolean(guideResult?.mp_url && guideResult.mp_url.includes('open-douyin.com'));

  return (
    <Space direction="vertical" size={14} style={{ width: '100%' }}>
      {/* 渠道切换栏：微信小游戏 / 抖音小游戏 */}
      <Card size="small" bodyStyle={{ padding: '10px 14px' }}>
        <Space wrap style={{ width: '100%', justifyContent: 'space-between' }}>
          <Space wrap size={12}>
            <Radio.Group
              value={activePlatform}
              onChange={(e) => setActivePlatform(e.target.value as ReleasePlatform)}
              optionType="button"
              buttonStyle="solid"
            >
              <Radio.Button value="wechat">
                微信小游戏（{rows.length}）
              </Radio.Button>
              <Radio.Button value="douyin">
                <Space size={6}>
                  <span>抖音小游戏（{douyinConfiguredCount}）</span>
                  {douyinPendingTotal > 0 && <Badge count={douyinPendingTotal} size="small" />}
                </Space>
              </Radio.Button>
            </Radio.Group>
            {isDouyinOverview && (
              <Checkbox
                checked={onlyConfiguredDouyin}
                onChange={(e) => setOnlyConfiguredDouyin(e.target.checked)}
              >
                仅展示已接入抖音的小游戏（{douyinConfiguredCount}）
              </Checkbox>
            )}
          </Space>
          <Space wrap>
            <Button
              size="small"
              icon={<SettingOutlined />}
              onClick={() =>
                isDouyinOverview ? setDouyinOpenModalOpen(true) : setOpenModalOpen(true)
              }
            >
              {isDouyinOverview ? '抖音第三方服务商配置' : '微信第三方平台配置'}
            </Button>
            <Button
              size="small"
              icon={<ReloadOutlined />}
              loading={loading}
              onClick={() => void loadOverview(true)}
            >
              {isDouyinOverview ? '全量同步抖音' : '全量同步微信'}
            </Button>
          </Space>
        </Space>
      </Card>

      <Row gutter={[12, 12]}>
        <Col xs={12} md={6}>
          <Card size="small">
            <Statistic
              title={isDouyinOverview ? '待发外网（抖音）' : '待发外网（微信）'}
              value={kpis.readyPublishCount}
              suffix="款"
              valueStyle={{ color: kpis.readyPublishCount > 0 ? '#7c3aed' : undefined }}
            />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small">
            <Statistic
              title={isDouyinOverview ? '审核中（抖音）' : '已提审待跟进'}
              value={kpis.inAuditCount}
              suffix="款"
              valueStyle={{ color: kpis.inAuditCount > 0 ? '#d97706' : undefined }}
            />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small">
            <Statistic
              title={isDouyinOverview ? '已接入抖音 / 已上线' : '已接入微信 / 已上线'}
              value={kpis.onlineCount}
              suffix={`/ ${kpis.total}`}
              valueStyle={{ color: '#0f766e' }}
            />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small">
            <Statistic
              title={isDouyinOverview ? '发版服务状态（抖音）' : '微信免扫码 / 盯审通道'}
              value={
                isDouyinOverview
                  ? runnerStatus
                    ? runnerStatus.douyin_online
                      ? '在线'
                      : '离线'
                    : '检测中'
                  : runnerStatus?.wechat_online
                    ? `全 ${rows.length} 款`
                    : '执行器离线'
              }
              suffix={!isDouyinOverview && runnerStatus?.wechat_online ? `免登 · ${wxMpAliveCount}款盯审` : undefined}
              valueStyle={{
                color:
                  runnerStatus && (isDouyinOverview ? runnerStatus.douyin_online : runnerStatus.wechat_online)
                    ? '#16a34a'
                    : '#d97706',
              }}
            />
          </Card>
        </Col>
      </Row>

      {!isDouyinOverview && runnerStatus?.wechat_online && (
        <Alert
          type="success"
          showIcon
          message={
            <Space wrap style={{ width: '100%', justifyContent: 'space-between' }}>
              <span>
                微信双通道极简保活已就绪：1 次全局登录覆盖全部 {rows.length} 款小游戏（自动同步开发版 + 零扫码提审），已接入后台纯 HTTP 盯审/发外网 {wxMpAliveCount} 款
              </span>
              <Button
                size="small"
                icon={<CopyOutlined />}
                onClick={() =>
                  copyText(
                    'cd /Users/huyi/dk_proj/game-analysis && npm run runner:wx-helper-sync',
                    '已复制全局免扫码一键同步命令',
                  )
                }
              >
                复制全游免登同步命令
              </Button>
            </Space>
          }
          description="无需再把 15 款小游戏逐个登录 MP！日常查开发版与一键提审全部复用 1 次全局登录；仅当某款游戏正在审核中需自动盯过审或一键发外网时，按需点「扫码接入 MP 盯审」即可（后台纯 HTTP 极速保活：在审每 3 分钟盯盘、稳态每 15 分钟轻保活）。"
        />
      )}

      {actionLists.readyToPublish.length > 0 && (
        <Alert
          type="info"
          showIcon
          icon={<RocketOutlined style={{ color: '#7c3aed' }} />}
          style={{
            background: '#f5f3ff',
            borderColor: '#c4b5fd',
          }}
          message={
            <Space wrap style={{ width: '100%', justifyContent: 'space-between' }}>
              <Text strong style={{ color: '#5b21b6' }}>
                待发外网（{actionLists.readyToPublish.length} 款可发布）
              </Text>
              {!isDouyinOverview && (
                <Button
                  size="small"
                  type="primary"
                  style={{ background: '#7c3aed', borderColor: '#7c3aed' }}
                  href="https://mp.weixin.qq.com/"
                  target="_blank"
                >
                  打开微信公众平台发外网
                </Button>
              )}
            </Space>
          }
          description={
            <Space wrap size={[8, 8]} style={{ marginTop: 6 }}>
              {actionLists.readyToPublish.map((item) => (
                <Space
                  key={item.game_key}
                  size={6}
                  style={{
                    background: '#ffffff',
                    border: '1px solid #ddd6fe',
                    borderRadius: 8,
                    padding: '4px 10px',
                  }}
                >
                  <GameIcon gameKey={item.game_key} name={item.display_name} className="manage-game-icon" />
                  <Text strong>{item.display_name}</Text>
                  <Tag color="purple" style={{ margin: 0 }}>
                    v{item.version}
                  </Tag>
                  {((!isDouyinOverview && runnerStatus?.wechat_online) ||
                    (isDouyinOverview && runnerStatus?.douyin_online)) && (
                    <Button
                      type="primary"
                      size="small"
                      style={{ height: 22, padding: '0 8px', fontSize: 12 }}
                      onClick={() => openPublishModal(item.release, 'full')}
                    >
                      发外网
                    </Button>
                  )}
                  <Button
                    type="link"
                    size="small"
                    style={{ padding: '0 4px', height: 'auto' }}
                    onClick={() => openWorkbench(item.game_key, activePlatform)}
                  >
                    详情
                  </Button>
                  <Popconfirm
                    title={`确认 ${item.display_name} v${item.version} 已发布外网？`}
                    onConfirm={() =>
                      void handleManualStage(
                        item.release_id,
                        'released',
                        `${item.display_name} v${item.version} 已标为已发外网`,
                      )
                    }
                  >
                    <Button
                      type="link"
                      size="small"
                      style={{ padding: '0 4px', height: 'auto', color: '#059669' }}
                    >
                      标已发
                    </Button>
                  </Popconfirm>
                </Space>
              ))}
            </Space>
          }
        />
      )}

      {actionLists.inAudit.length > 0 && (
        <Alert
          type="warning"
          showIcon
          message={
            <Text strong style={{ color: '#92400e' }}>
              已提审待跟进（{actionLists.inAudit.length} 款）
            </Text>
          }
          description={
            <Space wrap size={[8, 8]} style={{ marginTop: 6 }}>
              {actionLists.inAudit.map((item) => (
                <Space
                  key={item.game_key}
                  size={6}
                  style={{
                    background: '#ffffff',
                    border: '1px solid #fde68a',
                    borderRadius: 8,
                    padding: '4px 10px',
                  }}
                >
                  <GameIcon gameKey={item.game_key} name={item.display_name} className="manage-game-icon" />
                  <Text strong>{item.display_name}</Text>
                  <Tag color="orange" style={{ margin: 0 }}>
                    v{item.version} · {formatElapsed(item.updated_at)}
                  </Tag>
                  {((!isDouyinOverview && runnerStatus?.wechat_online) ||
                    (isDouyinOverview && runnerStatus?.douyin_online)) && (
                    <Button
                      type="primary"
                      size="small"
                      style={{ height: 22, padding: '0 8px', fontSize: 12 }}
                      onClick={() => void handleRunnerSync(item.game_key, activePlatform)}
                    >
                      {!isDouyinOverview && !item.mp_alive ? '扫码查进度' : '查进度'}
                    </Button>
                  )}
                  <Button
                    type="link"
                    size="small"
                    style={{ padding: '0 4px', height: 'auto', color: '#7c3aed' }}
                    onClick={() =>
                      void handleManualStage(
                        item.release_id,
                        'audit_approved',
                        `${item.display_name} v${item.version} 已标为待发外网`,
                      )
                    }
                  >
                    标为待发外网
                  </Button>
                  <Button
                    type="link"
                    size="small"
                    style={{ padding: '0 4px', height: 'auto' }}
                    onClick={() => openWorkbench(item.game_key, activePlatform)}
                  >
                    详情
                  </Button>
                </Space>
              ))}
            </Space>
          }
        />
      )}

      {loadError && <Alert type="error" showIcon message={loadError} />}

      <Card
        size="small"
        title={
          <Space>
            <RocketOutlined style={{ color: '#0f766e' }} />
            <span>{isDouyinOverview ? '抖音小游戏版本总览矩阵' : '微信小游戏版本总览矩阵'}</span>
            {syncedAt > 0 && (
              <Text type="secondary" style={{ fontSize: 12, fontWeight: 400 }}>
                最近同步 {formatTs(syncedAt)}
              </Text>
            )}
          </Space>
        }
      >
        <Table<GameReleaseOverviewRow>
          rowKey="game_key"
          size="small"
          loading={loading}
          columns={isDouyinOverview ? douyinOverviewColumns : overviewColumns}
          dataSource={filteredRows}
          scroll={{ x: 1280 }}
          pagination={false}
        />
      </Card>

      {/* 单游戏极致版本工作台 */}
      <Drawer
        width={960}
        open={Boolean(drawerGameKey)}
        onClose={() => setDrawerGameKey('')}
        title={
          detail ? (
            <Space size={10} wrap>
              <GameIcon
                gameKey={detail.game.game_key}
                name={detail.game.display_name}
                className="manage-game-icon"
              />
              <span>{detail.game.display_name} · 版本管理工作台</span>
              <Radio.Group
                size="small"
                value={drawerPlatform}
                onChange={(e) => switchDrawerPlatform(e.target.value as ReleasePlatform)}
                optionType="button"
                buttonStyle="solid"
              >
                <Radio.Button value="wechat">微信</Radio.Button>
                <Radio.Button value="douyin">抖音</Radio.Button>
              </Radio.Group>
              <Tag color={isDouyinDrawer ? 'magenta' : 'blue'}>
                {isDouyinDrawer
                  ? detail.game.douyin_app_id || '未配抖音 AppID'
                  : detail.game.wechat_app_id || '无 AppID'}
              </Tag>
              {(isDouyinDrawer
                ? detail.douyin_live.online_version
                : detail.wechat_live.online_version) && (
                <Tag color="green">
                  外网 v
                  {isDouyinDrawer
                    ? detail.douyin_live.online_version
                    : detail.wechat_live.online_version}
                </Tag>
              )}
            </Space>
          ) : (
            '版本管理工作台'
          )
        }
        extra={
          drawerGameKey && (
            <Space size={8}>
              {((!isDouyinDrawer && runnerStatus?.wechat_online) ||
                (isDouyinDrawer && runnerStatus?.douyin_online)) && (
                <>
                  <Button
                    type="primary"
                    size="small"
                    icon={<ReloadOutlined />}
                    onClick={() => void handleRunnerSync(drawerGameKey, drawerPlatform)}
                  >
                    {isDouyinDrawer
                      ? '同步抖音三态'
                      : detail?.wx_mp_session?.session_alive
                        ? '后台HTTP刷新三态'
                        : '免扫码查开发版'}
                  </Button>
                  {!isDouyinDrawer && !detail?.wx_mp_session?.session_alive && (
                    <Button
                      size="small"
                      icon={<QrcodeOutlined />}
                      onClick={() =>
                        void handleRunnerSync(drawerGameKey, 'wechat', { forceMpLogin: true })
                      }
                    >
                      按需扫码盯审
                    </Button>
                  )}
                </>
              )}
              <Button
                size="small"
                icon={<ReloadOutlined />}
                loading={detailLoading}
                onClick={() => {
                  void loadDetail(drawerGameKey, drawerPlatform, true);
                  void loadQrCodesForDrawer(drawerGameKey, drawerPlatform);
                }}
              >
                刷新
              </Button>
            </Space>
          )
        }
      >
        {detailLoading && !detail ? (
          <div style={{ padding: 60, textAlign: 'center' }}>
            <Spin size="large" />
          </div>
        ) : detail ? (
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            {/* 三栏版本视图：线上版本 / 审核版本 / 体验(测试)版本 */}
            {isDouyinDrawer ? (
              <Row gutter={12}>
                <Col xs={24} md={8}>
                  <Card size="small" title="抖音线上版本（外网）">
                    {detail.douyin_live.online_version ? (
                      <Space direction="vertical" size={4}>
                        <Tag color="green" style={{ fontSize: 15, padding: '2px 8px' }}>
                          v{detail.douyin_live.online_version}
                        </Tag>
                        <Text type="secondary" style={{ fontSize: 12 }}>
                          {formatTs(detail.douyin_live.online_commit_time)}
                        </Text>
                        <Text style={{ fontSize: 12 }}>{detail.douyin_live.online_desc || '—'}</Text>
                      </Space>
                    ) : (
                      <Space direction="vertical" size={4}>
                        <Text type="secondary" style={{ fontSize: 12 }}>
                          {detail.douyin_live.third_party_authorized
                            ? '暂未发布抖音外网版本'
                            : '需完成抖音第三方服务商授权后自动拉取线上版'}
                        </Text>
                        {!detail.douyin_live.third_party_authorized && (
                          <Button
                            type="link"
                            size="small"
                            style={{ padding: 0 }}
                            onClick={() => setDouyinOpenModalOpen(true)}
                          >
                            查看服务商接入配置 ›
                          </Button>
                        )}
                      </Space>
                    )}
                  </Card>
                </Col>
                <Col xs={24} md={8}>
                  <Card size="small" title="抖音审核版本">
                    {detail.douyin_live.audit_status ? (
                      <Space direction="vertical" size={4}>
                        <Tag
                          color={
                            detail.douyin_live.audit_status.status === 0
                              ? 'green'
                              : detail.douyin_live.audit_status.status === 1
                                ? 'red'
                                : 'processing'
                          }
                          style={{ fontSize: 14, padding: '2px 8px' }}
                        >
                          {detail.douyin_live.audit_status.status_label}
                          {detail.douyin_live.audit_status.audit_version
                            ? ` · v${detail.douyin_live.audit_status.audit_version}`
                            : ''}
                        </Tag>
                        {detail.douyin_live.audit_status.host_names &&
                          detail.douyin_live.audit_status.host_names.length > 0 && (
                            <Text type="secondary" style={{ fontSize: 12 }}>
                              宿主：{detail.douyin_live.audit_status.host_names.join(', ')}
                            </Text>
                          )}
                        {detail.douyin_live.audit_status.reason && (
                          <Text type="danger" style={{ fontSize: 12 }}>
                            {detail.douyin_live.audit_status.reason}
                          </Text>
                        )}
                      </Space>
                    ) : (
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        {detail.douyin_live.third_party_authorized
                          ? '当前无审核中版本'
                          : '待服务商授权后实时拉取抖音审核进度'}
                      </Text>
                    )}
                  </Card>
                </Col>
                <Col xs={24} md={8}>
                  <Card size="small" title="抖音测试版本（CLI 自动同步）">
                    {detail.douyin_live.exp_version || detail.releases[0] ? (
                      <Space direction="vertical" size={4}>
                        <Space size={6} wrap>
                          <Tag color="cyan" style={{ fontSize: 15, padding: '2px 8px' }}>
                            v{detail.douyin_live.exp_version || detail.releases[0]?.version}
                          </Tag>
                          {(detail.douyin_live.exp_channel || detail.releases[0]?.test_channel) && (
                            <Tag color="geekblue">
                              通道 {detail.douyin_live.exp_channel || detail.releases[0]?.test_channel}
                            </Tag>
                          )}
                        </Space>
                        <Text type="secondary" style={{ fontSize: 12 }}>
                          {formatTs(
                            detail.douyin_live.exp_commit_time || detail.releases[0]?.updated_at,
                          )}
                        </Text>
                        <Text style={{ fontSize: 12 }} ellipsis={{ tooltip: true }}>
                          {detail.douyin_live.exp_desc ||
                            detail.releases[0]?.description ||
                            'tmg upload 自动上传同步'}
                        </Text>
                      </Space>
                    ) : (
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        等待 release_minigame.mjs --platform dy 自动上传同步
                      </Text>
                    )}
                  </Card>
                </Col>
              </Row>
            ) : (
              <Row gutter={12}>
                <Col xs={24} md={8}>
                  <Card size="small" title="线上版本（外网）">
                    {detail.wechat_live.online_version ? (
                      <Space direction="vertical" size={4}>
                        <Tag color="green" style={{ fontSize: 15, padding: '2px 8px' }}>
                          v{detail.wechat_live.online_version}
                        </Tag>
                        <Text type="secondary" style={{ fontSize: 12 }}>
                          {formatTs(detail.wechat_live.online_commit_time)}
                        </Text>
                        <Text style={{ fontSize: 12 }}>{detail.wechat_live.online_desc || '—'}</Text>
                      </Space>
                    ) : detail.wechat_live.last_rollback_version ? (
                      <Space direction="vertical" size={4}>
                        <Tag color="blue">已上线 · 点右上角查进度同步</Tag>
                        <Text type="secondary" style={{ fontSize: 12 }}>
                          微信可回滚上一历史版：v{detail.wechat_live.last_rollback_version}（非当前线上版）
                        </Text>
                        {runnerStatus?.wechat_online && (
                          <Button
                            type="link"
                            size="small"
                            style={{ padding: 0 }}
                            onClick={() => void handleRunnerSync(detail.game.game_key, 'wechat')}
                          >
                            立即同步微信 MP 线上版本 ›
                          </Button>
                        )}
                      </Space>
                    ) : (
                      <Text type="secondary">暂未发布外网</Text>
                    )}
                  </Card>
                </Col>
                <Col xs={24} md={8}>
                  <Card size="small" title="审核版本">
                    {detail.wechat_live.audit_status ? (
                      <Space direction="vertical" size={4}>
                        <Tag
                          color={
                            detail.wechat_live.audit_status.status === 0
                              ? 'green'
                              : detail.wechat_live.audit_status.status === 1
                                ? 'red'
                                : 'processing'
                          }
                          style={{ fontSize: 14, padding: '2px 8px' }}
                        >
                          {detail.wechat_live.audit_status.status_label}
                          {detail.wechat_live.audit_status.audit_version
                            ? ` · v${detail.wechat_live.audit_status.audit_version}`
                            : ''}
                        </Tag>
                        {detail.wechat_live.audit_status.audit_id && (
                          <Text type="secondary" style={{ fontSize: 12 }}>
                            审核单号：{detail.wechat_live.audit_status.audit_id}
                          </Text>
                        )}
                        {detail.wx_mp_session?.last_synced_at ? (
                          <Text type="secondary" style={{ fontSize: 11 }}>
                            MP 巡检：{formatTs(detail.wx_mp_session.last_synced_at)}
                          </Text>
                        ) : null}
                        {detail.wechat_live.audit_status.reason && (
                          <Text type="danger" style={{ fontSize: 12 }}>
                            {detail.wechat_live.audit_status.reason}
                          </Text>
                        )}
                      </Space>
                    ) : (
                      <Space direction="vertical" size={4}>
                        <Text type="secondary" style={{ fontSize: 12 }}>
                          {detail.wx_mp_session?.session_alive
                            ? '当前无审核中版本（后台纯 HTTP 轻量保活中）'
                            : '日常查开发版与提审已由全局 1 登覆盖；如需自动盯审过审与一键发外网，可点右上角「按需扫码盯审」'}
                        </Text>
                      </Space>
                    )}
                  </Card>
                </Col>
                <Col xs={24} md={8}>
                  <Card size="small" title="体验版本（自动同步）">
                    {detail.wechat_live.exp_version || detail.releases[0] ? (
                      <Space direction="vertical" size={4}>
                        <Tag color="cyan" style={{ fontSize: 15, padding: '2px 8px' }}>
                          v{detail.wechat_live.exp_version || detail.releases[0]?.version}
                        </Tag>
                        <Text type="secondary" style={{ fontSize: 12 }}>
                          {formatTs(
                            detail.wechat_live.exp_commit_time || detail.releases[0]?.updated_at,
                          )}
                        </Text>
                        <Text style={{ fontSize: 12 }} ellipsis={{ tooltip: true }}>
                          {detail.wechat_live.exp_desc || detail.releases[0]?.description || 'AI 自动上传同步'}
                        </Text>
                      </Space>
                    ) : (
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        等待 AI 上传或第三方授权自动拉取
                      </Text>
                    )}
                  </Card>
                </Col>
              </Row>
            )}

            {/* 顶部实时概览 + 双码 */}
            <Row gutter={12}>
              <Col xs={24} md={14}>
                {isDouyinDrawer ? (
                  <Card size="small" title="抖音通道与控制台信息">
                    <Descriptions size="small" column={2}>
                      <Descriptions.Item label="抖音 AppID">
                        <Text code>{detail.game.douyin_app_id || '未配置'}</Text>
                      </Descriptions.Item>
                      <Descriptions.Item label="测试通道">
                        {detail.douyin_live.exp_channel || trialQrMeta.test_channel || '默认通道'}
                      </Descriptions.Item>
                      <Descriptions.Item label="测试码有效期">
                        {detail.douyin_live.exp_qr_expire_at || trialQrMeta.expire_at
                          ? formatTs(detail.douyin_live.exp_qr_expire_at || trialQrMeta.expire_at)
                          : '随最新 CLI 上传更新'}
                      </Descriptions.Item>
                      <Descriptions.Item label="抖音控制台">
                        {detail.douyin_live.console_url ? (
                          <a
                            href={detail.douyin_live.console_url}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            打开抖音开放平台 ↗
                          </a>
                        ) : (
                          '—'
                        )}
                      </Descriptions.Item>
                      <Descriptions.Item label="抖音直发通道" span={2}>
                        {detail.douyin_live.third_party_authorized ? (
                          <Tag color="green">
                            第三方服务商已授权（支持一键提审 / 撤回 / 发外网 / 回滚）
                          </Tag>
                        ) : (
                          <Space size={6} wrap>
                            <Tag color="cyan">AppSecret 直连 + CLI 自动回传测试码</Tag>
                            <Button
                              type="link"
                              size="small"
                              style={{ padding: 0 }}
                              onClick={() => setDouyinOpenModalOpen(true)}
                            >
                              配置服务商一键提审/发外网
                            </Button>
                          </Space>
                        )}
                      </Descriptions.Item>
                    </Descriptions>
                  </Card>
                ) : (
                  <Card size="small" title="微信主体与通道信息">
                    <Descriptions size="small" column={2}>
                      <Descriptions.Item label="主体名称" span={2}>
                        {detail.wechat_live.principal_name || '深圳幸运呱科技有限公司'}
                      </Descriptions.Item>
                      <Descriptions.Item label="微信灰度计划">
                        {detail.wechat_live.gray_plan && detail.wechat_live.gray_plan.status === 1 ? (
                          <Tag color="purple">
                            灰度中 {detail.wechat_live.gray_plan.gray_percentage}%
                          </Tag>
                        ) : (
                          '无进行中灰度'
                        )}
                      </Descriptions.Item>
                      <Descriptions.Item label="体验成员数">
                        {detail.wechat_live.experiencer_count != null
                          ? `${detail.wechat_live.experiencer_count} 人`
                          : '—'}
                      </Descriptions.Item>
                      <Descriptions.Item label="微信保活与盯审" span={2}>
                        {detail.wx_mp_session?.session_alive ? (
                          <Space size={6} wrap>
                            <Tag color="green">
                              后台纯 HTTP 保活中（在审3m / 稳态15m）
                            </Tag>
                            <Text type="secondary" style={{ fontSize: 11 }}>
                              最近同步：{formatTs(detail.wx_mp_session.last_synced_at)}
                              {detail.wx_mp_session.account_name
                                ? ` · ${detail.wx_mp_session.account_name}`
                                : ''}
                            </Text>
                          </Space>
                        ) : (
                          <Space size={6} wrap>
                            <Tag color="cyan">
                              全局 1 登免扫码已覆盖（开发版 + 提审）
                            </Tag>
                            {detail.wx_mp_session?.last_alive_at && (
                              <Tag color="orange">原 MP 盯审已过期</Tag>
                            )}
                            {runnerStatus?.wechat_online && (
                              <Button
                                type="link"
                                size="small"
                                style={{ padding: 0 }}
                                onClick={() =>
                                  void handleRunnerSync(detail.game.game_key, 'wechat', {
                                    forceMpLogin: true,
                                  })
                                }
                              >
                                按需扫码接入 MP 盯审 / 发外网
                              </Button>
                            )}
                          </Space>
                        )}
                      </Descriptions.Item>
                      {detail.wx_mp_session && detail.wx_mp_session.draft_versions.length > 0 && (
                        <Descriptions.Item label="MP 开发草稿列表" span={2}>
                          <Space wrap size={[6, 6]}>
                            {detail.wx_mp_session.draft_versions.map((d) => (
                              <Tooltip
                                key={d.version}
                                title={`${d.submit_time || ''}${d.desc ? ` · ${d.desc}` : ''}`}
                              >
                                <Tag color="geekblue" style={{ marginInlineEnd: 0 }}>
                                  v{d.version}
                                  {d.desc ? ` · ${d.desc.slice(0, 18)}` : ''}
                                </Tag>
                              </Tooltip>
                            ))}
                          </Space>
                        </Descriptions.Item>
                      )}
                    </Descriptions>
                  </Card>
                )}
              </Col>
              <Col xs={24} md={10}>
                <Card
                  size="small"
                  title={isDouyinDrawer ? '抖音 App 扫码直达' : '扫码直达（微信实时生成）'}
                >
                  {qrLoading ? (
                    <div style={{ textAlign: 'center', padding: 32 }}>
                      <Spin />
                    </div>
                  ) : (
                    <Row gutter={8} justify="space-around" style={{ textAlign: 'center' }}>
                      <Col span={12}>
                        {trialQrMeta.data_url ? (
                          <img
                            src={trialQrMeta.data_url}
                            alt={isDouyinDrawer ? '抖音测试码' : '体验版太阳码'}
                            style={{ width: 120, height: 120, borderRadius: 8, border: '1px solid #eee' }}
                          />
                        ) : (
                          <div style={{ height: 120, lineHeight: '120px', color: '#999', fontSize: 12 }}>
                            {isDouyinDrawer ? '待 CLI 上传回传' : '暂无体验版码'}
                          </div>
                        )}
                        <div style={{ marginTop: 4, fontSize: 12, fontWeight: 600 }}>
                          {isDouyinDrawer ? '抖音测试码' : '体验服码'}
                        </div>
                        {isDouyinDrawer && trialQrMeta.short_url && (
                          <Button
                            type="link"
                            size="small"
                            icon={<CopyOutlined />}
                            style={{ padding: 0, fontSize: 11 }}
                            onClick={() => copyText(trialQrMeta.short_url, '已复制抖音测试短链')}
                          >
                            复制短链
                          </Button>
                        )}
                      </Col>
                      <Col span={12}>
                        {releaseQrUrl ? (
                          <img
                            src={releaseQrUrl}
                            alt={isDouyinDrawer ? '抖音正式码' : '正式版太阳码'}
                            style={{ width: 120, height: 120, borderRadius: 8, border: '1px solid #eee' }}
                          />
                        ) : (
                          <div style={{ height: 120, lineHeight: '120px', color: '#999', fontSize: 12 }}>
                            尚未发外网
                          </div>
                        )}
                        <div style={{ marginTop: 4, fontSize: 12, fontWeight: 600 }}>
                          {isDouyinDrawer ? '抖音正式码' : '外网正式码'}
                        </div>
                      </Col>
                    </Row>
                  )}
                </Card>
              </Col>
            </Row>

            {/* 体验版验收 & 发外网流转列表 */}
            <Card
              size="small"
              title={
                <Space>
                  <SafetyCertificateOutlined style={{ color: '#0f766e' }} />
                  <span>
                    {isDouyinDrawer
                      ? '抖音测试版验收 → 提审 → 发外网流水线（全程人工可控）'
                      : '体验服版本验收 → 提审 → 发外网流水线'}
                  </span>
                  <Badge count={detail.releases.length} color="#0f766e" />
                </Space>
              }
            >
              <Table<GameReleaseRecord>
                rowKey="id"
                size="small"
                columns={releaseColumns}
                dataSource={detail.releases}
                pagination={{ pageSize: 8, hideOnSinglePage: true }}
                locale={{
                  emptyText: isDouyinDrawer
                    ? '每次通过 release_minigame.mjs --platform dy 上传抖音测试版后，版本与测试二维码将自动上报至此列表（绝不自动提审或发外网）。'
                    : 'AI 每次通过 upload_wx.mjs / release_wx.mjs 上传体验版，或授权第三方平台后，微信体验版将自动出现在此列表（无需手动登记）。',
                }}
              />
            </Card>

            {/* 小游戏端自主可控运行时闸门 */}
            <Card
              size="small"
              title={
                <Space>
                  <ThunderboltOutlined style={{ color: '#722ed1' }} />
                  <span>小游戏端自主外网版本闸门（publish_sdk 实时生效，不依赖平台审核）</span>
                </Space>
              }
            >
              <Form form={controlForm} layout="vertical" size="small">
                <Row gutter={12}>
                  <Col xs={12} md={6}>
                    <Form.Item label="最新外网版本 (latest_version)" name="latest_version">
                      <Input placeholder="如 1.0.8" />
                    </Form.Item>
                  </Col>
                  <Col xs={12} md={6}>
                    <Form.Item label="最低强更版本 (min_version)" name="min_version">
                      <Input placeholder="留空表示不强更" />
                    </Form.Item>
                  </Col>
                  <Col xs={12} md={6}>
                    <Form.Item label="强制更新提示" name="force_update" valuePropName="checked">
                      <Switch checkedChildren="强更" unCheckedChildren="弱提示" />
                    </Form.Item>
                  </Col>
                  <Col xs={12} md={6}>
                    <Form.Item
                      label="紧急外网维护熔断（GM 豁免）"
                      name="maintenance_mode"
                      valuePropName="checked"
                    >
                      <Switch checkedChildren="熔断停服" unCheckedChildren="正常运行" />
                    </Form.Item>
                  </Col>
                </Row>
                <Row gutter={12}>
                  <Col xs={24} md={10}>
                    <Form.Item label="端内灰度分桶比例 (0~100%，按 OpenID/UnionID 哈希)" name="gray_percent">
                      <InputNumber min={0} max={100} addonAfter="%" style={{ width: '100%' }} />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={14}>
                    <Form.Item label="更新 / 维护公告文案 (notice)" name="notice">
                      <Input placeholder="如：新版本已发布，请重启小游戏体验全新关卡" />
                    </Form.Item>
                  </Col>
                </Row>
                <Form.Item label="自定义特性开关 JSON (feature_flags，可选)" name="feature_flags_text">
                  <Input.TextArea
                    rows={2}
                    placeholder='{"enable_new_boss": true, "ad_banner_v2": true}'
                  />
                </Form.Item>
                <Button
                  type="primary"
                  loading={controlSaving}
                  onClick={() => void handleSaveControl()}
                >
                  保存并实时下发到小游戏端
                </Button>
              </Form>
            </Card>

            {/* 平台线上回滚区域 */}
            {isDouyinDrawer ? (
              <Card size="small" title="抖音线上版本回滚（回退至上一线上稳定版 N-1）">
                <Space
                  style={{ width: '100%', justifyContent: 'space-between' }}
                  wrap
                >
                  <div style={{ fontSize: 12, color: '#555' }}>
                    抖音 OpenAPI <code>/openapi/v1/microapp/package/rollback</code> 支持将当前线上版本一键回滚到上一发布版本；未授权服务商时将同步台账并给出抖音开放平台回滚指引。
                  </div>
                  <Popconfirm
                    title="确认立即回滚抖音线上版本至上一稳定版？"
                    onConfirm={() => void handleDouyinRollback()}
                  >
                    <Button danger size="small" icon={<RollbackOutlined />}>
                      回滚抖音线上版
                    </Button>
                  </Popconfirm>
                </Space>
              </Card>
            ) : (
              <Card size="small" title="微信可回滚历史版本（上一版及更早，不含当前线上最新版）">
                {detail.wechat_live.history_versions.length === 0 ? (
                  <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无微信可回滚历史版本" />
                ) : (
                  <Table<WechatHistoryVersionItem>
                    rowKey={(r) => `${r.app_version}_${r.user_version}`}
                    size="small"
                    pagination={false}
                    dataSource={detail.wechat_live.history_versions}
                    columns={[
                      {
                        title: '历史版本号',
                        dataIndex: 'user_version',
                        width: 140,
                        render: (v: string, _, idx) => (
                          <Space size={4}>
                            <Tag color={idx === 0 ? 'blue' : 'default'}>v{v}</Tag>
                            {idx === 0 && <Text type="secondary" style={{ fontSize: 11 }}>上一版</Text>}
                          </Space>
                        ),
                      },
                      {
                        title: '微信构建号',
                        dataIndex: 'app_version',
                        width: 110,
                      },
                      {
                        title: '历史发布时间',
                        dataIndex: 'commit_time',
                        width: 150,
                        render: (t: number) => formatTs(t),
                      },
                      {
                        title: '版本备注',
                        dataIndex: 'user_desc',
                        render: (d: string) => d || '—',
                      },
                      {
                        title: '操作',
                        width: 115,
                        render: (_, item) => (
                          <Popconfirm
                            title={`确认回滚到历史版本 v${item.user_version}？`}
                            onConfirm={() => void handleRollback(item)}
                          >
                            <Button size="small" danger icon={<RollbackOutlined />}>
                              回滚到此版
                            </Button>
                          </Popconfirm>
                        ),
                      },
                    ]}
                  />
                )}
              </Card>
            )}

            {/* 完整发布审计时间线 */}
            <Card size="small" title="发布操作审计日志">
              {detail.logs.length === 0 ? (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无操作日志" />
              ) : (
                <Timeline
                  items={detail.logs.slice(0, 20).map((log) => ({
                    color:
                      log.result === 'failed'
                        ? 'red'
                        : log.result === 'guided'
                          ? 'blue'
                          : 'green',
                    children: (
                      <div style={{ fontSize: 12 }}>
                        <Space size={6} wrap>
                          <Text strong>{log.action}</Text>
                          {log.version && <Tag style={{ marginInlineEnd: 0 }}>v{log.version}</Tag>}
                          <Tag color="default" style={{ marginInlineEnd: 0 }}>
                            {log.source}
                          </Tag>
                          <Text type="secondary">
                            {log.actor} · {formatTs(log.created_at)}
                          </Text>
                        </Space>
                        {log.detail && (
                          <div style={{ color: '#555', marginTop: 2 }}>{log.detail}</div>
                        )}
                      </div>
                    ),
                  }))}
                />
              )}
            </Card>
          </Space>
        ) : null}
      </Drawer>

      {/* 快捷体验码 / 抖音测试码弹窗 */}
      <Modal
        open={Boolean(quickQrGame)}
        title={
          quickQrGame
            ? `${quickQrGame.display_name} · ${isDouyinQuickQr ? '抖音扫码测试 / 正式码' : '微信实时太阳码'}`
            : '体验码'
        }
        footer={null}
        onCancel={() => setQuickQrGame(null)}
        width={520}
      >
        {quickQrLoading ? (
          <div style={{ textAlign: 'center', padding: 48 }}>
            <Spin />
          </div>
        ) : (
          <Row gutter={16} justify="space-around" style={{ textAlign: 'center', padding: '12px 0' }}>
            <Col span={12}>
              {quickTrialQrMeta.data_url ? (
                <img
                  src={quickTrialQrMeta.data_url}
                  alt={isDouyinQuickQr ? '抖音测试码' : '体验版太阳码'}
                  style={{ width: 180, height: 180, borderRadius: 10, border: '1px solid #eee' }}
                />
              ) : (
                <Empty
                  description={isDouyinQuickQr ? '暂无测试码（请先执行 --platform dy 上传）' : '暂无体验版码'}
                />
              )}
              <div style={{ marginTop: 8, fontWeight: 600 }}>
                {isDouyinQuickQr ? '抖音测试码 (trial)' : '体验服太阳码 (trial)'}
              </div>
              <Space direction="vertical" size={2}>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  {isDouyinQuickQr
                    ? `${quickTrialQrMeta.version ? `v${quickTrialQrMeta.version} · ` : ''}${quickTrialQrMeta.test_channel ? `通道 ${quickTrialQrMeta.test_channel} · ` : ''}抖音 App 扫码体验`
                    : '体验成员微信扫码直达体验服'}
                </Text>
                {isDouyinQuickQr && quickTrialQrMeta.expire_at && (
                  <Text
                    type={quickTrialQrMeta.expire_at < Date.now() ? 'danger' : 'secondary'}
                    style={{ fontSize: 11 }}
                  >
                    有效期至 {formatTs(quickTrialQrMeta.expire_at)}
                  </Text>
                )}
                {isDouyinQuickQr && quickTrialQrMeta.short_url && (
                  <Button
                    size="small"
                    icon={<CopyOutlined />}
                    onClick={() => copyText(quickTrialQrMeta.short_url, '已复制抖音测试短链')}
                  >
                    复制测试短链
                  </Button>
                )}
              </Space>
            </Col>
            <Col span={12}>
              {quickReleaseQr ? (
                <img
                  src={quickReleaseQr}
                  alt={isDouyinQuickQr ? '抖音正式码' : '正式版太阳码'}
                  style={{ width: 180, height: 180, borderRadius: 10, border: '1px solid #eee' }}
                />
              ) : (
                <Empty description="尚未发外网或未配置 AppSecret" />
              )}
              <div style={{ marginTop: 8, fontWeight: 600 }}>
                {isDouyinQuickQr ? '抖音正式码 (release)' : '外网正式码 (release)'}
              </div>
              <Text type="secondary" style={{ fontSize: 12 }}>
                当前外网 v
                {isDouyinQuickQr
                  ? quickQrGame?.douyin_live?.online_version ||
                    (quickQrGame?.latest_douyin_release?.stage === 'released'
                      ? quickQrGame.latest_douyin_release.version
                      : '—')
                  : quickQrGame?.wechat_live.online_version || '—'}
              </Text>
            </Col>
          </Row>
        )}
      </Modal>

      {/* 体验验收弹窗 */}
      <Modal
        open={Boolean(reviewTarget)}
        title={
          reviewTarget?.decision === 'approved'
            ? `确认${isDouyinDrawer ? '抖音测试版' : '体验服'} v${reviewTarget.release.version} 验收通过？`
            : `打回${isDouyinDrawer ? '抖音测试版' : '体验服'} v${reviewTarget?.release.version}`
        }
        confirmLoading={reviewBusy}
        okText={reviewTarget?.decision === 'approved' ? '确认验收通过' : '确认打回修复'}
        okButtonProps={{ danger: reviewTarget?.decision === 'rejected' }}
        onOk={() => void handleConfirmReview()}
        onCancel={() => setReviewTarget(null)}
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Input
            addonBefore="验收人"
            value={reviewReviewer}
            onChange={(e) => setReviewReviewer(e.target.value)}
          />
          <Input.TextArea
            rows={3}
            placeholder={
              reviewTarget?.decision === 'approved'
                ? '验收说明（如：登录、广告、存档、主循环实机验证无异常）'
                : '请填写打回原因与待修问题'
            }
            value={reviewNotes}
            onChange={(e) => setReviewNotes(e.target.value)}
          />
        </Space>
      </Modal>

      {/* 发外网 / 分阶段灰度确认窗 */}
      <Modal
        open={Boolean(publishTarget)}
        title={
          publishTarget
            ? `自主发外网控制（${isDouyinPublish ? '抖音' : '微信'}）· v${publishTarget.version}`
            : '发外网'
        }
        confirmLoading={publishBusy}
        okText={publishMode === 'gray' ? `开启 ${publishGrayPct}% 灰度发外网` : '确认全量发外网'}
        onOk={() => void handleConfirmPublish()}
        onCancel={() => setPublishTarget(null)}
        width={560}
      >
        {publishTarget && (
          <Space direction="vertical" size={14} style={{ width: '100%' }}>
            <Radio.Group
              value={publishMode}
              onChange={(e) => setPublishMode(e.target.value)}
              optionType="button"
              buttonStyle="solid"
              options={[
                { label: '全量发外网 (100%)', value: 'full' },
                {
                  label: isDouyinPublish ? '端内分阶段灰度 (1%~99%)' : '分阶段灰度放量 (1%~99%)',
                  value: 'gray',
                },
              ]}
            />

            {publishMode === 'gray' && (
              <div>
                <Text>灰度放量比例：{publishGrayPct}%</Text>
                <Slider
                  min={1}
                  max={99}
                  marks={{ 5: '5%', 10: '10%', 25: '25%', 50: '50%', 80: '80%' }}
                  value={publishGrayPct}
                  onChange={setPublishGrayPct}
                />
              </div>
            )}

            <Divider style={{ margin: '4px 0' }} />

            <Checkbox
              checked={publishSyncControl}
              onChange={(e) => setPublishSyncControl(e.target.checked)}
            >
              同时更新小游戏端运行时版本闸门（latest_version = v{publishTarget.version}）
            </Checkbox>

            {publishSyncControl && (
              <Row gutter={8}>
                <Col span={12}>
                  <Input
                    size="small"
                    addonBefore="最低版本"
                    placeholder="可选，如 1.0.5"
                    value={publishMinVer}
                    onChange={(e) => setPublishMinVer(e.target.value)}
                  />
                </Col>
                <Col span={12}>
                  <Checkbox
                    checked={publishForceUpdate}
                    onChange={(e) => setPublishForceUpdate(e.target.checked)}
                    style={{ marginTop: 4 }}
                  >
                    低于最低版强制更新
                  </Checkbox>
                </Col>
                <Col span={24} style={{ marginTop: 8 }}>
                  <Input
                    size="small"
                    addonBefore="更新公告"
                    placeholder="可选，下发给小游戏端展示"
                    value={publishNotice}
                    onChange={(e) => setPublishNotice(e.target.value)}
                  />
                </Col>
              </Row>
            )}

            {!(isDouyinPublish
              ? detail?.douyin_live.third_party_authorized
              : detail?.wechat_live.third_party_authorized) &&
              publishMode === 'full' && (
                <Alert
                  type={
                    runnerStatus && (isDouyinPublish ? runnerStatus.douyin_online : runnerStatus.wechat_online)
                      ? 'info'
                      : 'warning'
                  }
                  showIcon
                  message={
                    runnerStatus && (isDouyinPublish ? runnerStatus.douyin_online : runnerStatus.wechat_online)
                      ? isDouyinPublish
                        ? '将通过本机抖音发版执行器自动执行全量发外网'
                        : detail?.wx_mp_session?.session_alive
                          ? '将直接复用已保存的微信 MP Cookie 执行全量发外网（免登录扫码）'
                          : '将通过本机微信发版执行器驱动 MP 后台执行全量发外网'
                      : isDouyinPublish
                        ? '本机抖音发版执行器暂未在线'
                        : '本机微信发版执行器暂未在线'
                  }
                  description={
                    <Space direction="vertical" size={6}>
                      <div style={{ fontSize: 12 }}>
                        {runnerStatus && (isDouyinPublish ? runnerStatus.douyin_online : runnerStatus.wechat_online)
                          ? isDouyinPublish
                            ? '点击确认后将自动复用已保存的抖音浏览器会话前往发布页；如平台弹出确认码，将在弹窗内实时显示供扫码。'
                            : detail?.wx_mp_session?.session_alive
                              ? '点击确认后将免登录直达该游戏微信 MP 版本管理点击「提交发布」，仅当微信要求管理员安全扫码确认时才需手机一扫即发。'
                              : '首次操作需在弹窗内扫一次登录码，登录成功后该游戏 Cookie 将独立保存并每 4 分钟自动保活。'
                          : isDouyinPublish
                            ? '请先启动本机 Runner，或前往抖音开放平台手动发布后勾选下方项同步台账。'
                            : '请先启动本机 Runner，或前往微信公众平台手动发布后勾选下方项同步台账。'}
                      </div>
                      <Checkbox
                        checked={publishConfirmWx}
                        onChange={(e) => setPublishConfirmWx(e.target.checked)}
                      >
                        {isDouyinPublish
                          ? '我已在抖音开放平台后台手动点过「发布」，直接标记为「已发外网全量」（不调执行器）'
                          : '我已在微信 MP 后台手动点过「发布」，直接标记为「已发外网全量」（不调执行器）'}
                      </Checkbox>
                    </Space>
                  }
                />
              )}
          </Space>
        )}
      </Modal>

      {/* 操作引导回执弹窗 */}
      <Modal
        open={Boolean(guideResult)}
        title={
          isDouyinGuide
            ? '已同步自主版本控制台账（抖音侧指引）'
            : '已同步自主版本控制台账（微信侧指引）'
        }
        footer={[
          guideResult?.copy_text && (
            <Button
              key="copy"
              icon={<CopyOutlined />}
              onClick={() => copyText(guideResult.copy_text!, '已复制提审更新说明')}
            >
              复制更新说明
            </Button>
          ),
          guideResult?.mp_url && (
            <Button
              key="mp"
              type="primary"
              onClick={() => window.open(guideResult.mp_url, '_blank', 'noopener')}
            >
              {isDouyinGuide ? '打开抖音开放平台' : '打开微信公众平台 MP'}
            </Button>
          ),
          <Button key="close" onClick={() => setGuideResult(null)}>
            知道了
          </Button>,
        ]}
        onCancel={() => setGuideResult(null)}
      >
        {guideResult && (
          <Space direction="vertical" size={10} style={{ width: '100%' }}>
            <Alert type="info" showIcon message={guideResult.message} />
            {guideResult.guide_steps && (
              <ol style={{ paddingLeft: 20, margin: 0, fontSize: 13 }}>
                {guideResult.guide_steps.map((s, idx) => (
                  <li key={idx} style={{ marginBottom: 6 }}>
                    {s}
                  </li>
                ))}
              </ol>
            )}
          </Space>
        )}
      </Modal>

      {/* 抖音开放平台第三方服务商配置与一键授权弹窗 */}
      <Modal
        open={douyinOpenModalOpen}
        title="抖音开放平台 · 第三方服务商一键直发配置"
        footer={null}
        width={680}
        onCancel={() => setDouyinOpenModalOpen(false)}
      >
        <Space direction="vertical" size={14} style={{ width: '100%' }}>
          <Alert
            type={
              douyinOpenPlatform?.configured && douyinOpenPlatform.has_verify_ticket
                ? 'success'
                : 'info'
            }
            showIcon
            message={
              douyinOpenPlatform?.configured
                ? douyinOpenPlatform.has_verify_ticket
                  ? `抖音第三方服务商已就绪（已授权 ${douyinOpenPlatform.authorized_count} / ${douyinOpenPlatform.total_douyin_games} 款抖音小游戏）`
                  : '环境变量已配置，正在等待抖音推送 component_ticket（通常 10 分钟内）'
                : '服务端双引擎已预埋就绪：在抖音开放平台完成「第三方服务商应用」申请并填入 4 个环境变量即可零改码解锁一键提审/发外网/回滚'
            }
            description="抖音官方规定 /openapi/v2/microapp/package/audit、/revoke_audit、/release、/rollback、/versions 必须携带第三方服务商 authorizer_access_token。服务端 SHA1+AES-256-CBC 加解密、Ticket 托管、审核回调与授权链接均已在经分后端内置就绪。"
          />

          <Descriptions size="small" bordered column={1}>
            <Descriptions.Item label="授权事件接收 URL">
              <Space>
                <Text code>{douyinOpenPlatform?.callback_url}</Text>
                <Button
                  type="text"
                  size="small"
                  icon={<CopyOutlined />}
                  onClick={() =>
                    copyText(douyinOpenPlatform?.callback_url || '', '已复制抖音回调 URL')
                  }
                />
              </Space>
            </Descriptions.Item>
            <Descriptions.Item label="消息与事件接收 URL">
              <Space>
                <Text code>{douyinOpenPlatform?.event_url_template}</Text>
                <Button
                  type="text"
                  size="small"
                  icon={<CopyOutlined />}
                  onClick={() =>
                    copyText(douyinOpenPlatform?.event_url_template || '', '已复制抖音事件 URL')
                  }
                />
              </Space>
            </Descriptions.Item>
            <Descriptions.Item label="授权回调跳转 URL">
              <Space>
                <Text code>{douyinOpenPlatform?.auth_redirect_url}</Text>
                <Button
                  type="text"
                  size="small"
                  icon={<CopyOutlined />}
                  onClick={() =>
                    copyText(
                      douyinOpenPlatform?.auth_redirect_url || '',
                      '已复制抖音授权回调 URL',
                    )
                  }
                />
              </Space>
            </Descriptions.Item>
            <Descriptions.Item label="需注入的 4 个云托管环境变量">
              <Paragraph code style={{ margin: 0, fontSize: 12 }}>
                DOUYIN_OPEN_COMPONENT_APPID{'\n'}
                DOUYIN_OPEN_COMPONENT_SECRET{'\n'}
                DOUYIN_OPEN_TOKEN{'\n'}
                DOUYIN_OPEN_AES_KEY
              </Paragraph>
            </Descriptions.Item>
            <Descriptions.Item label={`当前已绑定抖音小游戏 AppID（共 ${douyinConfiguredCount} 款）`}>
              <Space direction="vertical" size={4} style={{ width: '100%' }}>
                <Text code style={{ fontSize: 11, wordBreak: 'break-all' }}>
                  {allDouyinAppIdsText || '暂无'}
                </Text>
                {allDouyinAppIdsText && (
                  <Button
                    size="small"
                    icon={<CopyOutlined />}
                    onClick={() => copyText(allDouyinAppIdsText, '已复制全部抖音小游戏 AppID')}
                  >
                    一键复制抖音 AppID
                  </Button>
                )}
              </Space>
            </Descriptions.Item>
          </Descriptions>

          {douyinOpenPlatform?.configured && douyinOpenPlatform.has_verify_ticket && (
            <Space direction="vertical" size={8} style={{ width: '100%' }}>
              <Button
                type="primary"
                loading={douyinAuthUrlLoading}
                onClick={() => void handleGenerateDouyinAuthUrl()}
              >
                生成抖音小游戏一键扫码授权链接
              </Button>
              {douyinAuthUrl && (
                <Alert
                  type="success"
                  message="抖音授权链接已生成，使用对应抖音小游戏管理员账号登录确认授权"
                  description={
                    <Space wrap>
                      <Button
                        type="primary"
                        size="small"
                        onClick={() => window.open(douyinAuthUrl, '_blank', 'noopener')}
                      >
                        打开抖音授权页
                      </Button>
                      <Button
                        size="small"
                        icon={<CopyOutlined />}
                        onClick={() => copyText(douyinAuthUrl, '已复制抖音授权链接')}
                      >
                        复制授权链接
                      </Button>
                    </Space>
                  }
                />
              )}
            </Space>
          )}
        </Space>
      </Modal>

      {/* 微信开放平台第三方平台配置与一键授权弹窗 */}
      <Modal
        open={openModalOpen}
        title="微信开放平台 · 第三方平台一键直发配置"
        footer={null}
        width={720}
        onCancel={() => setOpenModalOpen(false)}
      >
        <Space direction="vertical" size={14} style={{ width: '100%' }}>
          <Alert
            type="warning"
            showIcon
            message="微信平台政策提示：微信官方目前不支持将「小游戏」类目授权给常规第三方平台"
            description="本平台配置可用于普通小程序，但微信小游戏扫码授权会被官方拦截。因此工作室全部微信小游戏已升级采用「1 次全局登录（minigame-helper 覆盖全 16 款查开发版与零扫码提审）+ 按需后台纯 HTTP 轻量 MP 盯审」双通道，无需再反复折腾第三方平台授权。"
          />
          <Alert
            type={openPlatform?.configured && openPlatform.has_verify_ticket ? 'success' : 'info'}
            showIcon
            message={
              openPlatform?.configured
                ? openPlatform.has_verify_ticket
                  ? `第三方平台已就绪（${openPlatform.component_app_id} · 已授权 ${openPlatform.authorized_count} / ${openPlatform.total_wechat_games} 款小游戏）`
                  : `凭证已接入（${openPlatform.component_app_id}），等待微信推送 component_verify_ticket`
                : `配置公司自用「第三方平台」后，即可在经分 Web & 经分小程序一键提审、撤审、灰度与发外网（覆盖全部 ${openPlatform?.total_wechat_games ?? 15} 款游戏）`
            }
            description={
              <div style={{ fontSize: 12 }}>
                <div>
                  微信官方规定 <code>/wxa/submit_audit</code>、<code>/wxa/release</code>、<code>/wxa/grayrelease</code>、<code>/wxa/revertcoderelease</code> 必须携带第三方平台 <code>authorizer_access_token</code>。
                </div>
                {openPlatform?.ticket_updated_at && (
                  <div style={{ marginTop: 4 }}>
                    最近收到 Ticket：{formatTs(openPlatform.ticket_updated_at)}
                  </div>
                )}
                {openPlatform?.last_callback_at && (
                  <div style={{ marginTop: 4 }}>
                    最近回调：{formatTs(openPlatform.last_callback_at)} · 类型{' '}
                    <code>{openPlatform.last_callback_info_type || '-'}</code>
                    {openPlatform.last_callback_error && (
                      <Text type="danger" style={{ marginLeft: 8 }}>
                        报错：{openPlatform.last_callback_error}
                      </Text>
                    )}
                  </div>
                )}
              </div>
            }
          />

          <Space wrap>
            <Button
              type="primary"
              loading={ticketTriggering}
              onClick={() => void handleTriggerPushTicket()}
            >
              立即触发微信推 Ticket / 测 IP 白名单
            </Button>
            <Button
              icon={<ReloadOutlined />}
              onClick={() => void loadOverview(false)}
            >
              刷新状态
            </Button>
            <Button
              icon={<SettingOutlined />}
              onClick={() => setOpenCfgEditing((v) => !v)}
            >
              {openCfgEditing ? '收起参数编辑' : '在线修改 Token / 加解密 Key'}
            </Button>
          </Space>

          {ticketResult && (
            <Alert
              type={ticketResult.ok ? 'success' : 'warning'}
              showIcon
              message={ticketResult.message}
              action={
                ticketResult.request_ip ? (
                  <Button
                    size="small"
                    type="primary"
                    icon={<CopyOutlined />}
                    onClick={() =>
                      copyText(ticketResult.request_ip!, `已复制出口 IP ${ticketResult.request_ip}`)
                    }
                  >
                    复制 IP
                  </Button>
                ) : undefined
              }
            />
          )}

          {openCfgEditing && (
            <Card size="small" title="在线更新微信第三方平台参数（保存即实时生效，免重启）">
              <Space direction="vertical" size={8} style={{ width: '100%' }}>
                <Input
                  size="small"
                  addonBefore="Component AppID"
                  value={openCfgAppId}
                  onChange={(e) => setOpenCfgAppId(e.target.value)}
                  placeholder="wxd7c703d3484f4004"
                />
                <Input.Password
                  size="small"
                  addonBefore="Component Secret"
                  value={openCfgSecret}
                  onChange={(e) => setOpenCfgSecret(e.target.value)}
                  placeholder="留空则保持当前已配置 Secret 不变"
                />
                <Input
                  size="small"
                  addonBefore="消息校验 Token"
                  value={openCfgToken}
                  onChange={(e) => setOpenCfgToken(e.target.value)}
                  placeholder="须与 open.weixin.qq.com 开发资料中的消息校验 Token 完全一致"
                />
                <Input
                  size="small"
                  addonBefore="43位加解密 Key"
                  value={openCfgAesKey}
                  onChange={(e) => setOpenCfgAesKey(e.target.value)}
                  placeholder="须与 open.weixin.qq.com 的 43 位 EncodingAESKey 完全一致"
                />
                <Button
                  type="primary"
                  size="small"
                  loading={openCfgSaving}
                  onClick={() => void handleSaveOpenConfig()}
                >
                  保存并立即生效
                </Button>
              </Space>
            </Card>
          )}

          <Descriptions size="small" bordered column={1}>
            <Descriptions.Item label="第三方平台 AppID">
              <Space>
                <Text code>{openPlatform?.component_app_id || '未配置'}</Text>
                {openPlatform?.has_secret && <Tag color="green">AppSecret 已配置</Tag>}
              </Space>
            </Descriptions.Item>
            <Descriptions.Item label="授权事件接收 URL">
              <Space>
                <Text code>{openPlatform?.callback_url}</Text>
                <Button
                  type="text"
                  size="small"
                  icon={<CopyOutlined />}
                  onClick={() => copyText(openPlatform?.callback_url || '', '已复制回调 URL')}
                />
              </Space>
            </Descriptions.Item>
            <Descriptions.Item label="消息与事件接收 URL">
              <Space>
                <Text code>{openPlatform?.event_url_template}</Text>
                <Button
                  type="text"
                  size="small"
                  icon={<CopyOutlined />}
                  onClick={() => copyText(openPlatform?.event_url_template || '', '已复制事件 URL')}
                />
              </Space>
            </Descriptions.Item>
            <Descriptions.Item label="当前生效 Token（填入开放平台）">
              <Space>
                <Text code>{openPlatform?.token || '未配置'}</Text>
                {openPlatform?.token && (
                  <Button
                    type="text"
                    size="small"
                    icon={<CopyOutlined />}
                    onClick={() => copyText(openPlatform.token || '', '已复制消息校验 Token')}
                  />
                )}
              </Space>
            </Descriptions.Item>
            <Descriptions.Item label="当前生效 43 位加解密 Key">
              <Space>
                <Text code style={{ fontSize: 11 }}>{openPlatform?.encoding_aes_key || '未配置'}</Text>
                {openPlatform?.encoding_aes_key && (
                  <Button
                    type="text"
                    size="small"
                    icon={<CopyOutlined />}
                    onClick={() => copyText(openPlatform.encoding_aes_key || '', '已复制 43 位加解密 Key')}
                  />
                )}
              </Space>
            </Descriptions.Item>
            <Descriptions.Item
              label={`免全网发布 · ${openPlatform?.total_wechat_games ?? 15} 款小游戏测试授权 AppID（上限 20 个，直接复制粘贴）`}
            >
              <Space direction="vertical" size={4} style={{ width: '100%' }}>
                <Text code style={{ fontSize: 11, wordBreak: 'break-all' }}>
                  {allWechatAppIdsText}
                </Text>
                <Button
                  size="small"
                  icon={<CopyOutlined />}
                  onClick={() =>
                    copyText(
                      allWechatAppIdsText,
                      `已复制全部 ${openPlatform?.total_wechat_games ?? 15} 款小游戏 AppID`,
                    )
                  }
                >
                  一键复制 {openPlatform?.total_wechat_games ?? 15} 款小游戏 AppID
                </Button>
              </Space>
            </Descriptions.Item>
          </Descriptions>

          {openPlatform?.authorized_games && openPlatform.authorized_games.length > 0 && (
            <Card size="small" title={`已授权小游戏（${openPlatform.authorized_games.length} 款）`}>
              <Space wrap size={6}>
                {openPlatform.authorized_games.map((g) => (
                  <Tag key={g.authorizer_appid} color="green">
                    ✓ {g.display_name} ({g.authorizer_appid})
                  </Tag>
                ))}
              </Space>
            </Card>
          )}

          {openPlatform?.configured && openPlatform.has_verify_ticket && (
            <Space direction="vertical" size={8} style={{ width: '100%' }}>
              <Button
                type="primary"
                loading={authUrlLoading}
                onClick={() => void handleGenerateAuthUrl()}
              >
                生成小游戏一键扫码 / 微信内授权链接
              </Button>
              {authUrls && (
                <Alert
                  type="success"
                  message="授权链接已生成（有效期 10 分钟），用小游戏管理员微信扫码或手机直接点开即可授权"
                  description={
                    <Space wrap>
                      <Button
                        type="primary"
                        size="small"
                        onClick={() => window.open(authUrls.pc_auth_url, '_blank', 'noopener')}
                      >
                        打开 PC 扫码授权页
                      </Button>
                      <Button
                        size="small"
                        icon={<CopyOutlined />}
                        onClick={() => copyText(authUrls.mobile_auth_url, '已复制手机微信授权链接')}
                      >
                        复制微信内授权链接
                      </Button>
                    </Space>
                  }
                />
              )}
            </Space>
          )}
        </Space>
      </Modal>
      <Modal
        open={Boolean(activeRunnerJob)}
        title={`双端发版执行器 · ${activeRunnerJob?.display_name || ''} (${activeRunnerJob?.platform === 'douyin' ? '抖音' : '微信'})`}
        onCancel={() => setActiveRunnerJob(null)}
        footer={
          activeRunnerJob && ['pending', 'running', 'awaiting_scan'].includes(activeRunnerJob.status) ? (
            <Space>
              <Button
                danger
                onClick={async () => {
                  await fetchJson(`/api/manage/releases/jobs/${activeRunnerJob.id}/cancel`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ actor: '胡毅' }),
                  });
                  setActiveRunnerJob(null);
                  message.info('已取消任务');
                }}
              >
                取消任务
              </Button>
              <Button onClick={() => setActiveRunnerJob(null)}>后台运行</Button>
            </Space>
          ) : (
            <Button type="primary" onClick={() => setActiveRunnerJob(null)}>
              完成关闭
            </Button>
          )
        }
      >
        {activeRunnerJob && (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Alert
              type={
                activeRunnerJob.status === 'succeeded'
                  ? 'success'
                  : activeRunnerJob.status === 'failed' || activeRunnerJob.status === 'cancelled'
                    ? 'error'
                    : activeRunnerJob.status === 'awaiting_scan'
                      ? 'warning'
                      : 'info'
              }
              showIcon
              message={activeRunnerJob.step_text || activeRunnerJob.status}
              description={activeRunnerJob.error_message || activeRunnerJob.scan_hint || undefined}
            />
            {activeRunnerJob.status === 'awaiting_scan' && activeRunnerJob.qr_image_data_url && (
              <div style={{ textAlign: 'center', padding: 12, background: '#fafafa', borderRadius: 8 }}>
                <img
                  src={activeRunnerJob.qr_image_data_url}
                  alt="官方扫码确认"
                  style={{ maxWidth: 260, borderRadius: 8, border: '1px solid #e5e7eb' }}
                />
                <div style={{ marginTop: 8, fontSize: 12, color: '#64748b' }}>
                  {activeRunnerJob.scan_hint || '请用管理员微信/抖音扫码确认，扫码后自动继续完成'}
                </div>
              </div>
            )}
            {activeRunnerJob.result_screenshot_data_url && (
              <div style={{ textAlign: 'center' }}>
                <img
                  src={activeRunnerJob.result_screenshot_data_url}
                  alt="控制台回执截图"
                  style={{ maxWidth: '100%', maxHeight: 360, borderRadius: 8, border: '1px solid #e5e7eb' }}
                />
              </div>
            )}
          </Space>
        )}
      </Modal>
    </Space>
  );
}
