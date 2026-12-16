/**
 * Layer 2：按母片管理 × 五平台分发与实时数据总控台（含 4 层防重一键全平台发）。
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
} from './helpers';
import type { PublishingChannelsController } from './usePublishingChannels';


const { Text, Paragraph } = Typography;

export function PieceDistributionMatrix({ ctx }: { ctx: PublishingChannelsController }) {
  const {
    overview,
    loading,
    pieceFilter,
    setPieceFilter,
    pieceSort,
    setPieceSort,
    directionFilter,
    setDirectionFilter,
    batchSubmitting,
    busyKey,
    setDrawerJobId,
    rewritingAll,
    setPreviewPiece,
    setActiveModalJobId,
    contentPieces,
    matrixStats,
    pipelineAnalytics,
    visiblePieces,
    handleScheduleSinglePlatform,
    computePiecePublishPlan,
    handlePublishAllForPiece,
    handleRewriteAllPending,
    handleOpenStaggerModal,
    handleBatchApprove,
    handleDeletePiece,
  } = ctx;

  return (
    <>
      {/* Layer 2: 世界顶级发行视角 —「按母片管理 × 四平台分发与实时数据总控台」 */}
      <Card
        size="small"
        style={{
          background: 'rgba(13, 20, 38, 0.85)',
          borderColor: 'rgba(148, 163, 184, 0.22)',
        }}
        title={
          <Space wrap size={10}>
            <span style={{ fontSize: 15, fontWeight: 700, color: '#f8fafc' }}>
              内容管线与分发记录
            </span>
            <Tag color="blue" style={{ margin: 0 }}>共 {matrixStats.totalPieces} 支母片</Tag>
            <Tag color="green" style={{ margin: 0 }}>🟢 已完成 {matrixStats.publishedSlots}</Tag>
            <Tag color="gold" style={{ margin: 0 }}>🟡 待批准 {matrixStats.pendingSlots}</Tag>
            <Tag color="default" style={{ margin: 0 }}>⚪ 未发缺口 {matrixStats.missingSlots}</Tag>
            {pipelineAnalytics.totals.warning_slots > 0 && (
              <Tag color="warning" style={{ margin: 0, fontWeight: 700 }}>
                ⚠️ 可见性异常 {pipelineAnalytics.totals.warning_slots}
              </Tag>
            )}
          </Space>
        }
        extra={
          <Space wrap size={8}>
            <Tooltip title="按各平台规范重写待审标题、正文与首评">
              <Button
                size="small"
                icon={<ThunderboltOutlined />}
                loading={rewritingAll}
                disabled={matrixStats.allPendingJobIds.length === 0}
                onClick={() => void handleRewriteAllPending()}
              >
                优化待审文案
              </Button>
            </Tooltip>
            <Tooltip title="预览跨游戏与跨平台的错峰排期时间表，确认后批量入队">
              <Button
                size="small"
                type="primary"
                icon={<RocketOutlined />}
                loading={batchSubmitting}
                disabled={!overview?.runner_online}
                onClick={handleOpenStaggerModal}
                style={
                  !overview?.runner_online
                    ? {
                        background: 'rgba(148, 163, 184, 0.16)',
                        borderColor: 'rgba(148, 163, 184, 0.3)',
                        color: '#94a3b8',
                      }
                    : undefined
                }
              >
                错峰排期预演 ({matrixStats.allPendingJobIds.length})
              </Button>
            </Tooltip>
            <Tooltip title="立即把全部待审任务放进并行队列，不做 4h 错峰间隔（适合少量测试）">
              <Button
                size="small"
                loading={batchSubmitting}
                disabled={!overview?.runner_online || matrixStats.allPendingJobIds.length === 0}
                onClick={() => void handleBatchApprove(matrixStats.allPendingJobIds, '全部待审')}
              >
                ⚡ 立即全发
              </Button>
            </Tooltip>
          </Space>
        }
      >
        <Space direction="vertical" size={14} style={{ width: '100%' }}>
          <Row justify="space-between" align="middle" gutter={[12, 8]}>
            <Col>
              <Space wrap size={8}>
                <Segmented
                  value={pieceFilter}
                  onChange={(v) => setPieceFilter(v as typeof pieceFilter)}
                  options={[
                    { label: `全部片子 (${contentPieces.length})`, value: 'all' },
                    { label: '🟡 有待批准', value: 'pending' },
                    { label: '⚪ 有未发缺口', value: 'missing' },
                    { label: '🟢 已发布', value: 'published' },
                    ...(pipelineAnalytics.totals.warning_slots > 0
                      ? [{ label: `⚠️ 异常可见 (${pipelineAnalytics.totals.warning_slots})`, value: 'warning' }]
                      : []),
                  ]}
                />
                {directionFilter && (
                  <Tag
                    closable
                    color="cyan"
                    onClose={() => setDirectionFilter(null)}
                    style={{ margin: 0, padding: '3px 8px', fontSize: 12 }}
                  >
                    方向：
                    {pipelineAnalytics.directionInsights.find((d) => d.direction_key === directionFilter)?.label ||
                      directionFilter}
                  </Tag>
                )}
              </Space>
            </Col>
            <Col>
              <Space wrap size={8} align="center">
                <Text style={{ fontSize: 12, color: '#94a3b8' }}>排序：</Text>
                <Segmented
                  size="small"
                  value={pieceSort}
                  onChange={(v) => setPieceSort(v as typeof pieceSort)}
                  options={[
                    { label: '综合效果', value: 'effect' },
                    { label: '播放最高', value: 'plays' },
                    { label: '互动率', value: 'engagement' },
                    { label: '最新更新', value: 'default' },
                  ]}
                />
              </Space>
            </Col>
          </Row>

          {visiblePieces.length === 0 ? (
            <Empty description="当前筛选下暂无内容母片" style={{ padding: '32px 0' }} />
          ) : (
            <Space direction="vertical" size={12} style={{ width: '100%' }}>
              {visiblePieces.map((piece) => {
                const plan = computePiecePublishPlan(piece);
                const doneCnt = plan.publishedPlats.length;
                const totalApp = plan.totalApp;
                const perf = pipelineAnalytics.piecePerfByKey[piece.piece_key];
                const tierMeta =
                  perf && perf.tracked_count > 0 && (perf.tier === 'S' || perf.tier === 'A' || perf.tier === 'B')
                    ? TIER_BADGE[perf.tier]
                    : null;
                const bestPlatMeta = perf?.best_platform ? PUBLISHER_PLATFORM_META[perf.best_platform] : null;
                const bestPlatAccent = perf?.best_platform ? PLATFORM_ACCENT[perf.best_platform] : '#94a3b8';
                const hasWarn = (perf?.warnings.length || 0) > 0;
                const uaReuse = evaluateContentUaSuitability(perf, piece.creative_status);

                return (
                  <div
                    key={piece.piece_key}
                    style={{
                      padding: 14,
                      borderRadius: 14,
                      background: 'linear-gradient(155deg, rgba(20, 30, 52, 0.94), rgba(12, 18, 34, 0.96))',
                      border: `1px solid ${hasWarn ? 'rgba(251, 191, 36, 0.42)' : 'rgba(148, 163, 184, 0.22)'}`,
                    }}
                  >
                    <Row gutter={[14, 14]} align="middle">
                      {/* 1. 左侧缩略图（点一下弹高清播放器/4图预览 + 右上角表现分层徽章） */}
                      <Col xs={24} sm={5} lg={3}>
                        <div
                          onClick={() => setPreviewPiece(piece)}
                          style={{
                            position: 'relative',
                            width: '100%',
                            maxWidth: 112,
                            aspectRatio: '3 / 4',
                            borderRadius: 10,
                            overflow: 'hidden',
                            background: '#050814',
                            border: '1px solid rgba(148, 163, 184, 0.25)',
                            cursor: 'pointer',
                            margin: '0 auto',
                          }}
                        >
                          {piece.cover_url ? (
                            <img
                              src={piece.cover_url}
                              alt={piece.title}
                              style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                            />
                          ) : piece.video_url ? (
                            <video
                              src={piece.video_url}
                              preload="metadata"
                              muted
                              style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                            />
                          ) : null}
                          <div
                            style={{
                              position: 'absolute',
                              inset: 0,
                              background: 'linear-gradient(to top, rgba(0,0,0,0.75) 0%, rgba(0,0,0,0.08) 50%)',
                              display: 'flex',
                              flexDirection: 'column',
                              justifyContent: 'space-between',
                              padding: 6,
                            }}
                          >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 4 }}>
                              <span
                                style={{
                                  fontSize: 10,
                                  fontWeight: 700,
                                  padding: '1px 5px',
                                  borderRadius: 5,
                                  background: piece.media_type === 'images' ? 'rgba(244,114,182,0.92)' : 'rgba(56,189,248,0.92)',
                                  color: '#09101f',
                                }}
                              >
                                {piece.media_type === 'images' ? `🖼️${piece.image_urls.length || 4}图` : '🎬1080p'}
                              </span>
                              {tierMeta && (
                                <span
                                  style={{
                                    fontSize: 9,
                                    fontWeight: 800,
                                    padding: '1px 5px',
                                    borderRadius: 5,
                                    background: tierMeta.bg,
                                    color: tierMeta.color,
                                  }}
                                >
                                  {tierMeta.label}
                                </span>
                              )}
                            </div>
                            <span
                              style={{
                                alignSelf: 'center',
                                fontSize: 11,
                                fontWeight: 600,
                                color: '#f8fafc',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 3,
                              }}
                            >
                              {piece.media_type === 'images' ? <PictureOutlined /> : <PlayCircleOutlined />} 预览
                            </span>
                          </div>
                        </div>
                      </Col>

                      {/* 2. 中左：母片信息 + 题材方向标签 + 跨平台汇总表现条 */}
                      <Col xs={24} sm={19} lg={6}>
                        <Space direction="vertical" size={6} style={{ width: '100%' }}>
                          <Space wrap size={5}>
                            {perf && (
                              <span
                                style={{
                                  fontSize: 11,
                                  fontWeight: 700,
                                  padding: '1px 7px',
                                  borderRadius: 6,
                                  background: `${perf.direction_color}22`,
                                  border: `1px solid ${perf.direction_color}66`,
                                  color: perf.direction_color,
                                }}
                              >
                                {perf.direction_label}
                              </span>
                            )}
                            {piece.creative_status === 'winning' && (
                              <Tag color="gold" style={{ margin: 0, fontWeight: 700, fontSize: 11 }}>
                                🏆 主推赢家
                              </Tag>
                            )}
                            <Tag
                              color={doneCnt === totalApp ? 'success' : doneCnt > 0 ? 'processing' : 'default'}
                              style={{ margin: 0, fontSize: 11 }}
                            >
                              已分发 {doneCnt}/{totalApp}
                            </Tag>
                            <Tooltip title={uaReuse.tooltip}>
                              <Tag
                                color={
                                  uaReuse.level === 'ua_ready'
                                    ? 'purple'
                                    : uaReuse.level === 'creator_ready'
                                      ? 'cyan'
                                      : 'default'
                                }
                                style={{ margin: 0, fontSize: 11, cursor: 'help' }}
                              >
                                {uaReuse.label}
                              </Tag>
                            </Tooltip>
                            {bestPlatMeta && (
                              <span
                                style={{
                                  fontSize: 11,
                                  fontWeight: 700,
                                  color: bestPlatAccent,
                                  padding: '1px 6px',
                                  borderRadius: 6,
                                  background: 'rgba(15, 23, 42, 0.8)',
                                  border: `1px solid ${bestPlatAccent}44`,
                                }}
                              >
                                👑 {bestPlatMeta.shortLabel}最爆
                              </span>
                            )}
                          </Space>

                          <div
                            style={{
                              fontSize: 14,
                              fontWeight: 700,
                              color: '#f8fafc',
                              lineHeight: 1.38,
                            }}
                          >
                            {piece.title}
                          </div>

                          {piece.summary && (
                            <Paragraph
                              style={{ margin: 0, fontSize: 11, color: '#94a3b8' }}
                              ellipsis={{ rows: 1 }}
                            >
                              {piece.summary}
                            </Paragraph>
                          )}

                          {/* 跨平台汇总数据条（只要有真实回流播放或口令归因就展示，零估算） */}
                          {perf && (perf.tracked_count > 0 || perf.total_attributed_users > 0) ? (
                            <div
                              style={{
                                padding: '7px 9px',
                                borderRadius: 9,
                                background: 'rgba(9, 14, 28, 0.78)',
                                border: '1px solid rgba(148, 163, 184, 0.16)',
                                fontVariantNumeric: 'tabular-nums',
                              }}
                            >
                              <div
                                style={{
                                  display: 'flex',
                                  justifyContent: 'space-between',
                                  alignItems: 'center',
                                  gap: 6,
                                  flexWrap: 'wrap',
                                  fontSize: 11,
                                }}
                              >
                                <span style={{ color: '#cbd5e1' }}>
                                  合计 <strong style={{ color: '#f8fafc', fontSize: 13 }}>{fmtMetricCount(perf.total_plays)}</strong> 播
                                  {perf.engagement_rate !== null && (
                                    <span style={{ color: '#38bdf8', marginLeft: 6, fontWeight: 600 }}>
                                      互动 {fmtMetricPct(perf.engagement_rate)}
                                    </span>
                                  )}
                                </span>
                                {perf.total_attributed_users > 0 && (
                                  <span style={{ color: '#34d399', fontWeight: 700 }}>
                                    🎮 引流 +{perf.total_attributed_users}人
                                  </span>
                                )}
                              </div>

                              {/* 4 色平台播放占比堆叠条 */}
                              {perf.platform_play_shares.length > 0 && (
                                <Tooltip
                                  title={perf.platform_play_shares
                                    .map(
                                      (s) =>
                                        `${PUBLISHER_PLATFORM_META[s.platform].shortLabel} ${fmtMetricCount(s.plays)} (${Math.round(s.pct)}%)`,
                                    )
                                    .join(' · ')}
                                >
                                  <div
                                    style={{
                                      marginTop: 5,
                                      height: 5,
                                      borderRadius: 999,
                                      overflow: 'hidden',
                                      display: 'flex',
                                      gap: 1,
                                      background: 'rgba(148, 163, 184, 0.15)',
                                    }}
                                  >
                                    {perf.platform_play_shares.map((s) => (
                                      <div
                                        key={s.platform}
                                        style={{
                                          width: `${Math.max(4, Math.min(100, Math.round(s.pct)))}%`,
                                          background: PLATFORM_ACCENT[s.platform],
                                          height: '100%',
                                        }}
                                      />
                                    ))}
                                  </div>
                                </Tooltip>
                              )}

                              <div
                                style={{
                                  marginTop: 5,
                                  fontSize: 10,
                                  color: '#94a3b8',
                                  display: 'flex',
                                  gap: 8,
                                  flexWrap: 'wrap',
                                }}
                              >
                                <span>👍 {fmtMetricCount(perf.total_likes)}</span>
                                <span>💬 {fmtMetricCount(perf.total_comments)}</span>
                                <span>⭐ {fmtMetricCount(perf.total_favs)}</span>
                                <span>↗ {fmtMetricCount(perf.total_shares)}</span>
                              </div>
                            </div>
                          ) : doneCnt > 0 ? (
                            <div
                              style={{
                                fontSize: 11,
                                color: '#94a3b8',
                                padding: '4px 8px',
                                borderRadius: 7,
                                background: 'rgba(15, 23, 42, 0.6)',
                                border: '1px dashed rgba(148, 163, 184, 0.22)',
                              }}
                            >
                              ⏳ 已发 {doneCnt} 平台，等待 10 分钟定时回流播放数据
                            </div>
                          ) : (
                            <Text style={{ fontSize: 11, color: '#64748b', fontFamily: 'monospace' }}>
                              {piece.creative_id}
                            </Text>
                          )}
                        </Space>
                      </Col>

                      {/* 3. 中右：四平台分发与实时数据卡格子（每格直接展示本篇在该平台的真实数据！） */}
                      <Col xs={24} lg={12}>
                        <Row gutter={[8, 8]}>
                          {PUBLISHER_PLATFORM_ORDER.map((plat) => {
                            const meta = PUBLISHER_PLATFORM_META[plat];
                            const accent = PLATFORM_ACCENT[plat];
                            const applicable = piece.applicable_platforms.includes(plat);
                            const job = piece.jobs_by_platform[plat];
                            const platPerf = perf?.platforms[plat];
                            const isBestOnPiece =
                              Boolean(perf?.best_platform) && perf?.best_platform === plat && (platPerf?.plays || 0) > 0;
                            const isCreating = busyKey === `${piece.piece_key}::${plat}`;

                            if (!applicable) {
                              return (
                                <Col xs={12} sm={6} key={plat}>
                                  <div
                                    style={{
                                      padding: '10px 8px',
                                      borderRadius: 10,
                                      background: 'rgba(15, 23, 42, 0.36)',
                                      border: '1px dashed rgba(100, 116, 139, 0.24)',
                                      textAlign: 'center',
                                      minHeight: 112,
                                      display: 'flex',
                                      flexDirection: 'column',
                                      justifyContent: 'center',
                                      gap: 4,
                                      opacity: 0.52,
                                    }}
                                  >
                                    <span style={{ fontSize: 11, fontWeight: 600, color: '#94a3b8' }}>
                                      {meta.shortLabel}
                                    </span>
                                    <span style={{ fontSize: 11, color: '#64748b' }}>仅图文不适用</span>
                                  </div>
                                </Col>
                              );
                            }

                            // 尚未排期 -> 可点击「+ 排入」
                            if (!job) {
                              return (
                                <Col xs={12} sm={6} key={plat}>
                                  <Tooltip title={`点击自动生成 ${meta.label} 专属标题、文案与口令码并排入队列`}>
                                    <button
                                      type="button"
                                      disabled={isCreating}
                                      onClick={() => void handleScheduleSinglePlatform(piece, plat)}
                                      style={{
                                        width: '100%',
                                        minHeight: 112,
                                        padding: '10px 8px',
                                        borderRadius: 10,
                                        background: 'rgba(15, 23, 42, 0.52)',
                                        border: '1px dashed rgba(148, 163, 184, 0.34)',
                                        cursor: isCreating ? 'wait' : 'pointer',
                                        display: 'flex',
                                        flexDirection: 'column',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        gap: 6,
                                        color: '#cbd5e1',
                                      }}
                                    >
                                      <span style={{ fontSize: 12, fontWeight: 700, color: accent }}>
                                        {meta.shortLabel}
                                      </span>
                                      <span style={{ fontSize: 11, color: '#94a3b8' }}>
                                        {isCreating ? '生成中…' : '⚪ 未排期'}
                                      </span>
                                      <span
                                        style={{
                                          fontSize: 11,
                                          fontWeight: 600,
                                          color: '#38bdf8',
                                        }}
                                      >
                                        + 一键排入
                                      </span>
                                    </button>
                                  </Tooltip>
                                </Col>
                              );
                            }

                            const isDone = job.status === 'succeeded';
                            const isRunning = ['queued', 'running', 'awaiting_scan'].includes(job.status);
                            const isFailed = job.status === 'failed';
                            const isPending = job.status === 'pending_review';
                            const hasLiveMetrics = Boolean(platPerf?.has_metrics);
                            const hasPlatWarn = Boolean(platPerf?.visibility_warning);

                            // Case A: 已发表且已匹配到真实回流数据 -> 顶级数据指标卡！
                            if (isDone && hasLiveMetrics && platPerf) {
                              const unitLabel = plat === 'xiaohongshu' ? '阅读' : '播放';
                              const tooltipLines = [
                                `${meta.label} · 作品「${platPerf.matched_post?.title || job.short_title}」`,
                                `${unitLabel} ${platPerf.plays.toLocaleString()} · 赞 ${platPerf.likes} · 评 ${platPerf.comments} · 藏 ${platPerf.favs} · 转 ${platPerf.shares}`,
                                `综合互动率 ${fmtMetricPct(platPerf.engagement_rate)} · 传播率 ${fmtMetricPct(platPerf.viral_rate)}`,
                                ...(platPerf.attributed_users > 0 ? [`口令归因进游：+${platPerf.attributed_users} 人`] : []),
                                ...(hasPlatWarn ? [`⚠️ 异常提示：${platPerf.visibility_warning}`] : []),
                                '点击展开右侧单平台复盘与文案抽屉',
                              ].join('\n');

                              const cardSideBorder = `1px solid ${
                                hasPlatWarn
                                  ? 'rgba(251, 191, 36, 0.65)'
                                  : isBestOnPiece
                                    ? 'rgba(52, 211, 153, 0.65)'
                                    : 'rgba(52, 211, 153, 0.36)'
                              }`;

                              return (
                                <Col xs={12} sm={6} key={plat}>
                                  <Tooltip title={<span style={{ whiteSpace: 'pre-line', fontSize: 12 }}>{tooltipLines}</span>}>
                                    <button
                                      type="button"
                                      onClick={() => setDrawerJobId(job.id)}
                                      style={{
                                        width: '100%',
                                        minHeight: 112,
                                        padding: '9px 10px',
                                        borderRadius: 10,
                                        background: hasPlatWarn
                                          ? 'linear-gradient(155deg, rgba(120, 53, 15, 0.34), rgba(18, 22, 38, 0.95))'
                                          : isBestOnPiece
                                            ? 'linear-gradient(155deg, rgba(16, 185, 129, 0.2), rgba(15, 23, 42, 0.96))'
                                            : 'linear-gradient(155deg, rgba(22, 34, 58, 0.92), rgba(12, 19, 36, 0.96))',
                                        borderTop: `2.5px solid ${hasPlatWarn ? '#f59e0b' : accent}`,
                                        borderRight: cardSideBorder,
                                        borderBottom: cardSideBorder,
                                        borderLeft: cardSideBorder,
                                        cursor: 'pointer',
                                        display: 'flex',
                                        flexDirection: 'column',
                                        justifyContent: 'space-between',
                                        gap: 4,
                                        textAlign: 'left',
                                        fontVariantNumeric: 'tabular-nums',
                                      }}
                                    >
                                      {/* 顶行：平台名 + 冠标/异常/已发态 */}
                                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%', gap: 4 }}>
                                        <span style={{ fontSize: 11, fontWeight: 700, color: accent }}>
                                          {meta.shortLabel}
                                        </span>
                                        {hasPlatWarn ? (
                                          <span
                                            style={{
                                              fontSize: 10,
                                              fontWeight: 800,
                                              color: '#fcd34d',
                                              background: 'rgba(245, 158, 11, 0.24)',
                                              padding: '0 5px',
                                              borderRadius: 4,
                                            }}
                                          >
                                            ⚠️ 受限
                                          </span>
                                        ) : isBestOnPiece ? (
                                          <span
                                            style={{
                                              fontSize: 10,
                                              fontWeight: 800,
                                              color: '#fde68a',
                                              background: 'rgba(245, 158, 11, 0.22)',
                                              padding: '0 5px',
                                              borderRadius: 4,
                                            }}
                                          >
                                            👑 最爆
                                          </span>
                                        ) : (
                                          <span style={{ fontSize: 10, fontWeight: 600, color: '#34d399' }}>● 已发</span>
                                        )}
                                      </div>

                                      {/* 中行：核心播放/阅读大数字 + 互动率 */}
                                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', width: '100%', gap: 4 }}>
                                        <div style={{ display: 'flex', alignItems: 'baseline', gap: 3 }}>
                                          <span style={{ fontSize: 19, fontWeight: 800, color: '#f8fafc', lineHeight: 1.05 }}>
                                            {fmtMetricCount(platPerf.plays)}
                                          </span>
                                          <span style={{ fontSize: 10, color: '#94a3b8' }}>
                                            {plat === 'xiaohongshu' ? '看' : '播'}
                                          </span>
                                        </div>
                                        <span
                                          style={{
                                            fontSize: 10,
                                            fontWeight: 700,
                                            color:
                                              platPerf.engagement_rate !== null && platPerf.engagement_rate >= 0.04
                                                ? '#34d399'
                                                : '#94a3b8',
                                            background: 'rgba(15, 23, 42, 0.8)',
                                            padding: '1px 5px',
                                            borderRadius: 5,
                                          }}
                                        >
                                          互动 {fmtMetricPct(platPerf.engagement_rate)}
                                        </span>
                                      </div>

                                      {/* 异常警告条 或 互动微指标行 */}
                                      {hasPlatWarn ? (
                                        <div
                                          style={{
                                            fontSize: 10,
                                            fontWeight: 700,
                                            color: '#fde68a',
                                            whiteSpace: 'nowrap',
                                            overflow: 'hidden',
                                            textOverflow: 'ellipsis',
                                            width: '100%',
                                          }}
                                        >
                                          ⚠️ {platPerf.visibility_warning}
                                        </div>
                                      ) : (
                                        <div
                                          style={{
                                            fontSize: 10,
                                            color: '#cbd5e1',
                                            display: 'flex',
                                            justifyContent: 'space-between',
                                            alignItems: 'center',
                                            width: '100%',
                                            gap: 3,
                                          }}
                                        >
                                          <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                            👍{fmtMetricCount(platPerf.likes)} · 💬{fmtMetricCount(platPerf.comments)} · ⭐{fmtMetricCount(platPerf.favs)}
                                          </span>
                                          {platPerf.attributed_users > 0 && (
                                            <span style={{ color: '#34d399', fontWeight: 800, flexShrink: 0 }}>
                                              +{platPerf.attributed_users}
                                            </span>
                                          )}
                                        </div>
                                      )}
                                    </button>
                                  </Tooltip>
                                </Col>
                              );
                            }

                            // Case B: 其他状态（待批准 / 上传中 / 失败 / 已发但平台未查到 / 已发待回流）-> 等高清晰交互格
                            const isMissingOnPlatform = Boolean(isDone && platPerf?.missing_on_platform);
                            const tileBg = isMissingOnPlatform
                              ? 'rgba(245, 158, 11, 0.18)'
                              : isDone
                                ? 'rgba(16, 185, 129, 0.14)'
                                : isRunning
                                  ? 'rgba(56, 189, 248, 0.16)'
                                  : isFailed
                                    ? 'rgba(239, 68, 68, 0.16)'
                                    : isPending
                                      ? 'rgba(245, 158, 11, 0.15)'
                                      : 'rgba(100, 116, 139, 0.14)';
                            const tileBorder = isMissingOnPlatform
                              ? 'rgba(251, 191, 36, 0.68)'
                              : isDone
                                ? 'rgba(52, 211, 153, 0.48)'
                                : isRunning
                                  ? 'rgba(56, 189, 248, 0.5)'
                                  : isFailed
                                    ? 'rgba(248, 113, 113, 0.55)'
                                    : isPending
                                      ? 'rgba(251, 191, 36, 0.48)'
                                      : 'rgba(148, 163, 184, 0.3)';
                            const statusText = isMissingOnPlatform
                              ? '⚠️ 平台未查到'
                              : isDone
                                ? job.publish_mode === 'draft'
                                  ? '🟢 已存草稿'
                                  : '🟢 已发表'
                                : job.status === 'awaiting_scan'
                                  ? '📱 待扫码'
                                  : isRunning
                                    ? '🔵 上传中…'
                                    : isFailed
                                      ? '🔴 失败·重试'
                                      : isPending
                                        ? '🟡 待批准'
                                        : JOB_STATUS_META[job.status]?.label || job.status;
                            const statusColor = isMissingOnPlatform
                              ? '#fcd34d'
                              : isDone
                                ? '#34d399'
                                : isRunning
                                  ? '#38bdf8'
                                  : isFailed
                                    ? '#f87171'
                                    : '#fbbf24';

                            return (
                              <Col xs={12} sm={6} key={plat}>
                                <Tooltip
                                  title={
                                    isFailed
                                      ? `失败原因：${job.error_message || job.step_text}`
                                      : isMissingOnPlatform
                                        ? `单号 #${job.id} · 已在${meta.shortLabel}后台完成多轮同步，但作品管理库未查到此视频（疑似未发布成功或被吞稿），点击打开抽屉核查并一键重发`
                                        : isDone
                                          ? `单号 #${job.id} · 已发布，等待下一轮 10 分钟数据回流（可点击同步账号立刻拉取）`
                                          : `单号 #${job.id} · 点击查看/编辑文案或查看回执`
                                  }
                                >
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (isRunning) setActiveModalJobId(job.id);
                                      else setDrawerJobId(job.id);
                                    }}
                                    style={{
                                      width: '100%',
                                      minHeight: 112,
                                      padding: '9px 8px',
                                      borderRadius: 10,
                                      background: tileBg,
                                      borderTop: `2.5px solid ${isMissingOnPlatform ? '#f59e0b' : accent}`,
                                      borderRight: `1px solid ${tileBorder}`,
                                      borderBottom: `1px solid ${tileBorder}`,
                                      borderLeft: `1px solid ${tileBorder}`,
                                      cursor: 'pointer',
                                      display: 'flex',
                                      flexDirection: 'column',
                                      alignItems: 'center',
                                      justifyContent: 'center',
                                      gap: 5,
                                      textAlign: 'center',
                                    }}
                                  >
                                    <span style={{ fontSize: 12, fontWeight: 700, color: accent }}>
                                      {meta.shortLabel}
                                    </span>
                                    <span style={{ fontSize: 12, fontWeight: 700, color: statusColor }}>
                                      {statusText}
                                    </span>
                                    <span style={{ fontSize: 11, color: isMissingOnPlatform ? '#fde68a' : '#94a3b8' }}>
                                      {isMissingOnPlatform
                                        ? '未入库 · 点此重发'
                                        : isDone
                                          ? '⏳ 数据待回流'
                                          : job.gift_code
                                            ? `码 ${job.gift_code}`
                                            : `#${job.id}`}
                                    </span>
                                  </button>
                                </Tooltip>
                              </Col>
                            );
                          })}
                        </Row>
                      </Col>

                      {/* 4. 远右侧：整支母片的一键全平台发（内置 4 层防重保护） */}
                      <Col xs={24} lg={3} style={{ textAlign: 'right' }}>
                        <Space direction="vertical" size={8} style={{ width: '100%' }}>
                          {plan.publishablePlats.length > 0 ? (() => {
                            const toSendNames = plan.publishablePlats
                              .map((p) => PUBLISHER_PLATFORM_META[p].shortLabel)
                              .join('、');
                            const skippedPubNames = plan.publishedPlats
                              .map((p) => PUBLISHER_PLATFORM_META[p].shortLabel)
                              .join('、');
                            const skippedActNames = plan.activePlats
                              .map((p) => PUBLISHER_PLATFORM_META[p].shortLabel)
                              .join('、');
                            const tooltipLines = [
                              !overview?.runner_online
                                ? '⚠️ 本机 Runner 未在线，请先启动执行器'
                                : `🚀 本次将一键并行派发 ${plan.publishablePlats.length} 平台：${toSendNames}`,
                              ...(plan.missingPlats.length > 0
                                ? [`✨ 其中 ${plan.missingPlats.length} 个未排期平台自动生成 S 级原生文案并直发`]
                                : []),
                              ...(plan.failedPlats.length > 0
                                ? [`🔁 自动重试 ${plan.failedPlats.length} 个失败平台`]
                                : []),
                              ...(plan.publishedPlats.length > 0
                                ? [`🛡️ 防重保护：自动跳过已发平台（${skippedPubNames}），绝不重复发布`]
                                : ['🛡️ 服务端 4 层防重保护（含官方作品库实查），绝不重复发布']),
                              ...(plan.activePlats.length > 0
                                ? [`⏳ 自动跳过进行中平台（${skippedActNames}）`]
                                : []),
                            ].join('\n');
                            const isFullyFresh = plan.publishedPlats.length === 0 && plan.activePlats.length === 0;
                            return (
                              <Tooltip title={<span style={{ whiteSpace: 'pre-line', fontSize: 12 }}>{tooltipLines}</span>}>
                                <Button
                                  size="small"
                                  type="primary"
                                  block
                                  icon={<RocketOutlined />}
                                  loading={busyKey === `publish_all_${piece.piece_key}`}
                                  disabled={!overview?.runner_online}
                                  onClick={() => void handlePublishAllForPiece(piece)}
                                  style={
                                    !overview?.runner_online
                                      ? {
                                          background: 'rgba(148, 163, 184, 0.16)',
                                          borderColor: 'rgba(148, 163, 184, 0.3)',
                                          color: '#94a3b8',
                                        }
                                      : {
                                          background: 'linear-gradient(135deg, #2563eb 0%, #4f46e5 100%)',
                                          borderColor: '#60a5fa',
                                          fontWeight: 700,
                                        }
                                  }
                                >
                                  {isFullyFresh
                                    ? `一键全平台发 (${plan.publishablePlats.length})`
                                    : `一键补发余 ${plan.publishablePlats.length} 平台`}
                                </Button>
                              </Tooltip>
                            );
                          })() : plan.activePlats.length > 0 ? (
                            <Tooltip
                              title={`正在自动分发：${plan.activePlats.map((p) => PUBLISHER_PLATFORM_META[p].shortLabel).join('、')}${
                                plan.publishedPlats.length > 0
                                  ? `；已发 ${plan.publishedPlats.length} 平台已受防重保护`
                                  : ''
                              }`}
                            >
                              <Tag color="processing" style={{ margin: 0, textAlign: 'center', padding: '4px 8px', width: '100%' }}>
                                ⏳ 分发中 ({plan.activePlats.length}平台)
                              </Tag>
                            </Tooltip>
                          ) : (
                            <Tooltip title="全适用平台均已正式发表，防重保护已锁定，不会重复发布">
                              <Tag color="success" style={{ margin: 0, textAlign: 'center', padding: '4px 8px', width: '100%' }}>
                                🛡️ 全平台已发 ({doneCnt}/{totalApp})
                              </Tag>
                            </Tooltip>
                          )}
                          {plan.publishedPlats.length > 0 && plan.publishablePlats.length > 0 && (
                            <div style={{ fontSize: 10, color: '#34d399', textAlign: 'center', lineHeight: 1.3 }}>
                              🛡️ 已发 {plan.publishedPlats.length} 平台自动跳过
                            </div>
                          )}
                          {piece.active_job_ids.length > 0 ? (
                            <Tooltip title="该内容有正在执行或等待扫码的平台任务，请先中止后再删除">
                              <Button size="small" block danger disabled icon={<DeleteOutlined />}>
                                删除内容
                              </Button>
                            </Tooltip>
                          ) : (
                            <Popconfirm
                              title="确认彻底删除该条内容？"
                              description={
                                doneCnt > 0
                                  ? `将移除素材登记与全部 ${piece.all_job_ids.length} 条平台任务。注意：其中 ${doneCnt} 个平台已发布，删除仅清理 GameOS 管线记录，不会撤回平台已发作品。`
                                  : `审核不通过可直接删除，将同步移除素材登记与关联的 ${piece.all_job_ids.length} 条平台任务。`
                              }
                              okText="确认删除"
                              cancelText="取消"
                              okButtonProps={{ danger: true }}
                              onConfirm={() => void handleDeletePiece(piece)}
                            >
                              <Button
                                size="small"
                                block
                                danger
                                icon={<DeleteOutlined />}
                                loading={busyKey === `delete_piece_${piece.piece_key}`}
                              >
                                删除内容
                              </Button>
                            </Popconfirm>
                          )}
                        </Space>
                      </Col>
                    </Row>
                  </div>
                );
              })}
            </Space>
          )}
        </Space>
      </Card>
    </>
  );
}
