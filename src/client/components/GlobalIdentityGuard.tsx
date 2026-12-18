import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Input, Modal, Space, Spin, Tag, Tooltip, Typography, message } from 'antd';
import {
  CheckCircleFilled,
  ClockCircleOutlined,
  ExclamationCircleFilled,
  QrcodeOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  SyncOutlined,
} from '@ant-design/icons';

import { PUBLISHER_PLATFORM_META, type PublisherPlatform, type WxChannelsPublishJobRecord } from '../../shared/publishing';
import type { IdentityHealthResponse, IdentityPlatformItem } from '../../server/routes/identity-health';
import { fetchJson } from '../fetchJson';

const { Text } = Typography;

const SNOOZE_KEY = 'gameos_identity_guard_snooze_until_v1';

function readSnoozeUntil(): number {
  try {
    return Number(sessionStorage.getItem(SNOOZE_KEY) || 0) || 0;
  } catch {
    return 0;
  }
}

function writeSnoozeUntil(epochMs: number): void {
  try {
    sessionStorage.setItem(SNOOZE_KEY, String(epochMs));
  } catch {
    // ignore storage errors
  }
}

function isSmsVerificationJob(job: { step_text?: string; scan_hint?: string } | null | undefined): boolean {
  if (!job) return false;
  return (
    Boolean(job.scan_hint?.includes('[SMS]')) ||
    /短信验证|获取验证码/.test(`${job.step_text || ''} ${job.scan_hint || ''}`)
  );
}

/**
 * 全站最高优先级「平台身份保障中心」（挂载于 AppShell 顶层，跨全站任意页面生效）：
 * - 打开站点瞬间自动拉取 /api/identity/health；
 * - 一旦检测到任意官号身份失效、待扫码/短信阻断、或 24h 内即将过期，立即自动弹窗提醒刷身份；
 * - 弹窗内原生支持高清二维码扫码 + B站/快手短信验证码放行，无需跳页；
 * - 刷完身份后自动触发后端恢复引擎，按平台养号黄金时段无缝续跑全部后续 AI 任务。
 */
