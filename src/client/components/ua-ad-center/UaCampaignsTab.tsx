import { Alert, Button, Card, Col, Empty, Row, Space, Table, Tag, Tooltip, Typography } from 'antd';
import {
  ArrowRightOutlined,
  AuditOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  CloseCircleOutlined,
  CloudUploadOutlined,
  DollarOutlined,
  FireOutlined,
  IdcardOutlined,
  PauseCircleOutlined,
  PlayCircleOutlined,
  ReloadOutlined,
  RobotOutlined,
  StopOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import { useNavigate } from 'react-router-dom';
import { ALL_GAMES } from '../../../shared/games';
import {
  UA_PLATFORM_META,
  formatUaBidSummary,
  mapUaOptimizationGoalLabel,
  type UaAccountRecord,
  type UaAuditLogRecord,
  type UaCampaignRecord,
  type UaCreativeAssetIndexItem,
  type UaCreativeRaceItem,
  type UaCreativeRaceVerdict,
  type UaDailyGameSeries,
  type UaDailySeriesPoint,
  type UaDecisionRecord,
  type UaLiveGamePlatformSlot,
  type UaLiveGamePulseItem,
  type UaLivePulseSnapshot,
  type UaOperatorSessionRecord,
  type UaRemoteReviewBadge,
} from '../../../shared/ua-ad-center';
import { GameIcon } from '../GameIcon';
import {
  CAMPAIGN_STATUS_TAG,
  DECISION_TAG,
  HEALTH_TAG,
  fmtCny,
  fmtPct,
  formatAuditAction,
  formatAuditActor,
  formatAuditTime,
} from './format';
import { UaTimeseriesPanel } from './UaTimeseriesPanel';
import {
  buildCampaignVideoPlaylist,
  type UaVideoPreviewPlaylistItem,
  type UaVideoPreviewState,
} from './UaVideoPreviewModal';
import type { OceanReadinessClientReport, UaPlatformFilter } from './useUaAdCenter';

const { Text } = Typography;

const REMOTE_BADGE_COLOR: Record<UaRemoteReviewBadge, string> = {
  pending: 'processing',
  approved: 'success',
  rejected: 'error',
  paused: 'default',
  ended: 'default',
  unknown: 'default',
};

const REMOTE_BADGE_ICON: Record<UaRemoteReviewBadge, string> = {
  pending: '⏳',
  approved: '✅',
  rejected: '🚨',
  paused: '⏸',
  ended: '📅',
  unknown: 'ℹ️',
};

function shortCreativeTagName(name: string, id: string): string {
  const m = name.match(/_([A-Z])_\d{4}$/);
  if (m) return `${m[1]}版 #${id.slice(-4)}`;
  return `#${id.slice(-5)}`;
}

const CREATIVE_VERDICT_TAG: Record<UaCreativeRaceVerdict, { label: string; color: string }> = {
  winner: { label: '🏆 赢家基因', color: 'success' },
  loser: { label: '✂️ 止损淘汰', color: 'error' },
  fatigue: { label: '🎬 素材衰退', color: 'warning' },
  learning: { label: '⏳ 样本采集中', color: 'processing' },
};

interface Props {
  windowDays: number;
  loading: boolean;
  livePulse?: UaLivePulseSnapshot;
  dailySeries: UaDailySeriesPoint[];
  dailyByPlatform?: { wechat: UaDailySeriesPoint[]; douyin: UaDailySeriesPoint[] };
  dailyByGame?: UaDailyGameSeries[];
  campaigns: UaCampaignRecord[];
  accounts: UaAccountRecord[];
  gameMatrix: UaLiveGamePulseItem[];
  filterGame: string;
  filterPlatform: UaPlatformFilter;
  activeCount: number;
  draftCount: number;
  pendingDecisions: UaDecisionRecord[];
  auditLogs: UaAuditLogRecord[];
  operators: UaOperatorSessionRecord[];
  creativeRace: UaCreativeRaceItem[];
  creativeIndex?: Record<string, UaCreativeAssetIndexItem>;
  oceanReadiness: Record<number, OceanReadinessClientReport>;
  checkingOceanId: number | null;
  onPreviewVideos?: (preview: UaVideoPreviewState) => void;
  onSelectGameFilter: (gameKey: string) => void;
  onCheckOceanReadiness: (accountId: number) => void;
  onReviewDecision: (dec: UaDecisionRecord, decision: 'approve' | 'reject') => void;
  onTransitionCampaign: (camp: UaCampaignRecord, action: 'approve_launch' | 'pause' | 'kill') => void;
  onOpenScaleModal: (camp: UaCampaignRecord) => void;
  onOpenBidModal: (camp: UaCampaignRecord) => void;
  onPushRemoteTencent: (camp: UaCampaignRecord) => void;
  onPushRemoteOcean: (camp: UaCampaignRecord) => void;
  onRefreshRemoteStatus?: () => void;
}

export function UaCampaignsTab({
  windowDays,
  loading,
  livePulse,
  dailySeries,
  dailyByPlatform,
  dailyByGame,
  campaigns,
  accounts,
  gameMatrix,
  filterGame,
  filterPlatform,
  activeCount,
  draftCount,
  pendingDecisions,
  auditLogs,
  operators,
  creativeRace,
  creativeIndex = {},
  oceanReadiness,
  checkingOceanId,
  onPreviewVideos,
  onSelectGameFilter,
  onCheckOceanReadiness,
  onReviewDecision,
  onTransitionCampaign,
  onOpenScaleModal,
  onOpenBidModal,
  onPushRemoteTencent,
  onPushRemoteOcean,
  onRefreshRemoteStatus,
}: Props) {
  const navigate = useNavigate();
  const validTencentOp = operators.find((o) => o.is_valid);
  const hasUnpushedTencentDraft = campaigns.some(
    (c) => c.platform === 'tencent_ads' && !c.remote_campaign_id && c.status !== 'killed',
  );
  const oceanAccounts = accounts.filter((a) => a.platform === 'ocean_engine');
  const primaryOceanAcc = oceanAccounts.find((a) => a.status === 'connected') || oceanAccounts[0];
  const primaryOceanReport = primaryOceanAcc ? oceanReadiness[primaryOceanAcc.id] : undefined;
  const remoteAuditAlerts = campaigns.filter(
    (c) =>
      c.status === 'active' &&
      c.remote_delivery &&
      (c.remote_delivery.delivery_badge === 'pending' || c.remote_delivery.delivery_badge === 'rejected'),
  );

  const renderPlatformMatrixCell = (slot: UaLiveGamePlatformSlot) => {
    if (!slot.has_campaigns && slot.today_spend_cny <= 0 && slot.window_spend_cny <= 0) {
      return <Text type="secondary" style={{ fontSize: 12 }}>未开投</Text>;
    }
    const badgeColor =
      slot.alert_badge === 'rejected'
        ? 'error'
        : slot.alert_badge === 'pending'
          ? 'processing'
          : slot.active_count > 0
            ? 'success'
            : 'gold';
    return (
      <Space direction="vertical" size={2} style={{ width: '100%' }}>
        <Space size={6} wrap>
          <Tag color={badgeColor} style={{ margin: 0, fontSize: 11 }}>
            {slot.alert_label}
          </Tag>
          <Text strong style={{ fontSize: 12 }}>
            今日 {fmtCny(slot.today_spend_cny)}
            {slot.daily_budget_cny > 0 ? ` / ¥${slot.daily_budget_cny.toFixed(0)}` : ''}
          </Text>
          {slot.active_bid_summary && (
            <Tag color="cyan" style={{ margin: 0, fontSize: 11, fontVariantNumeric: 'tabular-nums' }}>
              出价：{slot.active_bid_summary}
            </Tag>
          )}
        </Space>
        <Text type="secondary" style={{ fontSize: 11 }}>
          新增 {slot.window_new_users} · CPI {slot.cpi_cny !== null ? `¥${slot.cpi_cny.toFixed(slot.cpi_cny < 0.05 ? 3 : 2)}` : '—'} · 回血{' '}
          <span style={{ color: '#10b981' }}>{fmtCny(slot.est_d0_ad_rev_cny)}</span>
          {slot.est_d0_roas !== null ? ` (${fmtPct(slot.est_d0_roas)})` : ''}
        </Text>
      </Space>
    );
  };

  const matrixCols: ColumnsType<UaLiveGamePulseItem> = [
    {
      title: '游戏',
      key: 'game',
      width: 210,
      render: (_, r) => (
        <Space size={8}>
          <GameIcon gameKey={r.game_key} name={r.display_name} className="pub-game-icon" />
          <Space direction="vertical" size={1}>
            <Space size={4}>
              <Text strong style={{ fontSize: 13 }}>{r.display_name}</Text>
              <Tag
                color={
                  r.alert_tone === 'red'
                    ? 'error'
                    : r.alert_tone === 'amber'
                      ? 'warning'
                      : r.alert_tone === 'green'
                        ? 'success'
                        : 'default'
                }
                style={{ margin: 0, fontSize: 10 }}
              >
                {r.alert_text}
              </Tag>
            </Space>
            <Text type="secondary" style={{ fontSize: 11 }}>
              今日合计 {fmtCny(r.today_spend_cny)} · 窗口 {fmtCny(r.window_spend_cny)}
            </Text>
          </Space>
        </Space>
      ),
    },
    {
      title: '微信 · 腾讯广告',
      key: 'wechat',
      render: (_, r) => renderPlatformMatrixCell(r.wechat),
    },
    {
      title: '抖音 · 巨量引擎',
      key: 'douyin',
      render: (_, r) => renderPlatformMatrixCell(r.douyin),
    },
    {
      title: '视角',
      key: 'focus',
      width: 95,
      align: 'right',
      render: (_, r) => {
        const isFocused = filterGame === r.game_key;
        return (
          <Button
            size="small"
            type={isFocused ? 'default' : 'link'}
            onClick={() => onSelectGameFilter(isFocused ? 'all' : r.game_key)}
          >
            {isFocused ? '看全游' : '聚焦 ›'}
          </Button>
        );
      },
    },
  ];
  const campaignCols: ColumnsType<UaCampaignRecord> = [
    {
      title: '计划 / 游戏 / 池位',
      key: 'name',
      width: 300,
      render: (_, r) => {
        const g = ALL_GAMES.find((x) => x.gameKey === r.game_key);
        const pm = UA_PLATFORM_META[r.platform];
        return (
          <Space direction="vertical" size={3}>
            <Space size={6} wrap>
              <GameIcon gameKey={r.game_key} name={g?.displayName || r.game_key} className="pub-game-icon" />
              <Text strong style={{ fontSize: 13 }}>
                {r.campaign_name}
              </Text>
            </Space>
            <Space size={4} wrap>
              <Tag color="geekblue" style={{ margin: 0, fontSize: 11, fontWeight: 600 }}>
                {g?.displayName || r.game_key}
              </Tag>
              <Tag color={pm?.color} style={{ margin: 0, fontSize: 11 }}>
                {pm?.shortLabel || r.platform}
              </Tag>
              <Tag color={r.pool_type === 'scale_pool' ? 'green' : 'blue'} style={{ margin: 0, fontSize: 11 }}>
                {r.pool_type === 'scale_pool' ? '放量池 70%' : '测款池 30%'}
              </Tag>
              <Tag color={r.funding_source === 'incentive_credit' ? 'gold' : 'default'} style={{ margin: 0, fontSize: 11 }}>
                {r.funding_source === 'incentive_credit' ? '微信180天广告金' : r.funding_source === 'mixed' ? '混合资金' : '现金'}
              </Tag>
            </Space>
            {(() => {
              const playlist = buildCampaignVideoPlaylist(r, creativeIndex, creativeRace);
              const openAtKey = (targetKey: string, fallbackIdx: number) => {
                if (!onPreviewVideos || playlist.length === 0) return;
                const found = playlist.findIndex((it) => it.key === targetKey || it.remote_creative_id === targetKey || it.creative_id === targetKey);
                onPreviewVideos({
                  items: playlist,
                  activeIndex: found >= 0 ? found : Math.min(fallbackIdx, playlist.length - 1),
                  contextTitle: r.campaign_name,
                });
              };
              if (r.remote_delivery && r.remote_delivery.creatives.length > 0) {
                return (
                  <Space size={4} wrap style={{ marginTop: 2 }}>
                    {r.remote_delivery.creatives.map((cr, idx) => {
                      const canPlay = Boolean(
                        onPreviewVideos &&
                          playlist.some(
                            (it) =>
                              it.key === cr.dynamic_creative_id ||
                              it.remote_creative_id === cr.dynamic_creative_id ||
                              (cr.creative_id && it.creative_id === cr.creative_id),
                          ),
                      );
                      const tip = [
                        `${cr.title || cr.name} (创意ID ${cr.dynamic_creative_id})`,
                        cr.creative_id ? `素材库索引：${cr.creative_id}` : '',
                        cr.video_id ? `视频ID ${cr.video_id}` : '',
                        `远端状态：${cr.system_status || cr.configured_status}`,
                        cr.pending_elements.length ? `待审元素：${cr.pending_elements.join('、')}（其余文案/封面/组件已过审）` : '',
                        cr.rejected_elements.length
                          ? `拒审原因：${cr.rejected_elements.map((e) => `${e.element_type}: ${e.reason}`).join('；')}`
                          : '',
                        canPlay ? '▶ 点击直接在线播放视频（不下载）' : '',
                      ]
                        .filter(Boolean)
                        .join('\n');
                      return (
                        <Tooltip key={cr.dynamic_creative_id} title={<span style={{ whiteSpace: 'pre-line' }}>{tip}</span>}>
                          <Tag
                            color={REMOTE_BADGE_COLOR[cr.review_badge]}
                            onClick={canPlay ? () => openAtKey(cr.dynamic_creative_id, idx) : undefined}
                            style={{
                              margin: 0,
                              fontSize: 10,
                              lineHeight: '17px',
                              padding: '0 6px',
                              cursor: canPlay ? 'pointer' : 'help',
                            }}
                          >
                            {canPlay ? '▶ ' : `${REMOTE_BADGE_ICON[cr.review_badge]} `}
                            {shortCreativeTagName(cr.name, cr.dynamic_creative_id)} · {cr.review_label}
                          </Tag>
                        </Tooltip>
                      );
                    })}
                  </Space>
                );
              }
              if (playlist.length > 0) {
                return (
                  <Space size={4} wrap style={{ marginTop: 2 }}>
                    {playlist.map((it, idx) => (
                      <Tooltip
                        key={it.key}
                        title={`素材库索引：${it.creative_id}\n${it.title}\n▶ 点击直接在线播放视频（不下载）`}
                      >
                        <Tag
                          color="geekblue"
                          onClick={
                            onPreviewVideos
                              ? () => onPreviewVideos({ items: playlist, activeIndex: idx, contextTitle: r.campaign_name })
                              : undefined
                          }
                          style={{ margin: 0, fontSize: 10, lineHeight: '17px', padding: '0 6px', cursor: 'pointer' }}
                        >
                          ▶ {it.variantLabel || `视频${idx + 1}`}
                          {it.version_tag ? ` · ${it.version_tag}` : ''}
                        </Tag>
                      </Tooltip>
                    ))}
                  </Space>
                );
              }
              return null;
            })()}
          </Space>
        );
      },
    },
    {
      title: '状态 / 远端审核',
      key: 'status',
      width: 195,
      render: (_, r) => {
        const st = CAMPAIGN_STATUS_TAG[r.status] || { label: r.status, color: 'default' };
        const ht = r.metrics ? HEALTH_TAG[r.metrics.health_tag] : null;
        const rd = r.remote_delivery;
        const remoteTip = rd
          ? [
              `远端广告组 #${rd.remote_campaign_id}`,
              `官方状态：${rd.system_status || rd.configured_status || '—'}`,
              rd.begin_date && rd.end_date ? `物理排期：${rd.begin_date} ~ ${rd.end_date}` : '',
              rd.bid_summary
                ? `实盘出价：${rd.bid_summary}`
                : rd.bid_amount_fen !== null
                  ? `实盘出价：¥${(rd.bid_amount_fen / 100).toFixed(2)}/次`
                  : '',
              `同步时间：${new Date(rd.fetched_at).toLocaleTimeString('zh-CN', { hour12: false })}`,
              rd.error ? `异常：${rd.error}` : '',
            ]
              .filter(Boolean)
              .join('\n')
          : '';
        return (
          <Space direction="vertical" size={4}>
            <Tag color={st.color} style={{ margin: 0 }}>
              {st.label}
            </Tag>
            {rd && (
              <Tooltip title={<span style={{ whiteSpace: 'pre-line' }}>{remoteTip}</span>}>
                <Tag color={REMOTE_BADGE_COLOR[rd.delivery_badge]} style={{ margin: 0, fontSize: 11, cursor: 'help' }}>
                  {REMOTE_BADGE_ICON[rd.delivery_badge]} {rd.delivery_label}
                </Tag>
              </Tooltip>
            )}
            {r.status === 'active' && ht && (!rd || rd.delivery_badge === 'approved') && (
              <Tag color={ht.color} style={{ margin: 0, fontSize: 11 }}>
                {ht.label}
              </Tag>
            )}
          </Space>
        );
      },
    },
    {
      title: '实盘出价 / 日预算',
      key: 'budget',
      width: 220,
      align: 'right',
      render: (_, r) => {
        const rd = r.remote_delivery;
        const bidMeta = formatUaBidSummary({
          bidAmountFen: rd?.bid_amount_fen ?? null,
          optimizationGoal: rd?.optimization_goal,
          deepConversionGoal: rd?.deep_conversion_goal,
          expectedRoi: rd?.expected_roi,
          deepBidAmountFen: rd?.deep_bid_amount_fen,
          fallbackBidStrategy: r.bid_strategy,
        });
        const liveBudget = rd?.daily_budget_cny ?? r.daily_budget_cny;
        const fallbackGoal = mapUaOptimizationGoalLabel(r.bid_strategy).label;
        const scheduleLabel =
          rd?.begin_date && rd?.end_date ? `${rd.begin_date.slice(5)}~${rd.end_date.slice(5)}` : '';
        return (
          <Space direction="vertical" size={2} style={{ alignItems: 'flex-end', fontVariantNumeric: 'tabular-nums' }}>
            {bidMeta.bid_cny !== null ? (
              <Space size={4} wrap style={{ justifyContent: 'flex-end' }}>
                <Tag
                  color={bidMeta.is_dual_bid ? 'purple' : 'cyan'}
                  style={{ margin: 0, fontSize: 12, fontWeight: 700, padding: '0 6px' }}
                >
                  出价 ¥{bidMeta.bid_cny.toFixed(2)}/{bidMeta.unit_label}
                </Tag>
                {(bidMeta.deep_goal_label || bidMeta.goal_label) && (
                  <Tag style={{ margin: 0, fontSize: 11 }}>
                    {bidMeta.deep_goal_label
                      ? `${bidMeta.goal_label === '小游戏注册' ? '注册' : bidMeta.goal_label}+${bidMeta.deep_goal_label}`
                      : bidMeta.goal_label}
                  </Tag>
                )}
              </Space>
            ) : (
              <Tag style={{ margin: 0, fontSize: 11 }}>
                {r.remote_campaign_id ? '出价同步中' : `草稿未推 · ${fallbackGoal || r.bid_strategy}`}
              </Tag>
            )}
            <Text strong style={{ fontSize: 12 }}>
              日预算 ¥{liveBudget.toFixed(0)}/天
              {scheduleLabel && (
                <Text type="secondary" style={{ fontSize: 11, fontWeight: 400, marginLeft: 4 }}>
                  ({scheduleLabel})
                </Text>
              )}
            </Text>
            <Text type="secondary" style={{ fontSize: 11 }}>
              风控线 CPI ≤ ¥{r.target_cpi_cny.toFixed(2)} · D1 ≥ {(r.target_d1_roas * 100).toFixed(0)}%
            </Text>
          </Space>
        );
      },
    },
    {
      title: '实耗 / 归因新增 / D1次留',
      key: 'spend',
      width: 175,
      align: 'right',
      render: (_, r) => {
        const m = r.metrics;
        if (!m || m.spend_cny <= 0) return <Text type="secondary">尚无实耗</Text>;
        return (
          <Space direction="vertical" size={0}>
            <Text strong>{fmtCny(m.spend_cny)}</Text>
            <Text type="secondary" style={{ fontSize: 11 }}>
              新增 {m.attributed_new_users} · CPI {m.cpi_cny !== null ? `¥${m.cpi_cny.toFixed(2)}` : '—'}
              {m.d1_retention_rate !== null ? ` · D1 ${fmtPct(m.d1_retention_rate)}` : ''}
            </Text>
          </Space>
        );
      },
    },
    {
      title: '全消耗 / 实付现金 D7 ROAS',
      key: 'roas',
      width: 175,
      align: 'right',
      render: (_, r) => {
        const m = r.metrics;
        if (!m || m.spend_cny <= 0) return <Text type="secondary">—</Text>;
        return (
          <Space direction="vertical" size={0}>
            <Text style={{ fontSize: 12 }}>
              全消耗 D7：<b>{fmtPct(m.naked_d7_roas)}</b>
            </Text>
            <Text style={{ fontSize: 11, color: '#10b981' }}>
              实付现金 D7：{fmtPct(m.blended_d7_roas_with_incentive)}
            </Text>
          </Space>
        );
      },
    },
    {
      title: '人工审批操作',
      key: 'actions',
      width: 245,
      render: (_, r) => (
        <Space size={4} wrap>
          {r.platform === 'tencent_ads' && !r.remote_campaign_id && r.status !== 'killed' && (
            <Button
              size="small"
              type="primary"
              ghost
              icon={<CloudUploadOutlined />}
              onClick={() => onPushRemoteTencent(r)}
            >
              推腾讯建组
            </Button>
          )}
          {r.platform === 'ocean_engine' && !r.remote_campaign_id && r.status !== 'killed' && (
            <Button
              size="small"
              type="primary"
              ghost
              icon={<CloudUploadOutlined />}
              onClick={() => onPushRemoteOcean(r)}
            >
              推巨量建单
            </Button>
          )}
          {(r.status === 'draft' || r.status === 'approved_paused' || r.status === 'paused') && (
            <Button
              size="small"
              type="primary"
              icon={<PlayCircleOutlined />}
              onClick={() => onTransitionCampaign(r, 'approve_launch')}
            >
              批复启动
            </Button>
          )}
          {r.status !== 'killed' && r.platform === 'tencent_ads' && Boolean(r.remote_campaign_id) && (
            <Button size="small" icon={<DollarOutlined />} onClick={() => onOpenBidModal(r)}>
              调出价
            </Button>
          )}
          {r.status === 'active' && (
            <>
              <Button size="small" icon={<ThunderboltOutlined />} onClick={() => onOpenScaleModal(r)}>
                调预算
              </Button>
              <Button size="small" icon={<PauseCircleOutlined />} onClick={() => onTransitionCampaign(r, 'pause')}>
                暂停
              </Button>
            </>
          )}
          {r.status !== 'killed' && (
            <Button size="small" danger icon={<StopOutlined />} onClick={() => onTransitionCampaign(r, 'kill')}>
              关停
            </Button>
          )}
        </Space>
      ),
    },
  ];

  const auditCols: ColumnsType<UaAuditLogRecord> = [
    {
      title: '时间',
      dataIndex: 'created_at',
      width: 162,
      render: (ts: number) => (
        <Text style={{ fontSize: 12, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
          {formatAuditTime(ts)}
        </Text>
      ),
    },
    {
      title: '操作人',
      dataIndex: 'actor',
      width: 145,
      render: (actor: string) => (
        <Text style={{ fontSize: 12, wordBreak: 'break-word' }}>{formatAuditActor(actor)}</Text>
      ),
    },
    {
      title: '动作',
      key: 'act',
      width: 148,
      render: (_, r) => {
        const meta = formatAuditAction(r.entity_type, r.action);
        return (
          <Tooltip title={meta.raw}>
            <Tag
              color={meta.color}
              style={{
                margin: 0,
                maxWidth: '100%',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                display: 'inline-block',
                verticalAlign: 'middle',
              }}
            >
              {meta.label}
            </Tag>
          </Tooltip>
        );
      },
    },
    {
      title: '审计说明',
      dataIndex: 'note',
      render: (note: string) => (
        <Text style={{ fontSize: 12, whiteSpace: 'normal', wordBreak: 'break-word', lineHeight: 1.55 }}>
          {note || '—'}
        </Text>
      ),
    },
  ];

  const creativeRaceCols: ColumnsType<UaCreativeRaceItem> = [
    {
      title: '创意素材 / 游戏',
      key: 'cr',
      width: 280,
      render: (_, r) => (
        <Space direction="vertical" size={2} style={{ maxWidth: '100%' }}>
          <Space size={6}>
            <GameIcon gameKey={r.game_key} name={r.display_name} className="pub-game-icon" />
            <Text strong style={{ fontSize: 12, wordBreak: 'break-word' }}>
              {r.title}
            </Text>
          </Space>
          <Space size={4} wrap>
            <Tag style={{ margin: 0, fontSize: 11 }}>{r.display_name}</Tag>
            <Tooltip title={r.creative_id}>
              <Tag
                color="purple"
                style={{
                  margin: 0,
                  fontSize: 11,
                  maxWidth: 190,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  display: 'inline-block',
                  verticalAlign: 'middle',
                }}
              >
                {r.creative_id}
              </Tag>
            </Tooltip>
            {r.preview_url && onPreviewVideos && (
              <Button
                type="link"
                size="small"
                icon={<PlayCircleOutlined />}
                style={{ padding: '0 4px', height: 20, fontSize: 11 }}
                onClick={() => {
                  const sameGame = creativeRace.filter((x) => x.game_key === r.game_key && Boolean(x.preview_url));
                  const playlist: UaVideoPreviewPlaylistItem[] = sameGame.map((x, i) => {
                    const asset = creativeIndex[x.creative_id];
                    return {
                      key: x.remote_dynamic_creative_id || x.creative_id,
                      variantLabel: `${String.fromCharCode(65 + (i % 26))}版`,
                      creative_id: x.creative_id,
                      game_key: x.game_key,
                      display_name: x.display_name,
                      title: x.title || asset?.title || x.creative_id,
                      preview_url: x.preview_url,
                      cover_url: asset?.cover_url,
                      version_tag: asset?.version_tag,
                      remote_creative_id: x.remote_dynamic_creative_id,
                      organic_plays: asset?.organic_plays,
                      organic_engagement_rate: asset?.organic_engagement_rate ?? null,
                      impressions: x.impressions,
                      clicks: x.clicks,
                      ctr: x.ctr,
                      spend_cny: x.spend_cny,
                      conversions: x.conversions,
                      cpa_cny: x.cpa_cny,
                      ai_verdict: x.ai_verdict,
                      ai_suggestion: x.ai_suggestion,
                    };
                  });
                  const activeIndex = Math.max(
                    0,
                    playlist.findIndex((it) => it.key === (r.remote_dynamic_creative_id || r.creative_id)),
                  );
                  onPreviewVideos({
                    items: playlist,
                    activeIndex,
                    contextTitle: `${r.display_name} · 单素材赛马在线播放`,
                  });
                }}
              >
                在线播放
              </Button>
            )}
          </Space>
        </Space>
      ),
    },
    {
      title: '曝光 / 点击 / CTR',
      key: 'ctr',
      width: 150,
      align: 'right',
      render: (_, r) => (
        <Space direction="vertical" size={0}>
          <Text strong>{fmtPct(r.ctr)}</Text>
          <Text type="secondary" style={{ fontSize: 11 }}>
            {r.impressions.toLocaleString()} 曝 / {r.clicks.toLocaleString()} 点
          </Text>
        </Space>
      ),
    },
    {
      title: '实耗 / 转化 / CPA',
      key: 'spend',
      width: 150,
      align: 'right',
      render: (_, r) => (
        <Space direction="vertical" size={0}>
          <Text strong>{fmtCny(r.spend_cny)}</Text>
          <Text type="secondary" style={{ fontSize: 11 }}>
            转化 {r.conversions} · CPA {r.cpa_cny !== null ? `¥${r.cpa_cny.toFixed(2)}` : '—'}
          </Text>
        </Space>
      ),
    },
    {
      title: 'AI 赛马裁决与迭代建议',
      key: 'verdict',
      render: (_, r) => {
        const vt = CREATIVE_VERDICT_TAG[r.ai_verdict];
        return (
          <Space direction="vertical" size={2}>
            <Tag color={vt.color} style={{ margin: 0 }}>
              {vt.label}
            </Tag>
            <Text type="secondary" style={{ fontSize: 11 }}>
              {r.ai_suggestion}
            </Text>
          </Space>
        );
      },
    },
  ];

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <UaTimeseriesPanel
        windowDays={windowDays}
        livePulse={livePulse}
        dailySeries={dailySeries}
        dailyByPlatform={dailyByPlatform}
        dailyByGame={dailyByGame}
        filterGame={filterGame}
        filterPlatform={filterPlatform}
        loading={loading}
        onSelectGameFilter={onSelectGameFilter}
        onRefresh={onRefreshRemoteStatus}
      />

      {gameMatrix.length > 0 && (
        <Card
          size="small"
          title={
            <Space>
              <span>多游戏 × 双平台（微信 / 抖音）实时战况矩阵</span>
              <Tag color="geekblue" style={{ margin: 0 }}>{gameMatrix.length} 款游戏</Tag>
              {filterGame !== 'all' && (
                <Button size="small" type="link" onClick={() => onSelectGameFilter('all')}>
                  返回全部游戏
                </Button>
              )}
            </Space>
          }
        >
          <Table<UaLiveGamePulseItem>
            size="small"
            rowKey="game_key"
            columns={matrixCols}
            dataSource={gameMatrix}
            pagination={false}
            scroll={{ x: 760 }}
          />
        </Card>
      )}
      {!validTencentOp && hasUnpushedTencentDraft && (
        <Alert
          type="warning"
          showIcon
          message="腾讯闭环一键建组就绪差最后一步：在「账号与密钥中心」让投手微信扫一次实名认证码（扫一次管 15 天）"
          description="扫码完成后，下方计划点「🚀 推腾讯建组」即可全自动在 GameOS 内完成传片、建广告组、挂动态创意与后续 AI 数据优化，无需再跳去 ad.qq.com。"
          action={
            <Button
              type="primary"
              size="small"
              icon={<IdcardOutlined />}
              onClick={() => navigate('/accounts?tab=operators')}
            >
              前往账号中心登记投手 / 扫码 <ArrowRightOutlined />
            </Button>
          }
        />
      )}
      {validTencentOp && (
        <Alert
          type="success"
          showIcon
          message={`✅ 腾讯广告闭环投手「${validTencentOp?.operator_name || '已实名投手'}」实名已生效（剩 ${validTencentOp?.days_remaining ?? 15} 天）`}
          description="现在可直接在下方对腾讯草稿计划点「推腾讯建组」，全自动传片建组并接入 48h 单素材级 AI 赛马优化。"
          action={
            <Button size="small" icon={<IdcardOutlined />} onClick={() => navigate('/accounts?tab=operators')}>
              去账号中心管理 / 续期 <ArrowRightOutlined />
            </Button>
          }
        />
      )}
      {primaryOceanAcc && (
        <Alert
          type={
            primaryOceanReport
              ? primaryOceanReport.ready_to_push
                ? 'success'
                : 'warning'
              : 'info'
          }
          showIcon
          message={
            primaryOceanReport
              ? primaryOceanReport.ready_to_push
                ? `✅ 抖音·巨量引擎主户（${primaryOceanReport.advertiser_id}）已解封就绪 · 现金 ¥${primaryOceanReport.cash_balance_cny.toFixed(2)} · 已绑 ${primaryOceanReport.micro_games.length} 款抖音小游戏`
                : `⏳ 抖音·巨量引擎主户（${primaryOceanReport.advertiser_id}）待就绪：${primaryOceanReport.advertiser_status} · 现金 ¥${primaryOceanReport.cash_balance_cny.toFixed(2)}`
              : `📡 抖音·巨量引擎主户（${primaryOceanAcc.advertiser_id}）现金 ¥${primaryOceanAcc.cash_balance_cny.toFixed(2)}，正在体检主体状态与抖音小游戏资产…`
          }
          description={
            primaryOceanReport ? (
              <Space direction="vertical" size={4} style={{ width: '100%' }}>
                {primaryOceanReport.blockers.length > 0 && (
                  <Text style={{ fontSize: 12 }}>{primaryOceanReport.blockers.join('；')}</Text>
                )}
                <Space size={6} wrap>
                  <Text type="secondary" style={{ fontSize: 12 }}>已关联抖音小游戏资产：</Text>
                  {primaryOceanReport.micro_games.length > 0 ? (
                    primaryOceanReport.micro_games.map((mg) => (
                      <Tag key={mg.instance_id} color={mg.audit_status === 'AUDIT_ACCEPTED' ? 'cyan' : 'gold'} style={{ margin: 0, fontSize: 11 }}>
                        {mg.name} ({mg.app_id}) · {mg.audit_status === 'AUDIT_ACCEPTED' ? '已过审' : mg.audit_status}
                      </Tag>
                    ))
                  ) : (
                    <Text type="secondary" style={{ fontSize: 12 }}>暂未拉到小游戏实例</Text>
                  )}
                </Space>
              </Space>
            ) : undefined
          }
          action={
            <Button
              size="small"
              icon={<ReloadOutlined />}
              loading={checkingOceanId === primaryOceanAcc.id}
              onClick={() => onCheckOceanReadiness(primaryOceanAcc.id)}
            >
              巨量就绪体检
            </Button>
          }
        />
      )}
      {remoteAuditAlerts.map((camp) => {
        const rd = camp.remote_delivery!;
        const isRejected = rd.delivery_badge === 'rejected';
        const rejectedDetails = rd.creatives
          .flatMap((c) => c.rejected_elements.map((e) => `${shortCreativeTagName(c.name, c.dynamic_creative_id)} ${e.element_type}: ${e.reason}`))
          .join('；');
        const pendingElems = Array.from(new Set(rd.creatives.flatMap((c) => c.pending_elements)));
        return (
          <Alert
            key={`remote-audit-${camp.id}`}
            type={isRejected ? 'error' : 'info'}
            showIcon
            icon={isRejected ? <CloseCircleOutlined /> : <ClockCircleOutlined />}
            message={
              isRejected
                ? `🚨 腾讯广告审核拒审：${camp.campaign_name}（广告组 #${rd.remote_campaign_id}）`
                : `⏳ 腾讯广告官方审核中：${camp.campaign_name}（广告组 #${rd.remote_campaign_id} · ¥${(rd.daily_budget_cny ?? camp.daily_budget_cny).toFixed(0)}/天 · 排期 ${rd.begin_date || '—'} ~ ${rd.end_date || '—'}）`
            }
            description={
              <Space direction="vertical" size={6} style={{ width: '100%' }}>
                <Text style={{ fontSize: 12 }}>
                  {isRejected
                    ? `拒审明细：${rejectedDetails || '请检查素材或文案规范后重新提审'}`
                    : `${pendingElems.length ? `文案/封面/组件均已过审，当前仅「${pendingElems.join('、')}」待审` : '广告组已开启，等待创意审核通过后自动起投'}（白天通常 15–60 分钟；23:00 后夜间通常 30–120 分钟或次日 09:00–10:30 完成，期间 ¥0 消耗）`}
                </Text>
                <Space size={6} wrap>
                  {(() => {
                    const alertPlaylist = buildCampaignVideoPlaylist(camp, creativeIndex, creativeRace);
                    return rd.creatives.map((cr, idx) => {
                      const matchedIdx = alertPlaylist.findIndex(
                        (it) =>
                          it.key === cr.dynamic_creative_id ||
                          it.remote_creative_id === cr.dynamic_creative_id ||
                          (cr.creative_id && it.creative_id === cr.creative_id),
                      );
                      const playable = Boolean(onPreviewVideos && matchedIdx >= 0);
                      return (
                        <Tag
                          key={cr.dynamic_creative_id}
                          color={REMOTE_BADGE_COLOR[cr.review_badge]}
                          onClick={
                            playable
                              ? () =>
                                  onPreviewVideos!({
                                    items: alertPlaylist,
                                    activeIndex: matchedIdx >= 0 ? matchedIdx : idx,
                                    contextTitle: camp.campaign_name,
                                  })
                              : undefined
                          }
                          style={{ margin: 0, cursor: playable ? 'pointer' : 'default' }}
                        >
                          {playable ? '▶ ' : `${REMOTE_BADGE_ICON[cr.review_badge]} `}
                          {shortCreativeTagName(cr.name, cr.dynamic_creative_id)}（ID {cr.dynamic_creative_id}）·{' '}
                          {cr.review_label}
                        </Tag>
                      );
                    });
                  })()}
                  <Text type="secondary" style={{ fontSize: 11 }}>
                    实测同步：{new Date(rd.fetched_at).toLocaleTimeString('zh-CN', { hour12: false })}
                  </Text>
                </Space>
              </Space>
            }
            action={
              onRefreshRemoteStatus ? (
                <Button size="small" icon={<ReloadOutlined />} loading={loading} onClick={onRefreshRemoteStatus}>
                  刷新审核状态
                </Button>
              ) : undefined
            }
          />
        );
      })}
      {pendingDecisions.length > 0 && (
        <Card
          size="small"
          title={
            <Space>
              <RobotOutlined style={{ color: '#a78bfa' }} />
              <span>AI 盯盘待审批决策流（Draft-Only · 批复后生效）</span>
              <Tag color="purple">{pendingDecisions.length} 条待你拍板</Tag>
            </Space>
          }
        >
          <Row gutter={[12, 12]}>
            {pendingDecisions.map((dec) => {
              const dt = DECISION_TAG[dec.decision_type] || { label: dec.decision_type, color: 'blue' };
              return (
                <Col xs={24} md={12} key={dec.id}>
                  <Card
                    size="small"
                    style={{
                      borderColor:
                        dec.severity === 'p0' ? 'rgba(239, 68, 68, 0.55)' : 'rgba(139, 92, 246, 0.35)',
                    }}
                  >
                    <Space direction="vertical" size={8} style={{ width: '100%' }}>
                      <Space size={6} wrap>
                        <Tag color={dt.color} style={{ margin: 0 }}>
                          {dt.label}
                        </Tag>
                        <Tag color={UA_PLATFORM_META[dec.platform]?.color} style={{ margin: 0 }}>
                          {UA_PLATFORM_META[dec.platform]?.shortLabel}
                        </Tag>
                        <Text strong>{dec.title}</Text>
                      </Space>
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        {dec.reason}
                      </Text>
                      <Space>
                        <Button
                          size="small"
                          type="primary"
                          icon={<CheckCircleOutlined />}
                          onClick={() => onReviewDecision(dec, 'approve')}
                        >
                          批准执行
                        </Button>
                        <Button
                          size="small"
                          icon={<CloseCircleOutlined />}
                          onClick={() => onReviewDecision(dec, 'reject')}
                        >
                          暂不执行
                        </Button>
                      </Space>
                    </Space>
                  </Card>
                </Col>
              );
            })}
          </Row>
        </Card>
      )}

      <Card
        size="small"
        title={
          <Space>
            <span>全渠道投放计划台账</span>
            <Tag color="blue">在投 {activeCount}</Tag>
            <Tag color="gold">草稿/待启 {draftCount}</Tag>
          </Space>
        }
      >
        <Table<UaCampaignRecord>
          size="small"
          rowKey="id"
          loading={loading}
          columns={campaignCols}
          dataSource={campaigns}
          scroll={{ x: 1180 }}
          pagination={{ pageSize: 10 }}
          locale={{
            emptyText: (
              <Empty description="暂无投放计划：可点击右上角「AI 一键建单（草稿）」或从「🔥 素材晋升池」一键将 V11/V10 爆款送入测款池" />
            ),
          }}
        />
      </Card>

      <Card
        size="small"
        title={
          <Space>
            <FireOutlined style={{ color: '#f97316' }} />
            <span>单素材级真实数据赛马 & AI 迭代建议（动态创意粒度自动回写）</span>
            <Tag color="volcano">{creativeRace.length} 条已归因创意</Tag>
          </Space>
        }
      >
        <Table<UaCreativeRaceItem>
          size="small"
          rowKey={(r) => `${r.advertiser_id}:${r.remote_dynamic_creative_id || r.creative_id}`}
          loading={loading}
          columns={creativeRaceCols}
          dataSource={creativeRace}
          scroll={{ x: 860 }}
          pagination={{ pageSize: 8 }}
          locale={{
            emptyText: (
              <Empty description="开跑投放并点击「拉取线上实时消耗」后，这里会自动展示每条视频的真实 CTR / CPA 与 AI 赢家基因/止损淘汰建议" />
            ),
          }}
        />
      </Card>

      {auditLogs.length > 0 && (
        <Card
          size="small"
          title={
            <Space>
              <AuditOutlined style={{ color: '#38bdf8' }} />
              <span>财务与审批操作审计流水（最近 {auditLogs.length} 条）</span>
            </Space>
          }
        >
          <Table<UaAuditLogRecord>
            size="small"
            rowKey="id"
            columns={auditCols}
            dataSource={auditLogs}
            scroll={{ x: 860 }}
            pagination={{ pageSize: 5 }}
          />
        </Card>
      )}
    </Space>
  );
}
