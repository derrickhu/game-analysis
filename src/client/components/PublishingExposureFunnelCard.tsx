import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Empty,
  Segmented,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import {
  ArrowRightOutlined,
  QuestionCircleOutlined,
  ReloadOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';

import {
  PUBLISHER_PLATFORM_META,
  PUBLISHER_PLATFORM_ORDER,
  type PublisherPlatform,
} from '../../shared/publishing';
import type {
  ExposureFunnelGameRow,
  ExposureFunnelHookRow,
  ExposureFunnelPieceRow,
  ExposureFunnelPlatformRow,
  ExposureFunnelReport,
  ExposureFunnelVideoRow,
} from '../../shared/publishing-exposure-funnel';
import type { PublishingPillarKey } from '../../shared/publishing-executive-summary';
import { fetchJson } from '../fetchJson';
import { GameIcon } from './GameIcon';

const { Text } = Typography;

interface Props {
  onDrillGame: (gameKey: string, targetTab?: string) => void;
  onNavigatePillar: (pillar: PublishingPillarKey, opts?: { subTab?: string; gameKey?: string }) => void;
}

type CardTab = 'videos' | 'hooks' | 'games' | 'platforms';
type Granularity = 'video' | 'piece';
type SortKey = 'effect' | 'plays' | 'eng_rate' | 'game_impact' | 'lift';

const HOOK_VERDICT_TAG: Record<ExposureFunnelHookRow['verdict'], { label: string; color: string }> = {
  winning: { label: '表现较好', color: 'success' },
  rising: { label: '稳定起量', color: 'processing' },
  testing: { label: '样本较少', color: 'default' },
  needs_refresh: { label: '均播偏低', color: 'warning' },
};

const GAME_LEVERAGE_COLOR: Record<ExposureFunnelGameRow['leverage_tag'], string> = {
  ignite_cashcow: 'orange',
  scale_winner: 'success',
  fix_conversion: 'gold',
  steady: 'default',
};

function fmtCount(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n >= 100_000) return `${(n / 10_000).toFixed(1)}万`;
  if (n >= 10_000) return `${(n / 10_000).toFixed(2)}万`;
  return n.toLocaleString();
}

function fmtPct(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return '—';
  return `${(v * 100).toFixed(v >= 0.1 ? 1 : 2)}%`;
}