export function GlobalIdentityGuard() {
  const [health, setHealth] = useState<IdentityHealthResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [activeJobId, setActiveJobId] = useState<number | null>(null);
  const [activeJob, setActiveJob] = useState<WxChannelsPublishJobRecord | null>(null);
  const [triggeringPlatform, setTriggeringPlatform] = useState<PublisherPlatform | null>(null);
  const [smsCode, setSmsCode] = useState('');
  const [smsSending, setSmsSending] = useState(false);
  const [smsSubmitting, setSmsSubmitting] = useState(false);
  const [justRecoveredBanner, setJustRecoveredBanner] = useState<string>('');
  const autoPoppedRef = useRef(false);
  const lastAwaitingIdsRef = useRef<string>('');

  const loadHealth = useCallback(async (opts?: { allowAutoPop?: boolean }) => {
    try {
      setLoading(true);
      const data = await fetchJson<IdentityHealthResponse>('/api/identity/health');
      setHealth(data);

      const awaitingItems = (data.platforms || []).filter((p) => p.active_scan_job?.status === 'awaiting_scan');
      const awaitingKey = awaitingItems.map((p) => p.active_scan_job?.id).join(',');
      // 仅真正已失效（掉线）或正在卡扫码/短信阻断才自动首屏弹窗；快过期/临期（仍在线）一律不打扰
      const hasHardUrgent = data.summary.awaiting_scan_count > 0 || data.summary.expired_count > 0;

      // 若出现新的正在卡码等待扫码任务，立即无条件弹出并自动锁定该任务
      if (awaitingItems.length > 0 && awaitingKey !== lastAwaitingIdsRef.current) {
        lastAwaitingIdsRef.current = awaitingKey;
        const first = awaitingItems[0];
        if (first?.active_scan_job?.id) {
          setActiveJobId(first.active_scan_job.id);
        }
        setModalOpen(true);
        autoPoppedRef.current = true;
        return;
      }

      if (opts?.allowAutoPop && !autoPoppedRef.current && hasHardUrgent) {
        const snoozeUntil = readSnoozeUntil();
        if (Date.now() >= snoozeUntil) {
          autoPoppedRef.current = true;
          setModalOpen(true);
        }
      }
    } catch {
      // silent background poll failure
    } finally {
      setLoading(false);
    }
  }, []);

  // 首次进站立即探测 + 每 45 秒后台巡检 + 支持页面任意位置派发自定义事件打开弹窗
  useEffect(() => {
    void loadHealth({ allowAutoPop: true });
    const timer = window.setInterval(() => {
      void loadHealth({ allowAutoPop: false });
    }, 45_000);
    const onOpenEvent = (ev: Event) => {
      const custom = ev as CustomEvent<{ platform?: PublisherPlatform }>;
      setModalOpen(true);
      void loadHealth({ allowAutoPop: false });
      if (custom.detail?.platform) {
        void handleStartRefresh(custom.detail.platform);
      }
    };
    window.addEventListener('gameos:open-identity-guard', onOpenEvent);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('gameos:open-identity-guard', onOpenEvent);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadHealth]);

  // 实时轮询当前正在扫码/验证的任务（每 2 秒同步最新二维码、短信状态与完成回执）
  useEffect(() => {
    if (!activeJobId) {
      setActiveJob(null);
      return;
    }
    let stopped = false;
    const poll = async () => {
      try {
        const resp = await fetchJson<{ ok: boolean; job: WxChannelsPublishJobRecord }>(
          `/api/publishing/channels/jobs/${activeJobId}`,
        );
        if (stopped || !resp?.job) return;
        setActiveJob(resp.job);
        if (resp.job.status === 'succeeded') {
          const meta = PUBLISHER_PLATFORM_META[resp.job.platform] || PUBLISHER_PLATFORM_META.wx_channels;
          // 保险丝：补触发一次过期任务自动恢复，确保刷完身份后所有后续 AI 队列立即无缝续跑
          const rec = await fetchJson<{ ok: boolean; recovered_failed?: number; restaggered_overdue?: number }>(
            '/api/publishing/channels/recover-overdue',
            { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' },
          ).catch(() => null);
          const recCnt = (rec?.recovered_failed || 0) + (rec?.restaggered_overdue || 0);
          const banner =
            recCnt > 0
              ? `✅ ${meta.label} 身份已刷新！已自动恢复 ${recCnt} 条后续任务，AI 将继续按黄金时段自动发出。`
              : `✅ ${meta.label} 身份已刷新！后续 AI 自动排期队列将继续全自动执行。`;
          setJustRecoveredBanner(banner);
          message.success(banner, 5);
          setActiveJobId(null);
          setSmsCode('');
          const refreshed = await fetchJson<IdentityHealthResponse>('/api/identity/health').catch(() => null);
          if (refreshed) {
            setHealth(refreshed);
            if (refreshed.summary.urgent_count === 0) {
              window.setTimeout(() => setModalOpen(false), 1200);
            }
          } else {
            await loadHealth({ allowAutoPop: false });
          }
        } else if (resp.job.status === 'failed' || resp.job.status === 'cancelled') {
          await loadHealth({ allowAutoPop: false });
        }
      } catch {
        // ignore transient poll errors
      }
    };
    void poll();
    const t = window.setInterval(() => {
      void poll();
    }, 2000);
    return () => {
      stopped = true;
      window.clearInterval(t);
    };
  }, [activeJobId, loadHealth]);

  const handleStartRefresh = async (platform: PublisherPlatform, accountKey?: string) => {
    setTriggeringPlatform(platform);
    setJustRecoveredBanner('');
    setSmsCode('');
    try {
      const resp = await fetchJson<{ ok: boolean; job: WxChannelsPublishJobRecord }>('/api/identity/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ platform, account_key: accountKey }),
      });
      if (resp?.job?.id) {
        setActiveJobId(resp.job.id);
        setActiveJob(resp.job);
      }
    } catch (err) {
      message.error(err instanceof Error ? err.message : '发起身份刷新失败');
    } finally {
      setTriggeringPlatform(null);
    }
  };

  const handleCancelActiveJob = async () => {
    if (!activeJobId) return;
    try {
      await fetchJson(`/api/publishing/channels/jobs/${activeJobId}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision: 'cancel', actor: 'boss-identity-guard', note: '用户取消刷新' }),
      });
      setActiveJobId(null);
      setActiveJob(null);
      await loadHealth({ allowAutoPop: false });
    } catch (err) {
      message.error(err instanceof Error ? err.message : '取消失败');
    }
  };

  const handleSmsVerify = async (action: 'send_sms' | 'submit_code') => {
    if (!activeJobId) return;
    if (action === 'submit_code' && !/^[0-9A-Za-z]{4,8}$/.test(smsCode.trim())) {
      message.warning('请输入 4–8 位短信验证码');
      return;
    }
    if (action === 'send_sms') setSmsSending(true);
    else setSmsSubmitting(true);
    try {
      await fetchJson(`/api/publishing/channels/jobs/${activeJobId}/verify-input`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, code: action === 'submit_code' ? smsCode.trim() : undefined }),
      });
      message.success(action === 'send_sms' ? '已请求发送短信验证码，请留意手机短信' : '验证码已提交，正在验证并恢复后续任务…');
      if (action === 'submit_code') setSmsCode('');
    } catch (err) {
      message.error(err instanceof Error ? err.message : '验证请求失败');
    } finally {
      setSmsSending(false);
      setSmsSubmitting(false);
    }
  };

  const handleSnoozeClose = () => {
    const hasHardUrgent = (health?.summary.expired_count || 0) > 0 || (health?.summary.awaiting_scan_count || 0) > 0;
    // 已失效最多暂缓 30 分钟；临期预警暂缓 4 小时
    writeSnoozeUntil(Date.now() + (hasHardUrgent ? 30 * 60_000 : 4 * 3600_000));
    setModalOpen(false);
  };

  const urgentItems = useMemo<IdentityPlatformItem[]>(
    () =>
      (health?.platforms || []).filter(
        (p) =>
          p.active_scan_job?.status === 'awaiting_scan' ||
          !p.session_alive ||
          p.health.status === 'expired' ||
          p.health.status === 'unbound',
      ),
    [health],
  );

  const healthyItems = useMemo<IdentityPlatformItem[]>(
    () => (health?.platforms || []).filter((p) => !urgentItems.includes(p)),
    [health, urgentItems],
  );

  const summary = health?.summary;
  const hasHardAlert = (summary?.expired_count || 0) > 0 || (summary?.awaiting_scan_count || 0) > 0;
  const hasAnyAlert = hasHardAlert;

  const activePlatformMeta = activeJob
    ? PUBLISHER_PLATFORM_META[activeJob.platform] || PUBLISHER_PLATFORM_META.wx_channels
    : null;

  return (
    <>
      {/* 顶栏常驻最高优先级身份状态胶囊（全站任意页面一键唤起） */}
      <Tooltip
        title={
          hasAnyAlert
            ? `有 ${summary?.urgent_count} 个平台身份失效或即将过期，点击立即弹码刷新（刷完自动恢复全部 AI 发片任务）`
            : `全部 ${summary?.total_platforms ?? 5} 个平台身份健康在线 · AI 已排期 ${summary?.total_queued_jobs ?? 0} 条自动任务`
        }
      >
        <button
          type="button"
          onClick={() => {
            setModalOpen(true);
            void loadHealth({ allowAutoPop: false });
          }}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            height: 30,
            padding: '0 11px',
            borderRadius: 999,
            border: hasHardAlert
              ? '1px solid rgba(248, 113, 113, 0.72)'
              : hasAnyAlert
                ? '1px solid rgba(251, 191, 36, 0.72)'
                : '1px solid rgba(52, 211, 153, 0.42)',
            background: hasHardAlert
              ? 'linear-gradient(90deg, rgba(185, 28, 28, 0.34), rgba(153, 27, 27, 0.28))'
              : hasAnyAlert
                ? 'rgba(217, 119, 6, 0.22)'
                : 'rgba(16, 185, 129, 0.14)',
            color: hasHardAlert ? '#fecaca' : hasAnyAlert ? '#fde68a' : '#a7f3d0',
            fontSize: 12,
            fontWeight: 700,
            cursor: 'pointer',
            whiteSpace: 'nowrap',
            transition: 'all 0.2s ease',
          }}
        >
          <span
            style={{
              width: 7,
              height: 7,
              borderRadius: '50%',
              background: hasHardAlert ? '#ef4444' : hasAnyAlert ? '#f59e0b' : '#10b981',
              boxShadow: hasHardAlert
                ? '0 0 8px rgba(239, 68, 68, 0.9)'
                : hasAnyAlert
                  ? '0 0 8px rgba(245, 158, 11, 0.85)'
                  : '0 0 6px rgba(16, 185, 129, 0.7)',
            }}
          />
          {hasHardAlert ? (
            <span>身份失效 ({summary?.urgent_count}) · 立即刷新</span>
          ) : hasAnyAlert ? (
            <span>身份临期 ({summary?.urgent_count}) · 刷身份</span>
          ) : (
            <span>
              身份 {summary?.healthy_count ?? 5}/{summary?.total_platforms ?? 5} 在线
            </span>
          )}
        </button>
      </Tooltip>

      {/* 全站最高优先级「身份失效/临期」首弹模态框 */}
      <Modal
        open={modalOpen}
        onCancel={handleSnoozeClose}
        width={620}
        centered
        maskClosable={false}
        title={
          <Space size={10}>
            <SafetyCertificateOutlined style={{ color: hasHardAlert ? '#f87171' : hasAnyAlert ? '#fbbf24' : '#34d399', fontSize: 18 }} />
            <span style={{ fontWeight: 800, fontSize: 16 }}>平台身份保障中心</span>
            {health && (
              <Tag color={health.runner_online ? 'success' : 'error'} style={{ margin: 0 }}>
                {health.runner_online ? 'AI 执行器在线' : '本机执行器离线'}
              </Tag>
            )}
          </Space>
        }
        footer={
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
            <Button
              size="small"
              icon={<ReloadOutlined spin={loading} />}
              onClick={() => void loadHealth({ allowAutoPop: false })}
            >
              刷新检测
            </Button>
            <Space>
              {hasAnyAlert && (
                <Button onClick={handleSnoozeClose}>
                  {hasHardAlert ? '稍后处理（30 分钟后再提醒）' : '稍后提醒（4 小时内不再弹）'}
                </Button>
              )}
              {!hasAnyAlert && (
                <Button type="primary" onClick={() => setModalOpen(false)}>
                  全部健康，关闭
                </Button>
              )}
            </Space>
          </div>
        }
      >
        <Space direction="vertical" size={14} style={{ width: '100%' }}>
          <Alert
            type={hasHardAlert ? 'error' : hasAnyAlert ? 'warning' : 'success'}
            showIcon
            message={
              hasHardAlert
                ? '检测到平台登录态已失效或正在等待扫码放行，刷完身份后 AI 将自动恢复后续全部发片任务'
                : hasAnyAlert
                  ? `有 ${urgentItems.length} 个平台身份即将过期，顺手扫一次即可保障未来自动发片零中断`
                  : `全部 ${summary?.total_platforms ?? 5} 个平台身份健康，当前有 ${summary?.total_queued_jobs ?? 0} 条任务正由 AI 按黄金时段自动执行`
            }
            description={
              !health?.runner_online
                ? '⚠️ 检测到本机执行器离线，请先确认 Mac 上 cn.luckygua.release-runner 处于运行状态。'
                : '你只需在身份失效时刷一次码，后续视频制作、洗稿、错峰发布与失败捞回全部由 AI 自动闭环，无需手动发片。'
            }
          />

          {justRecoveredBanner && (
            <Alert type="success" showIcon icon={<CheckCircleFilled />} message={justRecoveredBanner} />
          )}

          {/* 正在进行中的内联扫码 / 短信验证区 */}
          {activeJob && ['queued', 'running', 'awaiting_scan', 'failed'].includes(activeJob.status) && (
            <div
              style={{
                padding: 16,
                borderRadius: 14,
                background: 'linear-gradient(155deg, rgba(15, 23, 42, 0.96), rgba(9, 14, 28, 0.98))',
                border: '1px solid rgba(56, 189, 248, 0.45)',
              }}
            >
              <Space direction="vertical" size={12} style={{ width: '100%' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <Space size={8}>
                    <QrcodeOutlined style={{ color: '#38bdf8', fontSize: 16 }} />
                    <Text strong style={{ color: '#f8fafc', fontSize: 14 }}>
                      {activePlatformMeta?.label || activeJob.platform} · 实时身份刷新 #{activeJob.id}
                    </Text>
                    <Tag color={activeJob.status === 'awaiting_scan' ? 'purple' : activeJob.status === 'failed' ? 'error' : 'processing'}>
                      {activeJob.status === 'awaiting_scan'
                        ? '等待扫码/验证'
                        : activeJob.status === 'failed'
                          ? '刷新失败'
                          : '正在唤醒登录码…'}
                    </Tag>
                  </Space>
                  <Button size="small" danger ghost onClick={() => void handleCancelActiveJob()}>
                    取消本次
                  </Button>
                </div>

                <Text style={{ color: '#cbd5e1', fontSize: 12 }}>
                  {activeJob.step_text || '正在唤起本机浏览器获取高清登录二维码…'}
                  {activeJob.error_message ? `（${activeJob.error_message}）` : ''}
                </Text>

                {activeJob.status === 'awaiting_scan' && isSmsVerificationJob(activeJob) && (
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      gap: 8,
                      padding: 10,
                      borderRadius: 10,
                      background: 'rgba(2, 6, 23, 0.55)',
                      border: '1px solid rgba(148, 163, 184, 0.24)',
                    }}
                  >
                    <Button size="small" loading={smsSending} onClick={() => void handleSmsVerify('send_sms')}>
                      📩 1. 发送短信验证码
                    </Button>
                    <Input
                      size="small"
                      value={smsCode}
                      onChange={(e) => setSmsCode(e.target.value)}
                      onPressEnter={() => void handleSmsVerify('submit_code')}
                      placeholder="输入 6 位验证码"
                      maxLength={8}
                      style={{ width: 150, textAlign: 'center', fontWeight: 700, letterSpacing: 2 }}
                    />
                    <Button
                      size="small"
                      type="primary"
                      loading={smsSubmitting}
                      disabled={!smsCode.trim()}
                      onClick={() => void handleSmsVerify('submit_code')}
                    >
                      ✅ 2. 提交并自动恢复
                    </Button>
                  </div>
                )}

                {activeJob.qr_image_data_url ? (
                  <div style={{ textAlign: 'center', padding: '6px 0' }}>
                    <img
                      src={activeJob.qr_image_data_url}
                      alt="实时登录验证二维码"
                      style={{
                        maxWidth: 320,
                        width: '100%',
                        borderRadius: 12,
                        background: '#ffffff',
                        padding: 8,
                        boxShadow: '0 10px 28px rgba(0, 0, 0, 0.45)',
                      }}
                    />
                    <div style={{ marginTop: 8, fontSize: 12, color: '#94a3b8' }}>
                      {activeJob.scan_hint || `请用手机打开 ${activePlatformMeta?.label || '对应 App'} 扫码确认；完成后自动恢复后续全部排期任务`}
                    </div>
                  </div>
                ) : activeJob.status !== 'failed' ? (
                  <div style={{ textAlign: 'center', padding: '18px 0' }}>
                    <Spin tip="正在实时拉取平台官方二维码（约 3–6 秒）…" />
                  </div>
                ) : null}
              </Space>
            </div>
          )}

          {/* 待刷新/临期账号列表 */}
          {urgentItems.length > 0 && (
            <Space direction="vertical" size={10} style={{ width: '100%' }}>
              {urgentItems.map((item) => {
                const isExpired = item.health.status === 'expired' || item.health.status === 'unbound';
                const isAwaiting = item.active_scan_job?.status === 'awaiting_scan';
                const isCurrentActive = Boolean(activeJobId && item.active_scan_job?.id === activeJobId);
                return (
                  <div
                    key={item.platform}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 12,
                      padding: '12px 14px',
                      borderRadius: 12,
                      background: isExpired || isAwaiting
                        ? 'rgba(239, 68, 68, 0.08)'
                        : 'rgba(245, 158, 11, 0.08)',
                      border: isExpired || isAwaiting
                        ? '1px solid rgba(248, 113, 113, 0.36)'
                        : '1px solid rgba(251, 191, 36, 0.36)',
                    }}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <Space size={8} wrap>
                        {isExpired || isAwaiting ? (
                          <ExclamationCircleFilled style={{ color: '#ef4444' }} />
                        ) : (
                          <ClockCircleOutlined style={{ color: '#f59e0b' }} />
                        )}
                        <Text strong style={{ fontSize: 14 }}>
                          {item.label}
                        </Text>
                        {item.nickname && (
                          <Text type="secondary" style={{ fontSize: 12 }}>
                            （{item.nickname}）
                          </Text>
                        )}
                        <Tag color={isExpired || isAwaiting ? 'error' : 'warning'} style={{ margin: 0 }}>
                          {isAwaiting ? '等待扫码放行' : item.health.countdown_text || '待刷新'}
                        </Tag>
                      </Space>
                      <div style={{ marginTop: 4, fontSize: 12, color: '#94a3b8' }}>
                        {item.queued_count > 0 && (
                          <span>
                            AI 已排期 <strong style={{ color: '#e2e8f0' }}>{item.queued_count}</strong> 条（下一条 {item.next_scheduled_at || '待发'}）
                          </span>
                        )}
                        {item.recoverable_failed_count > 0 && (
                          <span style={{ marginLeft: item.queued_count > 0 ? 8 : 0, color: '#fca5a5' }}>
                            · 刷完将自动捞回 {item.recoverable_failed_count} 条中断任务
                          </span>
                        )}
                        {item.queued_count === 0 && item.recoverable_failed_count === 0 && (
                          <span>{item.health.renew_advice}</span>
                        )}
                      </div>
                    </div>
                    <Button
                      type="primary"
                      danger={isExpired || isAwaiting}
                      icon={<QrcodeOutlined />}
                      loading={triggeringPlatform === item.platform}
                      disabled={isCurrentActive}
                      onClick={() => {
                        if (item.active_scan_job?.id) {
                          setActiveJobId(item.active_scan_job.id);
                        } else {
                          void handleStartRefresh(item.platform, item.account_key);
                        }
                      }}
                    >
                      {isCurrentActive ? '扫码中…' : isAwaiting ? '查看二维码' : '立即刷身份'}
                    </Button>
                  </div>
                );
              })}
            </Space>
          )}

          {/* 已健康在线的平台（精简一行展示，可按需主动提前续期） */}
          {healthyItems.length > 0 && (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: 10,
                background: 'rgba(16, 185, 129, 0.06)',
                border: '1px solid rgba(52, 211, 153, 0.22)',
              }}
            >
              <div style={{ fontSize: 12, color: '#94a3b8', marginBottom: 8 }}>
                已健康在线的平台（AI 全自动运行中）：
              </div>
              <Space wrap size={[8, 8]}>
                {healthyItems.map((item) => (
                  <Tag
                    key={item.platform}
                    color="success"
                    style={{ margin: 0, padding: '3px 8px', cursor: 'pointer' }}
                    onClick={() => void handleStartRefresh(item.platform, item.account_key)}
                  >
                    <Space size={4}>
                      <SyncOutlined style={{ fontSize: 11 }} />
                      <span>
                        {item.short_label}
                        {item.nickname ? `·${item.nickname}` : ''}（{item.health.countdown_text}
                        {item.queued_count > 0 ? ` · 排期${item.queued_count}` : ''}）
                      </span>
                    </Space>
                  </Tag>
                ))}
              </Space>
            </div>
          )}
        </Space>
      </Modal>
    </>
  );
}
