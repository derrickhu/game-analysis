/**
 * Layer 1：顶部五平台 AI 账号连通控制台 + 会话健康预检雷达 + 紧凑/展开双视图。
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

export function ChannelAccountsConsole({ ctx }: { ctx: PublishingChannelsController }) {
  const {
    gameKey,
    onSelectGame,
    onOpenQueue,
    overview,
    loading,
    accountsExpanded,
    setAccountsExpanded,
    setCreateOpen,
    createForm,
    gameDisplayName,
    loadOverview,
    accountByPlatform,
    handleTriggerAccountAction,
  } = ctx;

  return (
    <>
      {/* Layer 1: 顶部四平台 AI 账号连通控制台 */}
      <Card
        size="small"
        style={{
          background: 'linear-gradient(145deg, rgba(15, 23, 42, 0.90), rgba(22, 32, 56, 0.88))',
          borderColor: overview?.runner_online ? 'rgba(56, 189, 248, 0.35)' : 'rgba(248, 113, 113, 0.5)',
        }}
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Row justify="space-between" align="middle" gutter={[12, 8]}>
            <Col xs={24} lg={17}>
              <Space wrap size={10}>
                <Tag color="geekblue" icon={<RocketOutlined />} style={{ fontSize: 12, padding: '2px 10px' }}>
                  内容管线 · {gameDisplayName}
                </Tag>
                {onSelectGame && (
                  <Space size={4} wrap>
                    {[
                      { key: 'biehuang', label: '宋江别慌张' },
                      { key: 'songjiang', label: '营救宋江' },
                      { key: 'blackrosa', label: '墨字防线' },
                      { key: 'jiancai', label: '扫荡菜场' },
                      { key: 'huahua', label: '花花妙屋' },
                      { key: 'hotpot', label: '别捞水果' },
                      { key: 'petTower', label: '灵宠消消塔' },
                      { key: 'dresssort', label: '一裙又一裙' },
                    ].map((g) => (
                      <Button
                        key={g.key}
                        size="small"
                        type={gameKey === g.key ? 'primary' : 'default'}
                        ghost={gameKey !== g.key}
                        onClick={() => onSelectGame(g.key)}
                        style={{
                          fontSize: 12,
                          borderRadius: 999,
                          paddingInline: 10,
                          borderColor: gameKey === g.key ? undefined : 'rgba(148, 163, 184, 0.35)',
                          color: gameKey === g.key ? undefined : '#cbd5e1',
                        }}
                      >
                        {g.label}
                      </Button>
                    ))}
                    <Select
                      size="small"
                      value={gameKey}
                      onChange={(v) => onSelectGame(v)}
                      style={{ width: 132 }}
                      options={ALL_GAMES.map((g) => ({ value: g.gameKey, label: g.displayName }))}
                    />
                  </Space>
                )}
                {overview?.runner_online ? (
                  <Badge
                    status="success"
                    text={
                      <Text strong style={{ color: '#34d399', fontSize: 12 }}>
                        执行器在线
                      </Text>
                    }
                  />
                ) : (
                  <Badge
                    status="error"
                    text={<Text type="danger">执行器离线</Text>}
                  />
                )}
              </Space>
            </Col>
            <Col xs={24} lg={7} style={{ textAlign: 'right' }}>
              <Space wrap>
                {onOpenQueue && (() => {
                  const allPubJobs = (overview?.jobs || []).filter((j) => j.action === 'publish_video');
                  const qCnt = allPubJobs.filter((j) => ['queued', 'running', 'awaiting_scan'].includes(j.status)).length;
                  const fCnt = allPubJobs.filter((j) => j.status === 'failed').length;
                  return (
                    <Button
                      size="small"
                      type={fCnt > 0 ? 'primary' : 'default'}
                      danger={fCnt > 0}
                      icon={<ClockCircleOutlined />}
                      onClick={onOpenQueue}
                    >
                      发布队列 ({qCnt}{fCnt > 0 ? ` · 失败${fCnt}` : ''})
                    </Button>
                  );
                })()}
                <Button
                  size="small"
                  onClick={() => setAccountsExpanded((v) => !v)}
                >
                  {accountsExpanded ? '收起账号卡片' : '管理传播账号'}
                </Button>
                <Button
                  size="small"
                  icon={<PlusOutlined />}
                  onClick={() => {
                    createForm.setFieldsValue({
                      platform: 'wx_channels',
                      publish_mode: 'draft',
                      mount_minigame_name: gameDisplayName,
                    });
                    setCreateOpen(true);
                  }}
                >
                  手动加片
                </Button>
                <Button size="small" icon={<ReloadOutlined />} loading={loading} onClick={() => void loadOverview()}>
                  刷新
                </Button>
              </Space>
            </Col>
          </Row>

          {/* 发片前会话健康预检雷达：凡有平台已失效或临期，置顶告警并支持 1 键提前扫码续期 */}
          {(() => {
            const getHealth = (plat: PublisherPlatform): ChannelSessionHealth => {
              const acc = accountByPlatform.get(plat);
              if (acc?.session_health) return acc.session_health;
              return evaluateChannelSessionHealth({
                platform: plat,
                session_alive: Boolean(acc?.session_alive),
                cookie_ttl_summary: acc?.cookie_ttl_summary,
                last_login_at: acc?.last_login_at,
                last_synced_at: acc?.last_synced_at,
                last_error: acc?.last_error,
                next_scheduled_job_at: acc?.next_scheduled_job_at,
                queued_jobs_count: acc?.queued_jobs_count,
              });
            };
            const alerts = PUBLISHER_PLATFORM_ORDER.map((plat) => ({
              plat,
              meta: PUBLISHER_PLATFORM_META[plat],
              health: getHealth(plat),
            })).filter((x) => x.health.status === 'expired' || x.health.status === 'expiring_soon');

            return (
              <>
                {alerts.length > 0 && (
                  <Alert
                    type={alerts.some((a) => a.health.status === 'expired') ? 'warning' : 'info'}
                    showIcon
                    style={{
                      background: alerts.some((a) => a.health.status === 'expired')
                        ? 'rgba(120, 53, 15, 0.28)'
                        : 'rgba(14, 116, 144, 0.2)',
                      borderColor: alerts.some((a) => a.health.status === 'expired')
                        ? 'rgba(251, 191, 36, 0.45)'
                        : 'rgba(56, 189, 248, 0.38)',
                    }}
                    message={
                      <Space wrap size={8} style={{ width: '100%', justifyContent: 'space-between' }}>
                        <span style={{ fontSize: 12, fontWeight: 600 }}>
                          🛡️ 账号续期提前预警（{alerts.length} 个通道需关注，可随时主动扫码重置有效期）
                        </span>
                        <Space wrap size={6}>
                          {alerts.map((a) => (
                            <Button
                              key={a.plat}
                              size="small"
                              type={a.health.status === 'expired' ? 'primary' : 'default'}
                              icon={<QrcodeOutlined />}
                              disabled={!overview?.runner_online}
                              onClick={() => void handleTriggerAccountAction(a.plat, 'bind_login')}
                            >
                              {a.health.status === 'expired'
                                ? `立即续期 ${a.meta.shortLabel}`
                                : `提前续期 ${a.meta.shortLabel}`}
                            </Button>
                          ))}
                        </Space>
                      </Space>
                    }
                    description={
                      <Space direction="vertical" size={2} style={{ width: '100%', fontSize: 12 }}>
                        {alerts.map((a) => (
                          <div key={a.plat}>
                            <Tag
                              color={a.health.status === 'expired' ? 'error' : 'warning'}
                              style={{ marginRight: 6, fontSize: 11 }}
                            >
                              {a.meta.shortLabel} · {a.health.countdown_text}
                            </Tag>
                            <span style={{ color: '#e2e8f0' }}>{a.health.renew_advice}</span>
                          </div>
                        ))}
                      </Space>
                    }
                  />
                )}

                {/* 传播渠道账号：紧凑胶囊条也直出真实倒计时；展开为对称 5 列卡片显示到期时刻 + 排期冲突 + 主动续期 */}
                {!accountsExpanded ? (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                    <Text type="secondary" style={{ fontSize: 12, marginRight: 2 }}>
                      分发渠道与有效期：
                    </Text>
                    {PUBLISHER_PLATFORM_ORDER.map((plat) => {
                      const meta = PUBLISHER_PLATFORM_META[plat];
                      const acc = accountByPlatform.get(plat);
                      const alive = Boolean(acc?.session_alive);
                      const health = getHealth(plat);
                      const accent = PLATFORM_ACCENT[plat];
                      const posts = acc?.recent_posts || [];
                      const totalPlays = posts.reduce((s, p) => s + (p.play_count || 0), 0);
                      const dotColor =
                        health.status === 'healthy'
                          ? '#34d399'
                          : health.status === 'expiring_soon'
                            ? '#fbbf24'
                            : health.status === 'expired'
                              ? '#f87171'
                              : '#94a3b8';
                      const borderColor =
                        health.status === 'healthy'
                          ? 'rgba(52, 211, 153, 0.35)'
                          : health.status === 'expiring_soon'
                            ? 'rgba(251, 191, 36, 0.55)'
                            : health.status === 'expired'
                              ? 'rgba(248, 113, 113, 0.55)'
                              : 'rgba(148, 163, 184, 0.25)';
                      const countdownColor =
                        health.status === 'healthy'
                          ? '#6ee7b7'
                          : health.status === 'expiring_soon'
                            ? '#fcd34d'
                            : '#fca5a5';
                      return (
                        <Tooltip
                          key={plat}
                          title={`${health.renew_advice}${health.last_login_label ? ` ｜ 上次扫码 ${health.last_login_label}` : ''}${health.expires_at_label ? ` ｜ ${health.expires_at_label}` : ''}`}
                        >
                          <div
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 7,
                              padding: '4px 10px',
                              borderRadius: 999,
                              background: 'rgba(12, 18, 34, 0.88)',
                              border: `1px solid ${borderColor}`,
                              fontSize: 12,
                            }}
                          >
                            <span
                              style={{
                                width: 7,
                                height: 7,
                                borderRadius: '50%',
                                background: dotColor,
                                display: 'inline-block',
                              }}
                            />
                            <span style={{ fontWeight: 700, color: accent }}>{meta.shortLabel}</span>
                            <span
                              style={{
                                color: '#cbd5e1',
                                maxWidth: 76,
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {acc?.nickname || '未绑定'}
                            </span>
                            <span
                              style={{
                                color: countdownColor,
                                fontSize: 11,
                                fontWeight: 600,
                                fontVariantNumeric: 'tabular-nums',
                              }}
                            >
                              {health.countdown_text}
                            </span>
                            {totalPlays > 0 && (
                              <span style={{ color: '#94a3b8', fontSize: 11, fontVariantNumeric: 'tabular-nums' }}>
                                {fmtMetricCount(totalPlays)}播
                              </span>
                            )}
                            <Button
                              type="link"
                              size="small"
                              icon={<QrcodeOutlined />}
                              disabled={!overview?.runner_online}
                              onClick={() => void handleTriggerAccountAction(plat, 'bind_login')}
                              style={{
                                padding: '0 2px',
                                height: 20,
                                fontSize: 11,
                                color: health.status === 'healthy' ? '#94a3b8' : '#38bdf8',
                              }}
                            >
                              {health.status === 'expired'
                                ? '续期'
                                : health.status === 'expiring_soon'
                                  ? '提前续期'
                                  : alive
                                    ? '续期'
                                    : '绑定'}
                            </Button>
                            {alive && (
                              <Tooltip title={`同步 ${meta.label} 最新播放数据`}>
                                <Button
                                  type="text"
                                  size="small"
                                  icon={<SyncOutlined />}
                                  disabled={!overview?.runner_online}
                                  onClick={() => void handleTriggerAccountAction(plat, 'sync_account')}
                                  style={{ padding: '0 2px', height: 20, color: '#94a3b8' }}
                                />
                              </Tooltip>
                            )}
                          </div>
                        </Tooltip>
                      );
                    })}
                  </div>
                ) : (
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fit, minmax(215px, 1fr))',
                      gap: 10,
                    }}
                  >
                    {PUBLISHER_PLATFORM_ORDER.map((plat) => {
                      const meta = PUBLISHER_PLATFORM_META[plat];
                      const acc = accountByPlatform.get(plat);
                      const alive = Boolean(acc?.session_alive);
                      const health = getHealth(plat);
                      const accent = PLATFORM_ACCENT[plat];
                      const posts = acc?.recent_posts || [];
                      const totalPlays = posts.reduce((s, p) => s + (p.play_count || 0), 0);
                      const totalEng = posts.reduce(
                        (s, p) =>
                          s +
                          (p.like_count || 0) +
                          (p.comment_count || 0) +
                          (p.fav_count || 0) +
                          (p.forward_count || 0),
                        0,
                      );
                      const warnCnt = posts.filter((p) =>
                        /仅自己可见|私密|未通过|不通过|违规|下架|限流/.test(String(p.status_label || '')),
                      ).length;

                      const badgeBg =
                        health.status === 'healthy'
                          ? 'rgba(16, 185, 129, 0.18)'
                          : health.status === 'expiring_soon'
                            ? 'rgba(245, 158, 11, 0.20)'
                            : health.status === 'expired'
                              ? 'rgba(239, 68, 68, 0.22)'
                              : 'rgba(148, 163, 184, 0.16)';
                      const badgeColor =
                        health.status === 'healthy'
                          ? '#34d399'
                          : health.status === 'expiring_soon'
                            ? '#fbbf24'
                            : health.status === 'expired'
                              ? '#f87171'
                              : '#94a3b8';
                      const badgeText =
                        health.status === 'healthy'
                          ? '● 在线保活'
                          : health.status === 'expiring_soon'
                            ? '● 临期预警'
                            : health.status === 'expired'
                              ? '● 已失效'
                              : '○ 未绑定';

                      return (
                        <div
                          key={plat}
                          style={{
                            height: '100%',
                            padding: '12px 14px',
                            borderRadius: 12,
                            background: 'linear-gradient(155deg, rgba(20, 30, 52, 0.96), rgba(12, 18, 34, 0.98))',
                            borderTop: `3px solid ${accent}`,
                            borderRight: `1px solid ${badgeColor}55`,
                            borderBottom: `1px solid ${badgeColor}55`,
                            borderLeft: `1px solid ${badgeColor}55`,
                            display: 'flex',
                            flexDirection: 'column',
                            justifyContent: 'space-between',
                            gap: 8,
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <span style={{ fontSize: 13, fontWeight: 700, color: accent }}>{meta.label}</span>
                            <span
                              style={{
                                fontSize: 11,
                                fontWeight: 600,
                                padding: '1px 8px',
                                borderRadius: 999,
                                background: badgeBg,
                                color: badgeColor,
                                border: `1px solid ${badgeColor}66`,
                              }}
                            >
                              {badgeText}
                            </span>
                          </div>

                          <div>
                            <div
                              style={{
                                fontSize: 14,
                                fontWeight: 700,
                                color: '#f8fafc',
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                              }}
                            >
                              {acc?.nickname || `待绑定（${meta.scanAppName}扫码）`}
                            </div>
                            <div style={{ marginTop: 3, fontSize: 12, color: '#94a3b8', fontVariantNumeric: 'tabular-nums' }}>
                              粉丝 <strong style={{ color: '#e2e8f0' }}>{acc?.fans_count ?? 0}</strong> · 作品{' '}
                              <strong style={{ color: '#e2e8f0' }}>{acc?.feeds_count ?? 0}</strong> · 播放{' '}
                              <strong style={{ color: '#f8fafc' }}>{fmtMetricCount(totalPlays)}</strong> · 互动{' '}
                              <strong style={{ color: '#38bdf8' }}>{fmtMetricCount(totalEng)}</strong>
                              {warnCnt > 0 && (
                                <Tooltip title={`检测到 ${warnCnt} 条作品处于仅自己可见/受限状态`}>
                                  <span style={{ marginLeft: 6, color: '#fcd34d', fontWeight: 700 }}>⚠️{warnCnt}</span>
                                </Tooltip>
                              )}
                            </div>

                            {/* 明文展示：真实有效期倒计时 + 上次扫码 + 下条排期预警 */}
                            <Tooltip title={health.renew_advice}>
                              <div
                                style={{
                                  marginTop: 8,
                                  padding: '6px 8px',
                                  borderRadius: 8,
                                  background:
                                    health.status === 'expired'
                                      ? 'rgba(239, 68, 68, 0.12)'
                                      : health.status === 'expiring_soon'
                                        ? 'rgba(245, 158, 11, 0.12)'
                                        : 'rgba(15, 23, 42, 0.65)',
                                  border: `1px solid ${badgeColor}33`,
                                  fontSize: 11,
                                  lineHeight: 1.5,
                                }}
                              >
                                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                                  <span style={{ color: badgeColor, fontWeight: 700 }}>
                                    <ClockCircleOutlined style={{ marginRight: 4 }} />
                                    {health.countdown_text}
                                  </span>
                                  <span style={{ color: '#94a3b8', fontVariantNumeric: 'tabular-nums' }}>
                                    {health.expires_at_label}
                                  </span>
                                </div>
                                {health.last_login_label && (
                                  <div style={{ color: '#94a3b8', marginTop: 2 }}>
                                    上次扫码：{health.last_login_label}
                                    {health.is_server_short_window ? '（忽略假400天Cookie）' : ''}
                                  </div>
                                )}
                                {health.queued_jobs_count > 0 && (
                                  <div
                                    style={{
                                      marginTop: 2,
                                      color: health.blocks_upcoming_job ? '#fca5a5' : '#7dd3fc',
                                      fontWeight: health.blocks_upcoming_job ? 700 : 500,
                                    }}
                                  >
                                    {health.blocks_upcoming_job ? '⚠️ 排期预警：' : '🗓️ 下条排期：'}
                                    {health.next_scheduled_job_at
                                      ? health.next_scheduled_job_at.slice(5)
                                      : '待执行'}
                                    （排队 {health.queued_jobs_count} 条）
                                  </div>
                                )}
                              </div>
                            </Tooltip>
                          </div>

                          <div style={{ display: 'flex', gap: 6 }}>
                            <Button
                              size="small"
                              type={health.status === 'healthy' ? 'default' : 'primary'}
                              danger={health.status === 'expired'}
                              icon={<QrcodeOutlined />}
                              disabled={!overview?.runner_online}
                              onClick={() => void handleTriggerAccountAction(plat, 'bind_login')}
                              style={{
                                flex: 1,
                                fontWeight: 600,
                                ...(!overview?.runner_online
                                  ? {
                                      background: 'rgba(148, 163, 184, 0.14)',
                                      borderColor: 'rgba(148, 163, 184, 0.28)',
                                      color: '#94a3b8',
                                    }
                                  : {}),
                              }}
                            >
                              {health.status === 'expired'
                                ? '立即续期'
                                : health.status === 'expiring_soon'
                                  ? '提前续期'
                                  : alive
                                    ? '主动续期'
                                    : '扫码绑定'}
                            </Button>
                            <Button
                              size="small"
                              icon={<SyncOutlined />}
                              disabled={!overview?.runner_online || !alive}
                              onClick={() => void handleTriggerAccountAction(plat, 'sync_account')}
                              style={
                                !overview?.runner_online || !alive
                                  ? {
                                      background: 'rgba(148, 163, 184, 0.12)',
                                      borderColor: 'rgba(148, 163, 184, 0.25)',
                                      color: '#94a3b8',
                                    }
                                  : undefined
                              }
                            >
                              同步
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            );
          })()}
        </Space>
      </Card>
    </>
  );
}
