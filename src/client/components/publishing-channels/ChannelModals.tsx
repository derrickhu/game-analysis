/**
 * 发片工作台 4 大弹窗：母片全屏预览、实时执行/二维码/短信验证、智能错峰排期预演与手动新增发片单。
 */
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Col,
  Collapse,
  DatePicker,
  Drawer,
  Empty,
  Form,
  Input,
  Modal,
  Popconfirm,
  Row,
  Segmented,
  Select,
  Space,
  Spin,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import {
  CheckCircleOutlined,
  ClockCircleOutlined,
  CopyOutlined,
  DeleteOutlined,
  ExclamationCircleOutlined,
  ExportOutlined,
  EyeOutlined,
  LinkOutlined,
  PictureOutlined,
  PlayCircleOutlined,
  PlusOutlined,
  QrcodeOutlined,
  ReloadOutlined,
  RocketOutlined,
  RollbackOutlined,
  SaveOutlined,
  StopOutlined,
  SyncOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import {
  evaluateChannelSessionHealth,
  type ChannelSessionHealth,
} from '../../../shared/channel-session-health';
import { ALL_GAMES } from '../../../shared/games';
import {
  COPY_ANGLE_OPTIONS,
  lintPublishingCopy,
  type CopyAngle,
} from '../../../shared/publishing-copy-lint';
import { evaluateContentUaSuitability } from '../../../shared/publishing-executive-summary';
import {
  PUBLISHER_PLATFORM_META,
  PUBLISHER_PLATFORM_ORDER,
  type PublisherMediaType,
  type PublisherPlatform,
  type WxChannelsJobStatus,
  type WxChannelsPublishMode,
} from '../../../shared/publishing';
import {
  JOB_STATUS_META,
  PLATFORM_ACCENT,
  PLATFORM_TITLE_LIMIT,
  TIER_BADGE,
  fmtMetricCount,
  fmtMetricPct,
  type StaggerPreviewAssignmentRow,
} from './helpers';
import type { PublishingChannelsController } from './usePublishingChannels';


const { Text, Paragraph } = Typography;

export function ChannelModals({ ctx }: { ctx: PublishingChannelsController }) {
  const {
    gameKey,
    overview,
    loading,
    batchSubmitting,
    busyKey,
    setPreviewPiece,
    activeModalJobId,
    setActiveModalJobId,
    activeModalJob,
    modalLoading,
    smsCodeInput,
    setSmsCodeInput,
    smsSending,
    smsSubmitting,
    createOpen,
    setCreateOpen,
    createSaving,
    createForm,
    staggerModalOpen,
    setStaggerModalOpen,
    staggerScope,
    setStaggerScope,
    staggerHoursChoice,
    setStaggerHoursChoice,
    staggerPreviewLoading,
    staggerPreview,
    staggerPreviewError,
    gameDisplayName,
    matrixStats,
    activePreviewPiece,
    awaitingScanJobs,
    activeModalPlatformMeta,
    computePiecePublishPlan,
    handlePublishAllForPiece,
    loadStaggerPreview,
    handleBatchApprove,
    handleReviewJob,
    handleDeletePiece,
    handleSubmitSmsVerify,
    handleCreateManualJob,
  } = ctx;

  return (
    <>
      {/* 母片全屏快速看片 / 看4图预览弹窗（看完直接一键全平台发，已发平台自动防重跳过） */}
      <Modal
        open={activePreviewPiece !== null}
        title={activePreviewPiece ? `${activePreviewPiece.title}` : ''}
        footer={
          activePreviewPiece ? (() => {
            const plan = computePiecePublishPlan(activePreviewPiece);
            const doneCnt = plan.publishedPlats.length;
            const toSendNames = plan.publishablePlats
              .map((p) => PUBLISHER_PLATFORM_META[p].shortLabel)
              .join('、');
            const skippedPubNames = plan.publishedPlats
              .map((p) => PUBLISHER_PLATFORM_META[p].shortLabel)
              .join('、');
            return (
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                <Space wrap size={8}>
                  {activePreviewPiece.active_job_ids.length > 0 ? (
                    <Tooltip title="该内容有正在执行或等待扫码的平台任务，请先中止后再删除">
                      <Button danger disabled icon={<DeleteOutlined />}>
                        删除本片
                      </Button>
                    </Tooltip>
                  ) : (
                    <Popconfirm
                      title="审核不通过，确认彻底删除本片？"
                      description={
                        doneCnt > 0
                          ? `将同步移除素材库登记与关联的 ${activePreviewPiece.all_job_ids.length} 条平台任务。注意：其中 ${doneCnt} 个平台已发布，删除仅清理 GameOS 管线记录，不会撤回平台已发作品。`
                          : `将同步移除素材库登记与关联的 ${activePreviewPiece.all_job_ids.length} 条平台任务。`
                      }
                      okText="确认删除"
                      cancelText="取消"
                      okButtonProps={{ danger: true }}
                      onConfirm={() => void handleDeletePiece(activePreviewPiece)}
                    >
                      <Button
                        danger
                        icon={<DeleteOutlined />}
                        loading={busyKey === `delete_piece_${activePreviewPiece.piece_key}`}
                      >
                        删除本片
                      </Button>
                    </Popconfirm>
                  )}
                  {activePreviewPiece.video_url && (
                    <Button icon={<ExportOutlined />} href={activePreviewPiece.video_url} target="_blank">
                      新窗口看原片
                    </Button>
                  )}
                </Space>

                {plan.publishablePlats.length > 0 ? (
                  <Tooltip
                    title={
                      !overview?.runner_online
                        ? '本机 Runner 未在线，请先启动执行器'
                        : `将一键并行发往：${toSendNames}${
                            plan.publishedPlats.length > 0 ? `（🛡️ 自动跳过已发：${skippedPubNames}）` : '（🛡️ 服务端 4 层防重保护）'
                          }`
                    }
                  >
                    <Button
                      type="primary"
                      size="middle"
                      icon={<RocketOutlined />}
                      loading={busyKey === `publish_all_${activePreviewPiece.piece_key}`}
                      disabled={!overview?.runner_online}
                      onClick={() => void handlePublishAllForPiece(activePreviewPiece, { closePreviewModal: true })}
                      style={
                        overview?.runner_online
                          ? {
                              background: 'linear-gradient(135deg, #2563eb 0%, #4f46e5 100%)',
                              borderColor: '#60a5fa',
                              fontWeight: 700,
                            }
                          : undefined
                      }
                    >
                      {plan.publishedPlats.length === 0 && plan.activePlats.length === 0
                        ? `看完没问题 · 一键全平台发 (${plan.publishablePlats.length}平台)`
                        : `看完没问题 · 补发剩余 ${plan.publishablePlats.length} 平台`}
                    </Button>
                  </Tooltip>
                ) : plan.activePlats.length > 0 ? (
                  <Tag color="processing" style={{ margin: 0, padding: '5px 12px', fontSize: 13 }}>
                    ⏳ 正在自动分发 ({plan.activePlats.length}平台)
                  </Tag>
                ) : (
                  <Tag color="success" style={{ margin: 0, padding: '5px 12px', fontSize: 13 }}>
                    🛡️ 全平台均已发表 ({doneCnt}/{plan.totalApp}) · 已开启防重锁定
                  </Tag>
                )}
              </div>
            );
          })() : null
        }
        onCancel={() => setPreviewPiece(null)}
        width={660}
      >
        {activePreviewPiece && (() => {
          const plan = computePiecePublishPlan(activePreviewPiece);
          return (
            <Space direction="vertical" size={12} style={{ width: '100%' }}>
              {activePreviewPiece.media_type === 'images' ? (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 10 }}>
                  {activePreviewPiece.image_urls.map((u, i) => (
                    <img key={i} src={u} alt={`图${i + 1}`} style={{ width: '100%', borderRadius: 8 }} />
                  ))}
                </div>
              ) : (
                <div style={{ background: '#050814', borderRadius: 10, overflow: 'hidden', textAlign: 'center' }}>
                  <video
                    controls
                    autoPlay
                    playsInline
                    src={activePreviewPiece.video_url}
                    poster={activePreviewPiece.cover_url || undefined}
                    style={{ maxHeight: 480, maxWidth: '100%' }}
                  />
                </div>
              )}

              {/* 五平台实时分发状态一览（明确标注哪些已发受防重保护、哪些点一键会立即发出） */}
              <div
                style={{
                  padding: '8px 12px',
                  borderRadius: 10,
                  background: 'rgba(15, 23, 42, 0.78)',
                  border: '1px solid rgba(148, 163, 184, 0.2)',
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <Space wrap size={6}>
                  {activePreviewPiece.applicable_platforms.map((plat) => {
                    const meta = PUBLISHER_PLATFORM_META[plat];
                    const j = activePreviewPiece.jobs_by_platform[plat];
                    const isPub = j?.status === 'succeeded' && j.publish_mode !== 'draft';
                    const isAct = Boolean(j && ['queued', 'running', 'awaiting_scan'].includes(j.status));
                    const isFail = j?.status === 'failed';
                    return (
                      <Tag
                        key={plat}
                        color={isPub ? 'success' : isAct ? 'processing' : isFail ? 'error' : 'default'}
                        style={{ margin: 0, fontSize: 11 }}
                      >
                        {meta.shortLabel} ·{' '}
                        {isPub ? '🛡️ 已发跳过' : isAct ? '⏳ 进行中' : isFail ? '失败·将重试' : j ? '待发' : '将自动建单发'}
                      </Tag>
                    );
                  })}
                </Space>
                <span style={{ fontSize: 11, color: '#94a3b8' }}>
                  {plan.publishablePlats.length > 0
                    ? `一键将发 ${plan.publishablePlats.length} 平台${plan.publishedPlats.length > 0 ? `，自动跳过 ${plan.publishedPlats.length} 个已发` : ''}`
                    : '全平台均已覆盖'}
                </span>
              </div>
            </Space>
          );
        })()}
      </Modal>

      {/* 实时执行进度 + 原生高清 PNG 二维码扫码 + 回执截图弹窗 */}
      <Modal
        open={activeModalJobId !== null}
        title={
          <Space>
            <RocketOutlined />
            <span>
              {activeModalPlatformMeta.label}自动执行实况 {activeModalJob ? `#${activeModalJob.id}` : ''}
            </span>
            {activeModalJob && (
              <Tag color={(JOB_STATUS_META[activeModalJob.status] || JOB_STATUS_META.queued).color}>
                {(JOB_STATUS_META[activeModalJob.status] || JOB_STATUS_META.queued).label}
              </Tag>
            )}
          </Space>
        }
        width={620}
        onCancel={() => setActiveModalJobId(null)}
        footer={(() => {
          const nextPendingVerify = awaitingScanJobs.find((j) => j.id !== activeModalJob?.id) || null;
          const isBgRunning = Boolean(
            activeModalJob && ['queued', 'running'].includes(activeModalJob.status),
          );
          return [
            activeModalJob && ['queued', 'running', 'awaiting_scan'].includes(activeModalJob.status) ? (
              <Button
                key="cancel-job"
                danger
                icon={<StopOutlined />}
                onClick={() => void handleReviewJob(activeModalJob, 'cancel')}
              >
                中止任务
              </Button>
            ) : null,
            nextPendingVerify ? (
              <Button
                key="next-verify"
                type="primary"
                icon={<QrcodeOutlined />}
                onClick={() => setActiveModalJobId(nextPendingVerify.id)}
              >
                切到下一个待确认（
                {(PUBLISHER_PLATFORM_META[(nextPendingVerify.platform || 'wx_channels') as PublisherPlatform] ||
                  PUBLISHER_PLATFORM_META.wx_channels).shortLabel}{' '}
                #{nextPendingVerify.id}）
              </Button>
            ) : null,
            <Button key="close" type={nextPendingVerify ? 'default' : 'primary'} onClick={() => setActiveModalJobId(null)}>
              {isBgRunning ? '转入后台继续跑' : '关闭'}
            </Button>,
          ];
        })()}
      >
        {modalLoading && !activeModalJob ? (
          <div style={{ textAlign: 'center', padding: 40 }}>
            <Spin tip="正在连接本机 AI 执行器…" />
          </div>
        ) : activeModalJob ? (
          <Space direction="vertical" size={14} style={{ width: '100%' }}>
            {awaitingScanJobs.length > 1 ||
            (awaitingScanJobs.length === 1 && awaitingScanJobs[0].id !== activeModalJob.id) ? (
              <div
                style={{
                  padding: '8px 12px',
                  borderRadius: 10,
                  background: 'rgba(120, 53, 15, 0.25)',
                  border: '1px solid rgba(251, 191, 36, 0.45)',
                  display: 'flex',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 8,
                }}
              >
                <Text strong style={{ fontSize: 12, color: '#fef08a' }}>
                  📱 待人工确认队列 ({awaitingScanJobs.length})：
                </Text>
                {awaitingScanJobs.map((item) => {
                  const p = (item.platform || 'wx_channels') as PublisherPlatform;
                  const m = PUBLISHER_PLATFORM_META[p] || PUBLISHER_PLATFORM_META.wx_channels;
                  const active = item.id === activeModalJob.id;
                  return (
                    <Button
                      key={item.id}
                      size="small"
                      type={active ? 'primary' : 'default'}
                      onClick={() => setActiveModalJobId(item.id)}
                    >
                      {m.shortLabel} #{item.id}
                      {active ? '（当前）' : ''}
                    </Button>
                  );
                })}
              </div>
            ) : null}
            <Alert
              type={
                activeModalJob.status === 'succeeded'
                  ? 'success'
                  : activeModalJob.status === 'failed'
                    ? 'error'
                    : activeModalJob.status === 'awaiting_scan'
                      ? 'warning'
                      : 'info'
              }
              showIcon
              icon={activeModalJob.status === 'failed' ? <ExclamationCircleOutlined /> : undefined}
              message={activeModalJob.step_text || '正在执行…'}
              description={activeModalJob.error_message || activeModalJob.scan_hint || undefined}
            />

            {activeModalJob.status === 'awaiting_scan' && (() => {
              const isSmsMode =
                Boolean(activeModalJob.scan_hint?.includes('[SMS]')) ||
                /短信验证|获取验证码/.test(`${activeModalJob.step_text || ''} ${activeModalJob.scan_hint || ''}`);
              if (isSmsMode) {
                return (
                  <div
                    style={{
                      padding: 18,
                      background: 'linear-gradient(155deg, rgba(15, 23, 42, 0.96), rgba(10, 16, 30, 0.98))',
                      borderRadius: 14,
                      border: '1px solid rgba(56, 189, 248, 0.45)',
                    }}
                  >
                    <Space direction="vertical" size={14} style={{ width: '100%' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                        <div style={{ fontWeight: 800, fontSize: 15, color: '#f8fafc' }}>
                          📱 {activeModalPlatformMeta.label}安全验证放行（验证通过后自动记住本机设备）
                        </div>
                        <span
                          style={{
                            fontSize: 11,
                            color: '#7dd3fc',
                            padding: '2px 8px',
                            borderRadius: 999,
                            background: 'rgba(14, 165, 233, 0.16)',
                            border: '1px solid rgba(56, 189, 248, 0.35)',
                          }}
                        >
                          实时放大画面 · 每 3.5 秒刷新
                        </span>
                      </div>

                      <div
                        style={{
                          display: 'flex',
                          flexWrap: 'wrap',
                          alignItems: 'center',
                          gap: 8,
                          padding: 12,
                          borderRadius: 10,
                          background: 'rgba(2, 6, 23, 0.55)',
                          border: '1px solid rgba(148, 163, 184, 0.22)',
                        }}
                      >
                        <Button
                          loading={smsSending}
                          onClick={() => void handleSubmitSmsVerify('send_sms')}
                          style={{
                            background: 'rgba(14, 165, 233, 0.18)',
                            borderColor: 'rgba(56, 189, 248, 0.65)',
                            color: '#e0f2fe',
                            fontWeight: 700,
                          }}
                        >
                          📩 1. 发送短信验证码
                        </Button>
                        <Input
                          value={smsCodeInput}
                          onChange={(e) => setSmsCodeInput(e.target.value)}
                          onPressEnter={() => void handleSubmitSmsVerify('submit_code')}
                          maxLength={8}
                          placeholder="输入 6 位验证码"
                          style={{
                            width: 175,
                            background: '#0f172a',
                            borderColor: 'rgba(56, 189, 248, 0.6)',
                            color: '#f8fafc',
                            fontWeight: 700,
                            fontSize: 15,
                            letterSpacing: 3,
                            textAlign: 'center',
                          }}
                        />
                        <Button
                          type="primary"
                          loading={smsSubmitting}
                          disabled={!smsCodeInput.trim()}
                          onClick={() => void handleSubmitSmsVerify('submit_code')}
                          style={
                            !smsCodeInput.trim()
                              ? {
                                  background: 'rgba(148, 163, 184, 0.18)',
                                  borderColor: 'rgba(148, 163, 184, 0.35)',
                                  color: '#94a3b8',
                                  fontWeight: 700,
                                }
                              : { fontWeight: 700 }
                          }
                        >
                          ✅ 2. 提交并自动发片
                        </Button>
                      </div>

                      {activeModalJob.qr_image_data_url && (
                        <div style={{ textAlign: 'center' }}>
                          <img
                            src={activeModalJob.qr_image_data_url}
                            alt={`${activeModalPlatformMeta.label}官方验证弹窗放大现场`}
                            style={{
                              width: '100%',
                              maxWidth: 480,
                              borderRadius: 12,
                              border: '1px solid rgba(148, 163, 184, 0.38)',
                              boxShadow: '0 10px 28px rgba(0, 0, 0, 0.4)',
                              display: 'block',
                              margin: '0 auto',
                            }}
                          />
                          <div style={{ marginTop: 8, fontSize: 11, color: '#94a3b8' }}>
                            已自动聚焦放大官方验证弹窗（含绑定手机掩码、倒计时与官方报错提示；点「发送」或「提交」后 2 秒内实时刷新）
                          </div>
                        </div>
                      )}
                    </Space>
                  </div>
                );
              }
              return activeModalJob.qr_image_data_url ? (
                <div
                  style={{
                    textAlign: 'center',
                    padding: 24,
                    background: 'rgba(15, 23, 42, 0.88)',
                    borderRadius: 14,
                    border: '1px solid rgba(148, 163, 184, 0.35)',
                  }}
                >
                  <div style={{ marginBottom: 14, fontWeight: 700, fontSize: 16, color: '#f8fafc' }}>
                    📱 请用【{activeModalPlatformMeta.scanAppName}】扫一扫下方高清官方二维码
                  </div>
                  <img
                    src={activeModalJob.qr_image_data_url}
                    alt={`${activeModalPlatformMeta.label}官方二维码`}
                    style={{
                      width: 260,
                      height: 260,
                      objectFit: 'contain',
                      borderRadius: 12,
                      padding: 12,
                      background: '#fff',
                      boxShadow: '0 8px 24px rgba(0, 0, 0, 0.35)',
                    }}
                  />
                  <div style={{ marginTop: 14, color: '#cbd5e1', fontSize: 12 }}>
                    手机扫码并在 App 内点「确认登录」后，本页自动保存登录态并每 10 分钟保活（无需手动刷新）
                  </div>
                </div>
              ) : null;
            })()}

            {activeModalJob.result_screenshot_data_url &&
              ['succeeded', 'failed'].includes(activeModalJob.status) && (
                <div>
                  <Text strong style={{ display: 'block', marginBottom: 8 }}>
                    📸 {activeModalPlatformMeta.label}后台现场回执截图：
                  </Text>
                  <img
                    src={activeModalJob.result_screenshot_data_url}
                    alt="执行回执"
                    style={{
                      width: '100%',
                      borderRadius: 10,
                      border: '1px solid rgba(148, 163, 184, 0.3)',
                    }}
                  />
                </div>
              )}

            {['queued', 'running'].includes(activeModalJob.status) && (
              <div style={{ textAlign: 'center', padding: '12px 0' }}>
                <Spin />{' '}
                <Text style={{ marginLeft: 8, color: '#cbd5e1' }}>
                  本机 AI 执行器正在全自动执行中，每 2 秒同步最新进度…
                </Text>
              </div>
            )}
          </Space>
        ) : null}
      </Modal>

      {/* 🧠 智能错峰排期预演与发射台弹窗 */}
      <Modal
        title={
          <Space size={8}>
            <span>🧠 智能错峰排期预演与发射台</span>
            <Tag color="cyan" style={{ margin: 0 }}>
              4 层防判重 · 跨游穿插 · 避凌晨
            </Tag>
          </Space>
        }
        open={staggerModalOpen}
        onCancel={() => setStaggerModalOpen(false)}
        width={920}
        footer={
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <Text style={{ fontSize: 12, color: '#94a3b8' }}>
              {staggerPreview
                ? `本次预演基准时间 ${staggerPreview.now_cst} CST · 预计入队 ${staggerPreview.approved_count} 条${staggerPreview.skipped_duplicates.length > 0 ? ` · 防重自动拦截 ${staggerPreview.skipped_duplicates.length} 条` : ''}`
                : '正在实时计算防重与黄金时段排期…'}
            </Text>
            <Space>
              <Button onClick={() => setStaggerModalOpen(false)}>先不发射</Button>
              <Button
                type="primary"
                icon={<RocketOutlined />}
                loading={batchSubmitting}
                disabled={!staggerPreview || staggerPreview.approved_count === 0 || staggerPreviewLoading}
                onClick={() => {
                  const ids = (staggerPreview?.assignments || []).map((a) => a.id);
                  void handleBatchApprove(
                    ids,
                    staggerScope === 'all_pending' ? '全工作室跨游戏待审' : `《${gameDisplayName}》待审`,
                    {
                      staggerHours: staggerHoursChoice,
                      skipDuplicateTitles: true,
                      scope: 'selected',
                    },
                  );
                }}
              >
                🚀 确认启动智能错峰排期（入队 {staggerPreview?.approved_count ?? 0} 条）
              </Button>
            </Space>
          </div>
        }
      >
        <Space direction="vertical" size={14} style={{ width: '100%' }}>
          {/* 4 步机制透明图解 */}
          <div
            style={{
              padding: '10px 14px',
              borderRadius: 10,
              background: 'rgba(15, 23, 42, 0.85)',
              border: '1px solid rgba(56, 189, 248, 0.25)',
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(185px, 1fr))',
              gap: 10,
            }}
          >
            <div>
              <div style={{ fontSize: 12, fontWeight: 700, color: '#38bdf8' }}>① 4 层零重复防线</div>
              <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>
                自动核对活跃队列、30天已发单、平台线上作品库与批内标题，撞车直接拦截
              </div>
            </div>
            <div>
              <div style={{ fontSize: 12, fontWeight: 700, color: '#a78bfa' }}>② 跨游戏轮询穿插</div>
              <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>
                同平台按 A→B→C 轮流排不同游戏，绝不连续发同一款产品被算法判营销号
              </div>
            </div>
            <div>
              <div style={{ fontSize: 12, fontWeight: 700, color: '#fbbf24' }}>③ 黄金时段自动跳凌晨</div>
              <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>
                各平台第 1 条立即发，后续每 +{staggerHoursChoice}h 放 1 条，落入 00:30–08:30 自动顺延至次日 09:00
              </div>
            </div>
            <div>
              <div style={{ fontSize: 12, fontWeight: 700, color: '#34d399' }}>④ 5 平台并行到点放行</div>
              <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>
                服务端时间门禁守护 queued 队列，到点后 Mac 执行器 5 车道并发自动上传
              </div>
            </div>
          </div>

          {/* 范围 + 错峰间隔双控条 */}
          <Row justify="space-between" align="middle" gutter={[12, 8]}>
            <Col>
              <Space wrap size={8} align="center">
                <Text style={{ fontSize: 12, color: '#cbd5e1', fontWeight: 600 }}>放量范围：</Text>
                <Segmented
                  size="small"
                  value={staggerScope}
                  onChange={(val) => {
                    const nextScope = val as 'current_game' | 'all_pending';
                    setStaggerScope(nextScope);
                    void loadStaggerPreview(nextScope, staggerHoursChoice);
                  }}
                  options={[
                    { label: `当前游戏（${gameDisplayName} · ${matrixStats.allPendingJobIds.length}）`, value: 'current_game' },
                    { label: '🌐 全工作室跨游穿插（全部待审）', value: 'all_pending' },
                  ]}
                />
              </Space>
            </Col>
            <Col>
              <Space wrap size={8} align="center">
                <Text style={{ fontSize: 12, color: '#cbd5e1', fontWeight: 600 }}>单平台错峰间隔：</Text>
                <Segmented
                  size="small"
                  value={staggerHoursChoice}
                  onChange={(val) => {
                    const nextH = Number(val) as 2 | 4 | 6;
                    setStaggerHoursChoice(nextH);
                    void loadStaggerPreview(staggerScope, nextH);
                  }}
                  options={[
                    { label: '2h（冲量）', value: 2 },
                    { label: '4h（推荐·防判重）', value: 4 },
                    { label: '6h（长尾精耕）', value: 6 },
                  ]}
                />
              </Space>
            </Col>
          </Row>

          {staggerPreviewError && (
            <Alert type="error" showIcon message="排期预演加载失败" description={staggerPreviewError} />
          )}

          {staggerPreviewLoading ? (
            <div style={{ textAlign: 'center', padding: '36px 0' }}>
              <Spin tip="正在运行 4 层防重体检 + 黄金时段排期计算…" />
            </div>
          ) : staggerPreview ? (
            <>
              {/* 分平台排期摘要条 */}
              {staggerPreview.per_platform_summary.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {staggerPreview.per_platform_summary.map((ps) => {
                    const pMeta = PUBLISHER_PLATFORM_META[ps.platform] || PUBLISHER_PLATFORM_META.wx_channels;
                    return (
                      <div
                        key={ps.platform}
                        style={{
                          padding: '6px 10px',
                          borderRadius: 8,
                          background: 'rgba(30, 41, 59, 0.72)',
                          border: `1px solid ${PLATFORM_ACCENT[ps.platform]}55`,
                          fontSize: 12,
                        }}
                      >
                        <Tag color={pMeta.tagColor} style={{ marginRight: 6 }}>
                          {pMeta.shortLabel}
                        </Tag>
                        <Text strong style={{ color: '#f8fafc' }}>{ps.count} 条</Text>
                        <Text style={{ color: '#94a3b8', marginLeft: 6, fontSize: 11 }}>
                          {ps.first_at === ps.last_at ? ps.first_at : `${ps.first_at} → ${ps.last_at}`}
                        </Text>
                        {ps.game_keys.length > 1 && (
                          <Tag color="purple" style={{ marginLeft: 6, marginRight: 0, fontSize: 10 }}>
                            {ps.game_keys.length}游穿插
                          </Tag>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* 防重拦截提醒 */}
              {staggerPreview.skipped_duplicates.length > 0 && (
                <Alert
                  type="warning"
                  showIcon
                  message={`🛡️ 4 层防重闸门已自动拦截 ${staggerPreview.skipped_duplicates.length} 条重复/已发任务（不会重复发布）`}
                  description={
                    <div style={{ maxHeight: 110, overflowY: 'auto', fontSize: 12 }}>
                      {staggerPreview.skipped_duplicates.map((d) => {
                        const pMeta =
                          PUBLISHER_PLATFORM_META[d.platform as PublisherPlatform] || PUBLISHER_PLATFORM_META.wx_channels;
                        return (
                          <div key={`${d.id}-${d.platform}`} style={{ marginBottom: 3 }}>
                            <Tag color={pMeta.tagColor} style={{ marginRight: 4 }}>{pMeta.shortLabel}</Tag>
                            <Text code>#{d.id}</Text> {d.short_title} — <Text type="secondary">{d.reason}</Text>
                          </div>
                        );
                      })}
                    </div>
                  }
                />
              )}

              {/* 逐条发射时间线表 */}
              {staggerPreview.assignments.length === 0 ? (
                <Empty
                  description={
                    staggerScope === 'current_game'
                      ? `《${gameDisplayName}》当前没有可入队的待审任务，可切换到上方「🌐 全工作室跨游穿插」查看其它游戏待审队列`
                      : '当前全工作室暂无可入队的待审任务'
                  }
                  style={{ padding: '24px 0' }}
                />
              ) : (
                <Table<StaggerPreviewAssignmentRow>
                  size="small"
                  rowKey="id"
                  pagination={{ pageSize: 10, hideOnSinglePage: true }}
                  scroll={{ y: 310 }}
                  dataSource={staggerPreview.assignments}
                  columns={[
                    {
                      title: '预计发射时间 (CST)',
                      dataIndex: 'scheduledAt',
                      width: 158,
                      render: (v: string) =>
                        v ? (
                          <Tag color="blue" icon={<ClockCircleOutlined />} style={{ margin: 0 }}>
                            {v}
                          </Tag>
                        ) : (
                          <Tag color="green" icon={<ThunderboltOutlined />} style={{ margin: 0, fontWeight: 700 }}>
                            🔥 立即发射
                          </Tag>
                        ),
                    },
                    {
                      title: '平台',
                      dataIndex: 'platform',
                      width: 92,
                      render: (p: PublisherPlatform) => {
                        const m = PUBLISHER_PLATFORM_META[p] || PUBLISHER_PLATFORM_META.wx_channels;
                        return <Tag color={m.tagColor} style={{ margin: 0 }}>{m.shortLabel}</Tag>;
                      },
                    },
                    {
                      title: '游戏',
                      dataIndex: 'game_key',
                      width: 104,
                      render: (gk: string) => {
                        const gName = ALL_GAMES.find((g) => g.gameKey === gk)?.displayName || gk;
                        return <Tag color="geekblue" style={{ margin: 0 }}>{gName}</Tag>;
                      },
                    },
                    {
                      title: '形态',
                      dataIndex: 'media_type',
                      width: 72,
                      render: (mt: PublisherMediaType) =>
                        mt === 'images' ? (
                          <Tag color="magenta" style={{ margin: 0 }}>图文</Tag>
                        ) : (
                          <Tag color="cyan" style={{ margin: 0 }}>视频</Tag>
                        ),
                    },
                    {
                      title: '作品标题',
                      dataIndex: 'short_title',
                      ellipsis: true,
                      render: (t: string, r) => (
                        <Space size={6}>
                          <Text type="secondary" style={{ fontSize: 11 }}>#{r.id}</Text>
                          <Text style={{ color: '#e2e8f0' }}>{t}</Text>
                        </Space>
                      ),
                    },
                  ]}
                />
              )}
            </>
          ) : null}
        </Space>
      </Modal>

      {/* 手动新增发片单弹窗 */}
      <Modal
        title="手动新增发片单"
        open={createOpen}
        confirmLoading={createSaving}
        onCancel={() => setCreateOpen(false)}
        onOk={() => void handleCreateManualJob()}
        width={600}
      >
        <Form form={createForm} layout="vertical">
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="platform" label="目标平台" rules={[{ required: true }]}>
                <Select
                  options={PUBLISHER_PLATFORM_ORDER.map((p) => ({
                    value: p,
                    label: PUBLISHER_PLATFORM_META[p].label,
                  }))}
                />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="creative_id" label="母片 ID（同 ID 自动归入同一行）">
                <Input placeholder="例如：biehuang_cinema_h3_workplace_v3" />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="video_url" label="1080p MP4 直链（CloudBase COS）" rules={[{ required: true }]}>
            <Input placeholder="https://...tcb.qcloud.la/publishing/review/.../xxx.mp4" />
          </Form.Item>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="short_title" label="作品标题" rules={[{ required: true }]}>
                <Input placeholder="输入吸引人的短标题" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="gift_code" label="归因口令码">
                <Input placeholder="例如：WXC03 / SONGJIANG666 / BILI04" />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="description" label="正文描述">
            <Input.TextArea rows={3} />
          </Form.Item>
          <Form.Item name="tagsText" label="#话题标签（空格分隔）">
            <Input placeholder="微信小游戏 宋江别慌张 解压小游戏" />
          </Form.Item>
          <Form.Item name="pinned_comment" label="置顶口令首评">
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