function fmtShortDate(ts: number): string {
  if (!ts || !Number.isFinite(ts)) return '';
  const d = new Date(ts + 8 * 3600_000);
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${mm}-${dd}`;
}

function VideoThumb({
  coverUrl,
  gameKey,
  gameName,
  size = 'sm',
}: {
  coverUrl: string;
  gameKey: string;
  gameName: string;
  size?: 'sm' | 'md';
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const w = size === 'md' ? 48 : 38;
  const h = size === 'md' ? 62 : 48;

  if (coverUrl && !imgFailed) {
    return (
      <img
        src={coverUrl}
        alt={gameName}
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        style={{
          width: w,
          height: h,
          borderRadius: 6,
          objectFit: 'cover',
          flexShrink: 0,
          border: '1px solid rgba(148, 163, 184, 0.22)',
          background: '#0f172a',
        }}
      />
    );
  }

  return (
    <div
      style={{
        width: w,
        height: h,
        borderRadius: 6,
        flexShrink: 0,
        background: 'rgba(15, 23, 42, 0.85)',
        border: '1px solid rgba(148, 163, 184, 0.18)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {gameKey && gameKey !== 'unmapped' ? (
        <GameIcon gameKey={gameKey} name={gameName} size={size === 'md' ? 28 : 22} />
      ) : (
        <span style={{ fontSize: 11, color: '#64748b' }}>视频</span>
      )}
    </div>
  );
}

export function PublishingExposureFunnelCard({ onDrillGame, onNavigatePillar }: Props) {
  const [loading, setLoading] = useState(false);
  const [report, setReport] = useState<ExposureFunnelReport | null>(null);
  const [view, setView] = useState<CardTab>('videos');
  const [granularity, setGranularity] = useState<Granularity>('video');
  const [sortBy, setSortBy] = useState<SortKey>('effect');
  const [gameFilter, setGameFilter] = useState<string>('all');
  const [platformFilter, setPlatformFilter] = useState<string>('all');
  const [studioOnly, setStudioOnly] = useState<boolean>(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchJson<ExposureFunnelReport>('/api/publishing/exposure-funnel?days=14');
      if (res?.ok) setReport(res);
    } catch {
      // keep silent on transient network error
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const gameOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const v of report?.video_leaderboard || []) {
      if (v.is_studio_game && !map.has(v.game_key)) {
        map.set(v.game_key, v.game_name);
      }
    }
    return [
      { label: '全部游戏', value: 'all' },
      ...Array.from(map.entries()).map(([k, name]) => ({ label: name, value: k })),
    ];
  }, [report?.video_leaderboard]);

  const platformOptions = useMemo(
    () => [
      { label: '全部平台', value: 'all' },
      ...PUBLISHER_PLATFORM_ORDER.map((p) => ({
        label: PUBLISHER_PLATFORM_META[p].shortLabel,
        value: p,
      })),
    ],
    [],
  );

  const filteredVideos = useMemo(() => {
    const list = (report?.video_leaderboard || []).filter((v) => {
      if (studioOnly && !v.is_studio_game) return false;
      if (gameFilter !== 'all' && v.game_key !== gameFilter) return false;
      if (platformFilter !== 'all' && v.platform !== platformFilter) return false;
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'plays') return b.plays - a.plays || b.engagements - a.engagements;
      if (sortBy === 'eng_rate') {
        const ra = a.plays >= 10 && a.engagement_rate !== null ? a.engagement_rate : -1;
        const rb = b.plays >= 10 && b.engagement_rate !== null ? b.engagement_rate : -1;
        return rb - ra || b.engagements - a.engagements || b.plays - a.plays;
      }
      if (sortBy === 'game_impact') {
        return (
          b.attributed_users - a.attributed_users ||
          b.game_wx_search_48h - a.game_wx_search_48h ||
          b.game_rev_per_100_new_cny - a.game_rev_per_100_new_cny ||
          b.plays - a.plays
        );
      }
      if (sortBy === 'lift') {
        const la = a.lift_vs_game_avg ?? -1;
        const lb = b.lift_vs_game_avg ?? -1;
        return lb - la || b.plays - a.plays;
      }
      return b.effect_score - a.effect_score || b.plays - a.plays;
    });
  }, [report?.video_leaderboard, studioOnly, gameFilter, platformFilter, sortBy]);

  const filteredPieces = useMemo(() => {
    const list = (report?.piece_leaderboard || []).filter((p) => {
      if (studioOnly && !p.is_studio_game) return false;
      if (gameFilter !== 'all' && p.game_key !== gameFilter) return false;
      if (
        platformFilter !== 'all' &&
        !p.published_platforms.includes(platformFilter as PublisherPlatform)
      ) {
        return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'plays') return b.total_plays - a.total_plays || b.total_engagements - a.total_engagements;
      if (sortBy === 'eng_rate') {
        const ra = a.total_plays >= 10 && a.engagement_rate !== null ? a.engagement_rate : -1;
        const rb = b.total_plays >= 10 && b.engagement_rate !== null ? b.engagement_rate : -1;
        return rb - ra || b.total_engagements - a.total_engagements;
      }
      if (sortBy === 'game_impact') {
        return (
          b.attributed_users - a.attributed_users ||
          b.game_wx_search_48h - a.game_wx_search_48h ||
          b.game_rev_per_100_new_cny - a.game_rev_per_100_new_cny ||
          b.total_plays - a.total_plays
        );
      }
      return b.effect_score - a.effect_score || b.total_plays - a.total_plays;
    });
  }, [report?.piece_leaderboard, studioOnly, gameFilter, platformFilter, sortBy]);

  const maxVideoPlays = useMemo(
    () => Math.max(1, ...filteredVideos.map((v) => v.plays)),
    [filteredVideos],
  );
  const maxPiecePlays = useMemo(
    () => Math.max(1, ...filteredPieces.map((p) => p.total_plays)),
    [filteredPieces],
  );

  const videoCols: ColumnsType<ExposureFunnelVideoRow> = [
    {
      title: '#',
      key: 'rank',
      width: 44,
      align: 'center',
      render: (_, __, idx) => (
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: 22,
            height: 22,
            borderRadius: 6,
            fontSize: 12,
            fontWeight: 700,
            fontVariantNumeric: 'tabular-nums',
            background:
              idx === 0
                ? 'rgba(251, 191, 36, 0.18)'
                : idx === 1
                  ? 'rgba(148, 163, 184, 0.2)'
                  : idx === 2
                    ? 'rgba(217, 119, 6, 0.18)'
                    : 'transparent',
            color: idx === 0 ? '#fbbf24' : idx === 1 ? '#e2e8f0' : idx === 2 ? '#f59e0b' : '#64748b',
          }}
        >
          {idx + 1}
        </span>
      ),
    },
    {
      title: '视频与归属',
      key: 'video',
      width: 340,
      render: (_, r) => {
        const dt = fmtShortDate(r.create_time);
        return (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <VideoThumb coverUrl={r.cover_url} gameKey={r.game_key} gameName={r.game_name} />
            <div style={{ minWidth: 0, flex: 1 }}>
              <Text
                strong
                style={{ display: 'block', fontSize: 13, color: '#f1f5f9', lineHeight: 1.35 }}
                ellipsis={{ tooltip: r.title }}
              >
                {r.title}
              </Text>
              <Space size={6} wrap style={{ marginTop: 4 }}>
                {r.is_studio_game ? (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, color: '#cbd5e1' }}>
                    <GameIcon gameKey={r.game_key} name={r.game_name} size={14} />
                    {r.game_name}
                  </span>
                ) : (
                  <Tag style={{ margin: 0, fontSize: 11 }}>未归属旧贴</Tag>
                )}
                <Tag color={r.platform_color} style={{ margin: 0, fontSize: 11, lineHeight: '18px' }}>
                  {r.platform_label}
                </Tag>
                <span style={{ fontSize: 11, color: '#94a3b8' }}>{r.gene_label}</span>
                {dt && <span style={{ fontSize: 11, color: '#64748b' }}>{dt}</span>}
              </Space>
            </div>
          </div>
        );
      },
    },
    {
      title: '播放量',
      key: 'plays',
      width: 170,
      render: (_, r) => {
        const pct = Math.max(r.plays > 0 ? 6 : 0, Math.round((r.plays / maxVideoPlays) * 100));
        return (
          <div style={{ fontVariantNumeric: 'tabular-nums' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 6 }}>
              <Text strong style={{ fontSize: 14, color: r.plays > 0 ? '#f8fafc' : '#64748b' }}>
                {fmtCount(r.plays)}
              </Text>
              {r.lift_vs_game_avg !== null && (
                <Tooltip title={`高于或低于《${r.game_name}》已发视频均播（${r.game_avg_plays} 播）的倍数`}>
                  <span
                    style={{
                      fontSize: 11,
                      color: r.lift_vs_game_avg >= 1.5 ? '#34d399' : r.lift_vs_game_avg >= 1 ? '#94a3b8' : '#64748b',
                    }}
                  >
                    {r.lift_vs_game_avg.toFixed(1)}×均值
                  </span>
                </Tooltip>
              )}
            </div>
            <div
              style={{
                marginTop: 5,
                height: 5,
                borderRadius: 999,
                background: 'rgba(148, 163, 184, 0.14)',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  width: `${pct}%`,
                  height: '100%',
                  borderRadius: 999,
                  background: r.plays >= 200 ? '#38bdf8' : '#64748b',
                }}
              />
            </div>
          </div>
        );
      },
    },
    {
      title: '互动与互动率',
      key: 'eng',
      width: 150,
      render: (_, r) => (
        <div style={{ fontVariantNumeric: 'tabular-nums' }}>
          <div>
            <Text style={{ fontSize: 13, color: '#e2e8f0' }}>{r.engagements}</Text>
            <Text style={{ fontSize: 11, color: '#38bdf8', marginLeft: 6 }}>{fmtPct(r.engagement_rate)}</Text>
          </div>
          <Text type="secondary" style={{ fontSize: 11 }}>
            赞 {r.likes} · 评 {r.comments} · 藏 {r.favs}
          </Text>
        </div>
      ),
    },
    {
      title: (
        <Tooltip title="直归因进游为该片口令/创意明确归因到的新玩家；百新收入与48h搜一搜为该游戏整体表现参考，用于判断曝光是否落在高变现游戏上">
          <span>
            游戏效果 <QuestionCircleOutlined style={{ fontSize: 11, color: '#64748b' }} />
          </span>
        </Tooltip>
      ),
      key: 'game_effect',
      width: 195,
      render: (_, r) => {
        if (!r.is_studio_game) {
          return <Text type="secondary" style={{ fontSize: 12 }}>非工作室游戏</Text>;
        }
        return (
          <Space direction="vertical" size={2} style={{ fontVariantNumeric: 'tabular-nums' }}>
            {r.attributed_users > 0 ? (
              <Tag color="success" style={{ margin: 0, fontWeight: 600 }}>
                直归因进游 +{r.attributed_users} 人
              </Tag>
            ) : (
              <Text style={{ fontSize: 12, color: '#cbd5e1' }}>
                该游百新{' '}
                <strong style={{ color: r.game_rev_per_100_new_cny >= 15 ? '#34d399' : '#e2e8f0' }}>
                  ¥{r.game_rev_per_100_new_cny.toFixed(1)}
                </strong>
              </Text>
            )}
            <Text type="secondary" style={{ fontSize: 11 }}>
              {r.attributed_users > 0 ? `百新 ¥${r.game_rev_per_100_new_cny.toFixed(1)} · ` : ''}
              48h 搜一搜 {r.game_wx_search_48h} · 新增 {r.game_new_48h}
            </Text>
          </Space>
        );
      },
    },
    {
      title: '',
      key: 'go',
      width: 78,
      align: 'right',
      render: (_, r) =>
        r.is_studio_game ? (
          <Button
            size="small"
            type="link"
            style={{ padding: 0 }}
            onClick={() => onDrillGame(r.game_key, 'content_pipe')}
          >
            去管线
          </Button>
        ) : null,
    },
  ];

  const pieceCols: ColumnsType<ExposureFunnelPieceRow> = [
    {
      title: '#',
      key: 'rank',
      width: 44,
      align: 'center',
      render: (_, __, idx) => (
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: 22,
            height: 22,
            borderRadius: 6,
            fontSize: 12,
            fontWeight: 700,
            color: idx < 3 ? '#fbbf24' : '#64748b',
          }}
        >
          {idx + 1}
        </span>
      ),
    },
    {
      title: '母片与跨平台分布',
      key: 'piece',
      width: 380,
      render: (_, r) => (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <VideoThumb coverUrl={r.cover_url} gameKey={r.game_key} gameName={r.game_name} />
          <div style={{ minWidth: 0, flex: 1 }}>
            <Text strong style={{ display: 'block', fontSize: 13, color: '#f1f5f9' }} ellipsis={{ tooltip: r.title }}>
              {r.title}
            </Text>
            <Space size={6} wrap style={{ marginTop: 4 }}>
              {r.is_studio_game && (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, color: '#cbd5e1' }}>
                  <GameIcon gameKey={r.game_key} name={r.game_name} size={14} />
                  {r.game_name}
                </span>
              )}
              <span style={{ fontSize: 11, color: '#94a3b8' }}>{r.gene_label}</span>
            </Space>
            <div style={{ marginTop: 5, display: 'flex', flexWrap: 'wrap', gap: 4 }}>
              {r.platform_breakdown.map((pb) => (
                <Tag key={pb.platform} color={pb.tag_color} style={{ margin: 0, fontSize: 11, lineHeight: '18px' }}>
                  {pb.short_label} {fmtCount(pb.plays)}
                </Tag>
              ))}
              {r.is_studio_game && r.missing_platforms.length > 0 && (
                <span style={{ fontSize: 11, color: '#64748b', lineHeight: '20px' }}>
                  未发：{r.missing_platforms.map((p) => PUBLISHER_PLATFORM_META[p].shortLabel).join('、')}
                </span>
              )}
            </div>
          </div>
        </div>
      ),
    },
    {
      title: '跨平台总播',
      key: 'total_plays',
      width: 155,
      render: (_, r) => {
        const pct = Math.max(r.total_plays > 0 ? 6 : 0, Math.round((r.total_plays / maxPiecePlays) * 100));
        return (
          <div style={{ fontVariantNumeric: 'tabular-nums' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
              <Text strong style={{ fontSize: 14, color: '#f8fafc' }}>
                {fmtCount(r.total_plays)}
              </Text>
              <Text type="secondary" style={{ fontSize: 11 }}>
                {r.published_platforms.length}/5 平台
              </Text>
            </div>
            <div
              style={{
                marginTop: 5,
                height: 5,
                borderRadius: 999,
                background: 'rgba(148, 163, 184, 0.14)',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  width: `${pct}%`,
                  height: '100%',
                  borderRadius: 999,
                  background: '#38bdf8',
                }}
              />
            </div>
          </div>
        );
      },
    },
    {
      title: '总互动',
      key: 'eng',
      width: 120,
      render: (_, r) => (
        <div style={{ fontVariantNumeric: 'tabular-nums' }}>
          <Text style={{ fontSize: 13 }}>{r.total_engagements}</Text>
          <Text style={{ fontSize: 11, color: '#38bdf8', marginLeft: 6 }}>{fmtPct(r.engagement_rate)}</Text>
        </div>
      ),
    },
    {
      title: '游戏效果',
      key: 'game_effect',
      width: 185,
      render: (_, r) =>
        r.is_studio_game ? (
          <Space direction="vertical" size={2} style={{ fontVariantNumeric: 'tabular-nums' }}>
            {r.attributed_users > 0 ? (
              <Tag color="success" style={{ margin: 0, fontWeight: 600 }}>
                直归因进游 +{r.attributed_users} 人
              </Tag>
            ) : (
              <Text style={{ fontSize: 12, color: '#cbd5e1' }}>
                该游百新 <strong>¥{r.game_rev_per_100_new_cny.toFixed(1)}</strong>
              </Text>
            )}
            <Text type="secondary" style={{ fontSize: 11 }}>
              48h 搜一搜 {r.game_wx_search_48h} · 新增 {r.game_new_48h}
            </Text>
          </Space>
        ) : (
          <Text type="secondary" style={{ fontSize: 12 }}>非工作室游戏</Text>
        ),
    },
    {
      title: '',
      key: 'go',
      width: 82,
      align: 'right',
      render: (_, r) =>
        r.is_studio_game ? (
          <Button
            size="small"
            type="link"
            style={{ padding: 0 }}
            onClick={() => onDrillGame(r.game_key, 'content_pipe')}
          >
            {r.missing_platforms.length > 0 ? '补发平台' : '去管线'}
          </Button>
        ) : null,
    },
  ];

  const hookCols: ColumnsType<ExposureFunnelHookRow> = [
    {
      title: '题材方向',
      key: 'gene',
      width: 210,
      render: (_, r) => (
        <Space direction="vertical" size={2}>
          <Space size={6} wrap>
            <Tag color={r.color} style={{ margin: 0 }}>
              {r.short_label}
            </Tag>
            <Tag color={HOOK_VERDICT_TAG[r.verdict].color} style={{ margin: 0 }}>
              {HOOK_VERDICT_TAG[r.verdict].label}
            </Tag>
          </Space>
          <Text type="secondary" style={{ fontSize: 11 }}>
            {r.formula}
          </Text>
        </Space>
      ),
    },
    {
      title: '篇数 / 总播',
      key: 'plays',
      width: 115,
      align: 'right',
      render: (_, r) => (
        <div style={{ fontVariantNumeric: 'tabular-nums' }}>
          <Text strong style={{ color: '#f8fafc', fontSize: 13, display: 'block' }}>
            {fmtCount(r.total_plays)}
          </Text>
          <Text type="secondary" style={{ fontSize: 11 }}>
            {r.posts} 篇
          </Text>
        </div>
      ),
    },
    {
      title: '篇均播放',
      dataIndex: 'avg_plays',
      width: 92,
      align: 'right',
      render: (v: number) => (
        <Text strong style={{ color: v >= 150 ? '#34d399' : v >= 75 ? '#38bdf8' : '#cbd5e1' }}>
          {fmtCount(v)}
        </Text>
      ),
    },
    {
      title: '互动 / 率',
      key: 'eng',
      width: 105,
      align: 'right',
      render: (_, r) => (
        <div style={{ fontVariantNumeric: 'tabular-nums' }}>
          <Text>{r.engagements}</Text>
          <Text type="secondary" style={{ fontSize: 11, display: 'block' }}>
            {fmtPct(r.engagement_rate)}
          </Text>
        </div>
      ),
    },
    {
      title: '当前最高播放样本与建议',
      key: 'top',
      render: (_, r) => (
        <Space direction="vertical" size={2}>
          {r.top_post ? (
            <Space size={6} wrap>
              <Tag color={PUBLISHER_PLATFORM_META[r.top_post.platform]?.tagColor} style={{ margin: 0 }}>
                {PUBLISHER_PLATFORM_META[r.top_post.platform]?.shortLabel}
              </Tag>
              <Text style={{ fontSize: 12 }} ellipsis={{ tooltip: r.top_post.title }}>
                {r.top_post.title.slice(0, 26)}
              </Text>
              <Text strong style={{ fontSize: 12, color: '#38bdf8' }}>
                {fmtCount(r.top_post.plays)} 播
              </Text>
            </Space>
          ) : (
            <Text type="secondary" style={{ fontSize: 12 }}>
              暂无样本
            </Text>
          )}
          <Text type="secondary" style={{ fontSize: 11 }}>
            {r.action_hint}
          </Text>
        </Space>
      ),
    },
  ];

  const gameCols: ColumnsType<ExposureFunnelGameRow> = [
    {
      title: '游戏',
      key: 'game',
      width: 155,
      render: (_, r) => (
        <Space size={8}>
          <GameIcon gameKey={r.game_key} name={r.display_name} size={22} />
          <Text strong>{r.display_name}</Text>
        </Space>
      ),
    },
    {
      title: '14d 百新收入',
      dataIndex: 'rev_per_100_new_cny',
      width: 110,
      align: 'right',
      render: (v: number) => (
        <Text strong style={{ color: v >= 15 ? '#34d399' : v >= 8 ? '#38bdf8' : '#94a3b8' }}>
          ¥{v.toFixed(2)}
        </Text>
      ),
    },
    {
      title: '官号播放',
      key: 'exp',
      width: 130,
      align: 'right',
      render: (_, r) => (
        <div style={{ fontVariantNumeric: 'tabular-nums' }}>
          <Text strong style={{ color: r.official_plays === 0 ? '#f97316' : '#f8fafc', display: 'block' }}>
            {fmtCount(r.official_plays)} 播
          </Text>
          <Text type="secondary" style={{ fontSize: 11 }}>
            {r.official_posts} 篇 · 母带 {r.kit_videos}
          </Text>
        </div>
      ),
    },
    {
      title: '48h 新增 / 搜一搜',
      key: 'pulse48',
      width: 125,
      align: 'right',
      render: (_, r) => (
        <div style={{ fontVariantNumeric: 'tabular-nums' }}>
          <Text style={{ display: 'block' }}>{r.new_48h} 新</Text>
          <Text type="secondary" style={{ fontSize: 11 }}>
            搜一搜 {r.wx_search_48h}
          </Text>
        </div>
      ),
    },
    {
      title: '当前状态与下一步',
      key: 'action',
      render: (_, r) => (
        <Space direction="vertical" size={2}>
          <Tag color={GAME_LEVERAGE_COLOR[r.leverage_tag]} style={{ margin: 0 }}>
            {r.leverage_label}
          </Tag>
          <Text type="secondary" style={{ fontSize: 11 }}>
            {r.action_note}
          </Text>
        </Space>
      ),
    },
    {
      title: '',
      key: 'go',
      width: 82,
      align: 'right',
      render: (_, r) => (
        <Button
          size="small"
          type="link"
          icon={<ArrowRightOutlined />}
          onClick={() => onDrillGame(r.game_key, 'content_pipe')}
        >
          去发片
        </Button>
      ),
    },
  ];

  const platCols: ColumnsType<ExposureFunnelPlatformRow> = [
    {
      title: '平台 / 账号',
      key: 'plat',
      width: 185,
      render: (_, r) => (
        <Space size={6} wrap>
          <Tag color={r.tag_color} style={{ margin: 0 }}>
            {r.short_label}
          </Tag>
          <Text strong>{r.nickname}</Text>
          {!r.online && (
            <Tag color="error" icon={<WarningOutlined />} style={{ margin: 0 }}>
              离线
            </Tag>
          )}
        </Space>
      ),
    },
    { title: '工作室篇数', dataIndex: 'posts', align: 'right', width: 92 },
    {
      title: '累计播放',
      dataIndex: 'plays',
      align: 'right',
      width: 105,
      render: (v: number) => <Text strong>{fmtCount(v)}</Text>,
    },
    {
      title: '篇均播放',
      dataIndex: 'avg_plays',
      align: 'right',
      width: 92,
      render: (v: number) => (
        <Text strong style={{ color: v >= 120 ? '#34d399' : v >= 25 ? '#38bdf8' : '#94a3b8' }}>
          {fmtCount(v)}
        </Text>
      ),
    },
    {
      title: '互动 / 率',
      key: 'eng',
      align: 'right',
      width: 115,
      render: (_, r) => (
        <span>
          {r.engagements}（{fmtPct(r.engagement_rate)}）
        </span>
      ),
    },
    {
      title: '通道状态',
      dataIndex: 'status_warning',
      render: (w: string, r) =>
        w ? (
          <Text style={{ fontSize: 12, color: r.online ? '#cbd5e1' : '#f87171' }}>{w}</Text>
        ) : (
          <Text type="secondary" style={{ fontSize: 12 }}>
            正常保活中
          </Text>
        ),
    },
  ];

  const t = report?.totals;
  const top3Videos = granularity === 'video' ? filteredVideos.slice(0, 3) : [];
  const top3Pieces = granularity === 'piece' ? filteredPieces.slice(0, 3) : [];

  return (
    <Card
      size="small"
      loading={loading && !report}
      title={
        <Space wrap size={10}>
          <span style={{ fontWeight: 700, fontSize: 15, color: '#f8fafc' }}>
            内容效果排行与游戏转化
          </span>
          {t && (
            <Space size={10} wrap style={{ fontSize: 12, fontWeight: 400, color: '#94a3b8', fontVariantNumeric: 'tabular-nums' }}>
              <span>
                工作室视频 <strong style={{ color: '#e2e8f0' }}>{t.studio_posts}</strong> 篇 ·{' '}
                <strong style={{ color: '#e2e8f0' }}>{fmtCount(t.studio_plays)}</strong> 播
              </span>
              <span>·</span>
              <span>
                48h 微信搜一搜 <strong style={{ color: '#34d399' }}>{t.wx_search_48h}</strong> 人
              </span>
              {t.direct_attributed_users > 0 && (
                <>
                  <span>·</span>
                  <span>
                    口令直归因 <strong style={{ color: '#34d399' }}>+{t.direct_attributed_users}</strong> 人
                  </span>
                </>
              )}
              {t.yod_growth_pct !== null && (
                <>
                  <span>·</span>
                  <span>
                    今日新增 <strong style={{ color: '#e2e8f0' }}>{t.today_new_users}</strong>（较昨同时段{' '}
                    <span style={{ color: t.yod_growth_pct >= 0 ? '#34d399' : '#f59e0b' }}>
                      {t.yod_growth_pct >= 0 ? '+' : ''}
                      {(t.yod_growth_pct * 100).toFixed(0)}%
                    </span>
                    ）
                  </span>
                </>
              )}
            </Space>
          )}
        </Space>
      }
      extra={
        <Space wrap size={8}>
          <Segmented
            size="small"
            value={view}
            onChange={(v) => setView(v as CardTab)}
            options={[
              { label: '视频排行', value: 'videos' },
              { label: '按题材', value: 'hooks' },
              { label: '按游戏', value: 'games' },
              { label: '按平台', value: 'platforms' },
            ]}
          />
          <Button
            size="small"
            onClick={() => onNavigatePillar('content', { subTab: 'dispatch' })}
          >
            排片管理
          </Button>
          <Button size="small" icon={<ReloadOutlined />} loading={loading} onClick={() => void load()} />
        </Space>
      }
    >
      <Space direction="vertical" size={12} style={{ width: '100%' }}>
        {t && t.offline_platforms.length > 0 && (
          <Alert
            type="warning"
            showIcon
            message={`${t.offline_platforms.map((p) => p.label).join('、')} 登录态已过期，需扫码续期以免定时任务超时`}
            action={
              <Button
                size="small"
                type="primary"
                onClick={() => onNavigatePillar('content', { subTab: 'dispatch' })}
              >
                去续期
              </Button>
            }
          />
        )}

        {view === 'videos' && (
          <>
            {/* 极简一行控制条：颗粒度 + 排序 + 筛选 */}
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 10,
                paddingBottom: 2,
              }}
            >
              <Space wrap size={8}>
                <Segmented
                  size="small"
                  value={granularity}
                  onChange={(v) => {
                    const next = v as Granularity;
                    setGranularity(next);
                    if (next === 'piece' && sortBy === 'lift') setSortBy('effect');
                  }}
                  options={[
                    { label: '单条视频', value: 'video' },
                    { label: '按母片合并', value: 'piece' },
                  ]}
                />
                <Select
                  size="small"
                  value={sortBy}
                  onChange={(v) => setSortBy(v as SortKey)}
                  style={{ width: 146 }}
                  options={[
                    { label: '排序：综合游戏效果', value: 'effect' },
                    { label: '排序：播放量最高', value: 'plays' },
                    { label: '排序：互动率最高', value: 'eng_rate' },
                    { label: '排序：进游/搜一搜', value: 'game_impact' },
                    ...(granularity === 'video' ? [{ label: '排序：超均值倍率', value: 'lift' }] : []),
                  ]}
                />
              </Space>

              <Space wrap size={8}>
                <Select
                  size="small"
                  value={gameFilter}
                  onChange={setGameFilter}
                  options={gameOptions}
                  style={{ width: 126 }}
                />
                <Select
                  size="small"
                  value={platformFilter}
                  onChange={setPlatformFilter}
                  options={platformOptions}
                  style={{ width: 106 }}
                />
                <Tooltip title="自动过滤账号里与本工作室游戏无关的历史旧贴，避免干扰排行">
                  <Space size={6} style={{ fontSize: 12, color: '#94a3b8' }}>
                    <Switch size="small" checked={studioOnly} onChange={setStudioOnly} />
                    <span>
                      仅工作室游戏
                      {studioOnly && t && t.unmapped_posts > 0 ? `（已过滤 ${t.unmapped_posts} 条旧贴）` : ''}
                    </span>
                  </Space>
                </Tooltip>
              </Space>
            </div>

            {/* Top 3 简洁速览卡（仅数据，无废话文案） */}
            {granularity === 'video' && top3Videos.length > 0 && (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
                  gap: 10,
                }}
              >
                {top3Videos.map((v, idx) => (
                  <div
                    key={v.row_key}
                    style={{
                      padding: '12px 14px',
                      borderRadius: 10,
                      background: 'rgba(15, 23, 42, 0.56)',
                      border:
                        idx === 0
                          ? '1px solid rgba(56, 189, 248, 0.36)'
                          : '1px solid rgba(148, 163, 184, 0.16)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 10,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
                      <VideoThumb coverUrl={v.cover_url} gameKey={v.game_key} gameName={v.game_name} size="md" />
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                          <span
                            style={{
                              fontSize: 11,
                              fontWeight: 700,
                              color: idx === 0 ? '#fbbf24' : '#94a3b8',
                            }}
                          >
                            TOP {idx + 1}
                          </span>
                          <Tag color={v.platform_color} style={{ margin: 0, fontSize: 11, lineHeight: '18px' }}>
                            {v.platform_label}
                          </Tag>
                          <span style={{ fontSize: 11, color: '#94a3b8' }}>{v.game_name}</span>
                        </div>
                        <Text
                          strong
                          style={{ display: 'block', fontSize: 13, color: '#f1f5f9', lineHeight: 1.35 }}
                          ellipsis={{ tooltip: v.title }}
                        >
                          {v.title}
                        </Text>
                      </div>
                    </div>

                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: '1fr 1fr 1.2fr',
                        gap: 8,
                        paddingTop: 8,
                        borderTop: '1px solid rgba(148, 163, 184, 0.12)',
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      <div>
                        <div style={{ fontSize: 11, color: '#64748b' }}>播放</div>
                        <div style={{ fontSize: 15, fontWeight: 700, color: '#f8fafc' }}>{fmtCount(v.plays)}</div>
                      </div>
                      <div>
                        <div style={{ fontSize: 11, color: '#64748b' }}>互动</div>
                        <div style={{ fontSize: 14, fontWeight: 600, color: '#e2e8f0' }}>
                          {v.engagements}
                          <span style={{ fontSize: 11, color: '#38bdf8', marginLeft: 4 }}>
                            {fmtPct(v.engagement_rate)}
                          </span>
                        </div>
                      </div>
                      <div>
                        <div style={{ fontSize: 11, color: '#64748b' }}>
                          {v.attributed_users > 0 ? '直归因进游' : '游戏百新 / 48h搜'}
                        </div>
                        <div style={{ fontSize: 13, fontWeight: 600, color: '#34d399' }}>
                          {v.attributed_users > 0
                            ? `+${v.attributed_users} 人`
                            : `¥${v.game_rev_per_100_new_cny.toFixed(1)} · ${v.game_wx_search_48h}人`}
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {granularity === 'piece' && top3Pieces.length > 0 && (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
                  gap: 10,
                }}
              >
                {top3Pieces.map((p, idx) => (
                  <div
                    key={p.piece_key}
                    style={{
                      padding: '12px 14px',
                      borderRadius: 10,
                      background: 'rgba(15, 23, 42, 0.56)',
                      border:
                        idx === 0
                          ? '1px solid rgba(56, 189, 248, 0.36)'
                          : '1px solid rgba(148, 163, 184, 0.16)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 10,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
                      <VideoThumb coverUrl={p.cover_url} gameKey={p.game_key} gameName={p.game_name} size="md" />
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                          <span style={{ fontSize: 11, fontWeight: 700, color: idx === 0 ? '#fbbf24' : '#94a3b8' }}>
                            TOP {idx + 1}
                          </span>
                          <span style={{ fontSize: 11, color: '#cbd5e1' }}>{p.game_name}</span>
                          <span style={{ fontSize: 11, color: '#64748b' }}>{p.published_platforms.length}/5 平台</span>
                        </div>
                        <Text
                          strong
                          style={{ display: 'block', fontSize: 13, color: '#f1f5f9', lineHeight: 1.35 }}
                          ellipsis={{ tooltip: p.title }}
                        >
                          {p.title}
                        </Text>
                      </div>
                    </div>
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: '1fr 1fr 1.2fr',
                        gap: 8,
                        paddingTop: 8,
                        borderTop: '1px solid rgba(148, 163, 184, 0.12)',
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      <div>
                        <div style={{ fontSize: 11, color: '#64748b' }}>跨平台总播</div>
                        <div style={{ fontSize: 15, fontWeight: 700, color: '#f8fafc' }}>{fmtCount(p.total_plays)}</div>
                      </div>
                      <div>
                        <div style={{ fontSize: 11, color: '#64748b' }}>总互动</div>
                        <div style={{ fontSize: 14, fontWeight: 600, color: '#e2e8f0' }}>
                          {p.total_engagements}
                          <span style={{ fontSize: 11, color: '#38bdf8', marginLeft: 4 }}>
                            {fmtPct(p.engagement_rate)}
                          </span>
                        </div>
                      </div>
                      <div>
                        <div style={{ fontSize: 11, color: '#64748b' }}>
                          {p.attributed_users > 0 ? '直归因进游' : '游戏百新 / 48h搜'}
                        </div>
                        <div style={{ fontSize: 13, fontWeight: 600, color: '#34d399' }}>
                          {p.attributed_users > 0
                            ? `+${p.attributed_users} 人`
                            : `¥${p.game_rev_per_100_new_cny.toFixed(1)} · ${p.game_wx_search_48h}人`}
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* 主排行榜 */}
            {granularity === 'video' ? (
              filteredVideos.length === 0 ? (
                <Empty description="当前筛选下暂无已回流视频数据" image={Empty.PRESENTED_IMAGE_SIMPLE} />
              ) : (
                <Table<ExposureFunnelVideoRow>
                  size="small"
                  rowKey="row_key"
                  pagination={{ pageSize: 10, hideOnSinglePage: true, showSizeChanger: false }}
                  columns={videoCols}
                  dataSource={filteredVideos}
                  scroll={{ x: 860 }}
                />
              )
            ) : filteredPieces.length === 0 ? (
              <Empty description="当前筛选下暂无母片数据" image={Empty.PRESENTED_IMAGE_SIMPLE} />
            ) : (
              <Table<ExposureFunnelPieceRow>
                size="small"
                rowKey="piece_key"
                pagination={{ pageSize: 10, hideOnSinglePage: true, showSizeChanger: false }}
                columns={pieceCols}
                dataSource={filteredPieces}
                scroll={{ x: 860 }}
              />
            )}
          </>
        )}

        {view === 'hooks' && (
          <Table<ExposureFunnelHookRow>
            size="small"
            rowKey="gene_key"
            pagination={false}
            columns={hookCols}
            dataSource={report?.hook_leaderboard || []}
            scroll={{ x: 820 }}
          />
        )}

        {view === 'games' && (
          <Table<ExposureFunnelGameRow>
            size="small"
            rowKey="game_key"
            pagination={{ pageSize: 8, hideOnSinglePage: true }}
            columns={gameCols}
            dataSource={report?.game_opportunity_matrix || []}
            scroll={{ x: 820 }}
          />
        )}

        {view === 'platforms' && (
          <Table<ExposureFunnelPlatformRow>
            size="small"
            rowKey="platform"
            pagination={false}
            columns={platCols}
            dataSource={report?.platform_funnel || []}
            scroll={{ x: 820 }}
          />
        )}
      </Space>
    </Card>
  );
}
