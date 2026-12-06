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
  type GameReleaseDetailPayload,
  type GameReleaseOverviewRow,
  type GameReleaseRecord,
  type OpenPlatformStatusSummary,
  type ReleaseActionResult,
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
  synced_at?: number;
  error?: string;
}

interface QrResponse {
  ok: boolean;
  data_url?: string;
  error?: string;
}

interface ReleaseManagePanelProps {
  gameFilter: string;
}

function formatTs(ts: number | null | undefined): string {
  if (!ts) return '—';
  return dayjs(ts).format('YYYY-MM-DD HH:mm');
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
  const [rows, setRows] = useState<GameReleaseOverviewRow[]>([]);
  const [openPlatform, setOpenPlatform] = useState<OpenPlatformStatusSummary | null>(null);
  const [syncedAt, setSyncedAt] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string>('');

  // 单游戏版本工作台抽屉
  const [drawerGameKey, setDrawerGameKey] = useState<string>('');
  const [detail, setDetail] = useState<GameReleaseDetailPayload | null>(null);
  const [detailLoading, setDetailLoading] = useState<boolean>(false);
  const [trialQrUrl, setTrialQrUrl] = useState<string>('');
  const [releaseQrUrl, setReleaseQrUrl] = useState<string>('');
  const [qrLoading, setQrLoading] = useState<boolean>(false);

  // 快捷二维码弹窗
  const [quickQrGame, setQuickQrGame] = useState<GameReleaseOverviewRow | null>(null);
  const [quickTrialQr, setQuickTrialQr] = useState<string>('');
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

  // 引导回执弹窗（非第三方授权模式操作时展示透明说明与复制文案）
  const [guideResult, setGuideResult] = useState<ReleaseActionResult | null>(null);

  const loadOverview = useCallback(async (refreshWechat = false) => {
    setLoading(true);
    setLoadError('');
    try {
      const url = refreshWechat
        ? '/api/manage/releases/overview?refresh=1'
        : '/api/manage/releases/overview';
      const data = await fetchJson<OverviewResponse>(url);
      if (!data.ok) throw new Error(data.error || '加载版本总览失败');
      setRows(data.games || []);
      setOpenPlatform(data.open_platform || null);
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
    async (gameKey: string, refreshWechat = false) => {
      if (!gameKey) return;
      setDetailLoading(true);
      try {
        const url = refreshWechat
          ? `/api/manage/releases/${encodeURIComponent(gameKey)}?refresh=1`
          : `/api/manage/releases/${encodeURIComponent(gameKey)}`;
        const data = await fetchJson<GameReleaseDetailPayload>(url);
        setDetail(data);
        controlForm.setFieldsValue({
          min_version: data.control.min_version,
          latest_version: data.control.latest_version || data.wechat_live.online_version || '',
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

  const loadQrCodesForDrawer = useCallback(async (gameKey: string) => {
    setQrLoading(true);
    setTrialQrUrl('');
    setReleaseQrUrl('');
    try {
      const [trial, rel] = await Promise.all([
        fetchJson<QrResponse>(
          `/api/manage/releases/${encodeURIComponent(gameKey)}/qrcode?env=trial&format=base64`,
        ).catch(() => ({ ok: false } as QrResponse)),
        fetchJson<QrResponse>(
          `/api/manage/releases/${encodeURIComponent(gameKey)}/qrcode?env=release&format=base64`,
        ).catch(() => ({ ok: false } as QrResponse)),
      ]);
      if (trial.ok && trial.data_url) setTrialQrUrl(trial.data_url);
      if (rel.ok && rel.data_url) setReleaseQrUrl(rel.data_url);
    } finally {
      setQrLoading(false);
    }
  }, []);

  const openWorkbench = useCallback(
    (gameKey: string) => {
      setDrawerGameKey(gameKey);
      void loadDetail(gameKey, false);
      void loadQrCodesForDrawer(gameKey);
    },
    [loadDetail, loadQrCodesForDrawer],
  );

  const openQuickQr = useCallback(async (row: GameReleaseOverviewRow) => {
    setQuickQrGame(row);
    setQuickTrialQr('');
    setQuickReleaseQr('');
    setQuickQrLoading(true);
    try {
      const [trial, rel] = await Promise.all([
        fetchJson<QrResponse>(
          `/api/manage/releases/${encodeURIComponent(row.game_key)}/qrcode?env=trial&format=base64`,
        ).catch(() => ({ ok: false } as QrResponse)),
        fetchJson<QrResponse>(
          `/api/manage/releases/${encodeURIComponent(row.game_key)}/qrcode?env=release&format=base64`,
        ).catch(() => ({ ok: false } as QrResponse)),
      ]);
      if (trial.ok && trial.data_url) setQuickTrialQr(trial.data_url);
      if (rel.ok && rel.data_url) setQuickReleaseQr(rel.data_url);
    } finally {
      setQuickQrLoading(false);
    }
  }, []);

  const filteredRows = useMemo(() => {
    if (!gameFilter || gameFilter === 'all' || gameFilter === '*') return rows;
    return rows.filter((r) => r.game_key === gameFilter);
  }, [rows, gameFilter]);

  const kpis = useMemo(() => {
    const total = rows.length;
    const onlineCount = rows.filter(
      (r) => Boolean(r.wechat_live.online_version || r.wechat_live.last_rollback_version),
    ).length;
    const pendingQa = rows.reduce((s, r) => s + r.pending_qa_count, 0);
    const readyExternal = rows.reduce((s, r) => s + r.ready_to_release_count, 0);
    const maintCount = rows.filter((r) => r.control.maintenance_mode).length;
    return { total, onlineCount, pendingQa, readyExternal, maintCount };
  }, [rows]);

  const allWechatAppIdsText = useMemo(
    () => ALL_GAMES.map((g) => g.wechatAppId).filter(Boolean).join(';'),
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
      if (drawerGameKey) void loadDetail(drawerGameKey, false);
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setReviewBusy(false);
    }
  };

  const handleSubmitAudit = async (rel: GameReleaseRecord) => {
    try {
      const res = await fetchJson<ReleaseActionResult>(
        `/api/manage/releases/${rel.id}/submit-audit`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ actor: '胡毅', version_desc: rel.description, source: 'web' }),
        },
      );
      if (res.executed_via === 'guided_only') {
        setGuideResult(res);
      } else if (res.ok) {
        message.success(res.message);
      } else {
        message.error(res.message);
      }
      void loadOverview(false);
      if (drawerGameKey) void loadDetail(drawerGameKey, false);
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
      if (res.ok) message.success(res.message);
      else message.error(res.message);
      void loadOverview(false);
      if (drawerGameKey) void loadDetail(drawerGameKey, false);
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
      if (res.executed_via === 'guided_only') {
        setGuideResult(res);
      } else if (res.ok) {
        message.success(res.message);
      } else {
        message.error(res.message);
      }
      void loadOverview(false);
      if (drawerGameKey) void loadDetail(drawerGameKey, false);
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
            target_version: item.user_version,
            target_app_version: item.app_version,
            reason: `人工触发回滚至历史版本 v${item.user_version}`,
            actor: '胡毅',
            source: 'web',
          }),
        },
      );
      if (res.executed_via === 'guided_only') {
        setGuideResult(res);
      } else if (res.ok) {
        message.success(res.message);
      } else {
        message.error(res.message);
      }
      void loadOverview(false);
      void loadDetail(drawerGameKey, true);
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
      void loadDetail(drawerGameKey, false);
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
                <Tooltip title="微信 /wxa/getversioninfo（当前线上版）仅第三方平台授权后可拉取；get_history_version 仅返回可回滚的历史上一版（不含当前最新版），故不冒充为当前线上版。">
                  <Tag color="blue" style={{ marginInlineEnd: 0 }}>
                    已上线 · 待授权拉取最新版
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
        const rel = row.latest_release;
        const expVer = wl.exp_version || rel?.version || '';
        const expDesc = wl.exp_desc || rel?.description || '';
        const expTime = wl.exp_commit_time || rel?.updated_at || null;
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
                  体验 v{expVer}
                </Text>
              )}
              {wl.audit_status ? (
                <Tag
                  color={
                    wl.audit_status.status === 0
                      ? 'blue'
                      : wl.audit_status.status === 1
                        ? 'red'
                        : 'processing'
                  }
                  style={{ marginInlineEnd: 0 }}
                >
                  {wl.audit_status.status_label}
                </Tag>
              ) : rel ? (
                <Tag color={meta.color} style={{ marginInlineEnd: 0 }}>
                  {meta.label}
                </Tag>
              ) : null}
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
      width: 170,
      render: (_, row) => (
        <Space direction="vertical" size={2}>
          {row.wechat_live.third_party_authorized ? (
            <Tag color="green">第三方直发已授权</Tag>
          ) : (
            <Tooltip title="已直连读取微信线上历史版本/灰度/太阳码；配置开放平台第三方授权后可一键零跳转直调提审与发外网">
              <Tag color="cyan">直连 + 自主闸门</Tag>
            </Tooltip>
          )}
          <Text type="secondary" style={{ fontSize: 11 }}>
            体验成员：
            {row.wechat_live.experiencer_count != null
              ? `${row.wechat_live.experiencer_count} 人`
              : '—'}
          </Text>
        </Space>
      ),
    },
    {
      title: '操作',
      key: 'action',
      width: 210,
      fixed: 'right',
      render: (_, row) => (
        <Space size={6}>
          <Button size="small" icon={<QrcodeOutlined />} onClick={() => void openQuickQr(row)}>
            体验码
          </Button>
          <Button
            type="primary"
            size="small"
            icon={<RocketOutlined />}
            onClick={() => openWorkbench(row.game_key)}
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
      width: 200,
      render: (_, rec) => {
        const meta = RELEASE_STAGE_META[rec.stage] || RELEASE_STAGE_META.trial_uploaded;
        return (
          <Space direction="vertical" size={2}>
            <Space size={6}>
              <Text strong style={{ fontSize: 14 }}>
                v{rec.version}
              </Text>
              <Tag color={meta.color}>{meta.label}</Tag>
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
              微信审核意见：{rec.wx_audit_reason}
            </Text>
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
              <Button
                type="primary"
                size="small"
                icon={<RocketOutlined />}
                onClick={() => openPublishModal(rec, 'full')}
              >
                发外网
              </Button>
              <Button size="small" onClick={() => openPublishModal(rec, 'gray')}>
                灰度
              </Button>
              <Popconfirm
                title="确认撤回审核？"
                onConfirm={() => void handleUndoAudit(rec)}
              >
                <Button size="small">撤回审核</Button>
              </Popconfirm>
            </>
          )}
          {(rec.stage === 'audit_approved' || rec.stage === 'gray_releasing') && (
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
                调整灰度
              </Button>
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

  return (
    <Space direction="vertical" size={14} style={{ width: '100%' }}>
      <Row gutter={[12, 12]}>
        <Col xs={12} md={6}>
          <Card size="small">
            <Statistic
              title="已接入小游戏 / 已发外网"
              value={kpis.onlineCount}
              suffix={`/ ${kpis.total}`}
              valueStyle={{ color: '#0f766e' }}
            />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small">
            <Statistic
              title="待体验服验收版本"
              value={kpis.pendingQa}
              suffix="个"
              valueStyle={{ color: kpis.pendingQa > 0 ? '#d97706' : undefined }}
            />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small">
            <Statistic
              title="已验收待发外网 / 灰度中"
              value={kpis.readyExternal}
              suffix="个"
              valueStyle={{ color: kpis.readyExternal > 0 ? '#2563eb' : undefined }}
            />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small" hoverable onClick={() => setOpenModalOpen(true)}>
            <Statistic
              title="微信第三方直发授权"
              value={openPlatform?.authorized_count ?? 0}
              suffix={`/ ${openPlatform?.total_wechat_games ?? 14}`}
              valueStyle={{
                color:
                  (openPlatform?.authorized_count ?? 0) > 0 ? '#16a34a' : '#722ed1',
              }}
            />
          </Card>
        </Col>
      </Row>

      <Alert
        type={openPlatform && openPlatform.authorized_count > 0 ? 'info' : 'warning'}
        showIcon
        message={
          openPlatform && openPlatform.authorized_count > 0
            ? `已接入微信第三方平台直发（${openPlatform.authorized_count}/${openPlatform.total_wechat_games} 款已授权）`
            : '重要：需完成 1 次公司自用「第三方平台」授权（免全网发布），才能实时拉取微信「当前线上版 / 审核中版本 / 体验版」并一键发外网'
        }
        description={
          <div style={{ fontSize: 12 }}>
            微信官方限制：普通 AppSecret 只能拉取<b>可回滚的历史上一版（N-1，不含当前线上最新版）</b>与太阳码，无法拉取当前线上最新版（如 1.0.6）、审核中版本（如 1.0.4）与体验版，也无法直接调提审/发外网。
            只需在 <code>open.weixin.qq.com</code> 用本公司主体创建 1 个自用「第三方平台」（<b>无需全网发布</b>，直接把 14 款游戏填进 20 个测试授权名额）并扫码授权一次即可永久全量拉齐；同时 AI 每次通过 <code>upload_wx.mjs</code> 上传的体验版会自动同步进来，<b>无需任何手动登记</b>。
          </div>
        }
        action={
          <Space wrap>
            <Button size="small" type="primary" icon={<SettingOutlined />} onClick={() => setOpenModalOpen(true)}>
              第三方平台一键配置
            </Button>
            <Button
              size="small"
              icon={<ReloadOutlined />}
              loading={loading}
              onClick={() => void loadOverview(true)}
            >
              全量同步微信
            </Button>
          </Space>
        }
      />

      {loadError && <Alert type="error" showIcon message={loadError} />}

      <Card
        size="small"
        title={
          <Space>
            <RocketOutlined style={{ color: '#0f766e' }} />
            <span>全游戏版本总览矩阵</span>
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
          columns={overviewColumns}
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
            <Space size={10}>
              <GameIcon
                gameKey={detail.game.game_key}
                name={detail.game.display_name}
                className="manage-game-icon"
              />
              <span>{detail.game.display_name} · 版本管理工作台</span>
              <Tag color="blue">{detail.game.wechat_app_id}</Tag>
              {detail.wechat_live.online_version && (
                <Tag color="green">外网 v{detail.wechat_live.online_version}</Tag>
              )}
            </Space>
          ) : (
            '版本管理工作台'
          )
        }
        extra={
          drawerGameKey && (
            <Button
              size="small"
              icon={<ReloadOutlined />}
              loading={detailLoading}
              onClick={() => void loadDetail(drawerGameKey, true)}
            >
              同步微信
            </Button>
          )
        }
      >
        {detailLoading && !detail ? (
          <div style={{ padding: 60, textAlign: 'center' }}>
            <Spin size="large" />
          </div>
        ) : detail ? (
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            {/* 微信官方三栏版本视图：线上版本 / 审核版本 / 体验版本 */}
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
                      <Tag color="blue">已上线 · 待第三方授权拉取最新版</Tag>
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        微信可回滚上一历史版：v{detail.wechat_live.last_rollback_version}（非当前线上版）
                      </Text>
                      <Button type="link" size="small" style={{ padding: 0 }} onClick={() => setOpenModalOpen(true)}>
                        配置第三方授权拉齐当前线上版 ›
                      </Button>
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
                      </Tag>
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        审核单号：{detail.wechat_live.audit_status.audit_id}
                      </Text>
                      {detail.wechat_live.audit_status.reason && (
                        <Text type="danger" style={{ fontSize: 12 }}>
                          {detail.wechat_live.audit_status.reason}
                        </Text>
                      )}
                    </Space>
                  ) : (
                    <Space direction="vertical" size={4}>
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        {detail.wechat_live.third_party_authorized
                          ? '当前无审核中版本'
                          : '需第三方授权才能拉取微信审核中状态'}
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

            {/* 顶部实时概览 + 双太阳码 */}
            <Row gutter={12}>
              <Col xs={24} md={14}>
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
                    <Descriptions.Item label="微信直发通道" span={2}>
                      {detail.wechat_live.third_party_authorized ? (
                        <Tag color="green">第三方平台已授权（支持实时拉全三栏 + 一键提审/发外网/回滚）</Tag>
                      ) : (
                        <Space size={6}>
                          <Tag color="cyan">AppSecret 直连（仅历史/灰度/太阳码）</Tag>
                          <Button type="link" size="small" onClick={() => setOpenModalOpen(true)}>
                            配置第三方平台拉全线上/审核/体验版
                          </Button>
                        </Space>
                      )}
                    </Descriptions.Item>
                  </Descriptions>
                </Card>
              </Col>
              <Col xs={24} md={10}>
                <Card size="small" title="扫码直达（微信实时生成）">
                  {qrLoading ? (
                    <div style={{ textAlign: 'center', padding: 32 }}>
                      <Spin />
                    </div>
                  ) : (
                    <Row gutter={8} justify="space-around" style={{ textAlign: 'center' }}>
                      <Col span={12}>
                        {trialQrUrl ? (
                          <img
                            src={trialQrUrl}
                            alt="体验版太阳码"
                            style={{ width: 120, height: 120, borderRadius: 8, border: '1px solid #eee' }}
                          />
                        ) : (
                          <div style={{ height: 120, lineHeight: '120px', color: '#999', fontSize: 12 }}>
                            暂无体验版码
                          </div>
                        )}
                        <div style={{ marginTop: 4, fontSize: 12, fontWeight: 600 }}>体验服码</div>
                      </Col>
                      <Col span={12}>
                        {releaseQrUrl ? (
                          <img
                            src={releaseQrUrl}
                            alt="正式版太阳码"
                            style={{ width: 120, height: 120, borderRadius: 8, border: '1px solid #eee' }}
                          />
                        ) : (
                          <div style={{ height: 120, lineHeight: '120px', color: '#999', fontSize: 12 }}>
                            尚未发外网
                          </div>
                        )}
                        <div style={{ marginTop: 4, fontSize: 12, fontWeight: 600 }}>外网正式码</div>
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
                  <span>体验服版本验收 → 提审 → 发外网流水线</span>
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
                  emptyText:
                    'AI 每次通过 upload_wx.mjs / release_wx.mjs 上传体验版，或授权第三方平台后，微信体验版将自动出现在此列表（无需手动登记）。',
                }}
              />
            </Card>

            {/* 小游戏端自主可控运行时闸门 */}
            <Card
              size="small"
              title={
                <Space>
                  <ThunderboltOutlined style={{ color: '#722ed1' }} />
                  <span>小游戏端自主外网版本闸门（publish_sdk 实时生效，不依赖微信审核）</span>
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
                      <Input placeholder="如：新版本已发布，请重启微信小游戏体验全新关卡" />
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

            {/* 微信可回滚历史版本（注意：get_history_version 仅包含上一版及更早的可回滚版本，不含当前线上最新版） */}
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

      {/* 快捷体验码弹窗 */}
      <Modal
        open={Boolean(quickQrGame)}
        title={quickQrGame ? `${quickQrGame.display_name} · 微信实时太阳码` : '体验码'}
        footer={null}
        onCancel={() => setQuickQrGame(null)}
        width={480}
      >
        {quickQrLoading ? (
          <div style={{ textAlign: 'center', padding: 48 }}>
            <Spin />
          </div>
        ) : (
          <Row gutter={16} justify="space-around" style={{ textAlign: 'center', padding: '12px 0' }}>
            <Col span={12}>
              {quickTrialQr ? (
                <img
                  src={quickTrialQr}
                  alt="体验版太阳码"
                  style={{ width: 180, height: 180, borderRadius: 10, border: '1px solid #eee' }}
                />
              ) : (
                <Empty description="暂无体验版码" />
              )}
              <div style={{ marginTop: 8, fontWeight: 600 }}>体验服太阳码 (trial)</div>
              <Text type="secondary" style={{ fontSize: 12 }}>
                体验成员微信扫码直达体验服
              </Text>
            </Col>
            <Col span={12}>
              {quickReleaseQr ? (
                <img
                  src={quickReleaseQr}
                  alt="正式版太阳码"
                  style={{ width: 180, height: 180, borderRadius: 10, border: '1px solid #eee' }}
                />
              ) : (
                <Empty description="尚未发外网" />
              )}
              <div style={{ marginTop: 8, fontWeight: 600 }}>外网正式码 (release)</div>
              <Text type="secondary" style={{ fontSize: 12 }}>
                当前外网 v{quickQrGame?.wechat_live.online_version || '—'}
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
            ? `确认体验服 v${reviewTarget.release.version} 验收通过？`
            : `打回体验服 v${reviewTarget?.release.version}`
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
        title={publishTarget ? `自主发外网控制 · v${publishTarget.version}` : '发外网'}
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
                { label: '分阶段灰度放量 (1%~99%)', value: 'gray' },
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

            {!detail?.wechat_live.third_party_authorized && publishMode === 'full' && (
              <Alert
                type="warning"
                showIcon
                message="当前处于 AppSecret 直连模式"
                description={
                  <Space direction="vertical" size={6}>
                    <div style={{ fontSize: 12 }}>
                      小游戏端版本闸门会立刻生效；微信侧代码包发布需完成「第三方平台授权」或前往 MP 后台点击「发布」。
                    </div>
                    <Checkbox
                      checked={publishConfirmWx}
                      onChange={(e) => setPublishConfirmWx(e.target.checked)}
                    >
                      我已在微信 MP 后台点过「发布」，直接将该版标记为「已发外网全量」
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
        title="已同步自主版本控制台账（微信侧指引）"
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
              打开微信公众平台 MP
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

      {/* 微信开放平台第三方平台配置与一键授权弹窗 */}
      <Modal
        open={openModalOpen}
        title="微信开放平台 · 第三方平台一键直发配置"
        footer={null}
        width={680}
        onCancel={() => setOpenModalOpen(false)}
      >
        <Space direction="vertical" size={14} style={{ width: '100%' }}>
          <Alert
            type={openPlatform?.configured && openPlatform.has_verify_ticket ? 'success' : 'info'}
            showIcon
            message={
              openPlatform?.configured
                ? openPlatform.has_verify_ticket
                  ? `第三方平台已就绪（已授权 ${openPlatform.authorized_count} / ${openPlatform.total_wechat_games} 款小游戏）`
                  : '环境变量已配置，正在等待微信推送 component_verify_ticket（最多 10 分钟）'
                : '只需在开放平台建 1 个自用「第三方平台」，即可解锁全部 14 款游戏零跳转提审 & 发外网'
            }
            description="微信官方规定 /wxa/submit_audit、/wxa/release、/wxa/grayrelease、/wxa/revertcoderelease 必须携带第三方平台 authorizer_access_token。服务端加解密、Ticket 托管、审核事件自动回调与授权链接均已在经分后端内置就绪。"
          />

          <Descriptions size="small" bordered column={1}>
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
            <Descriptions.Item label="需注入的 4 个云托管环境变量">
              <Paragraph code style={{ margin: 0, fontSize: 12 }}>
                WECHAT_OPEN_COMPONENT_APPID{'\n'}
                WECHAT_OPEN_COMPONENT_SECRET{'\n'}
                WECHAT_OPEN_TOKEN{'\n'}
                WECHAT_OPEN_AES_KEY
              </Paragraph>
            </Descriptions.Item>
            <Descriptions.Item label="免全网发布 · 14 款小游戏测试授权 AppID（上限 20 个，直接复制粘贴）">
              <Space direction="vertical" size={4} style={{ width: '100%' }}>
                <Text code style={{ fontSize: 11, wordBreak: 'break-all' }}>
                  {allWechatAppIdsText}
                </Text>
                <Button
                  size="small"
                  icon={<CopyOutlined />}
                  onClick={() => copyText(allWechatAppIdsText, '已复制全部 14 款小游戏 AppID')}
                >
                  一键复制 14 款小游戏 AppID
                </Button>
              </Space>
            </Descriptions.Item>
          </Descriptions>

          {openPlatform?.configured && openPlatform.has_verify_ticket && (
            <Space direction="vertical" size={8} style={{ width: '100%' }}>
              <Button
                type="primary"
                loading={authUrlLoading}
                onClick={() => void handleGenerateAuthUrl()}
              >
                生成小游戏一键扫码授权链接
              </Button>
              {authUrls && (
                <Alert
                  type="success"
                  message="授权链接已生成（有效期 10 分钟），用小游戏管理员微信扫码授权"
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
    </Space>
  );
}
