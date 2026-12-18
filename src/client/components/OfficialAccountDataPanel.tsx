import { useMemo, useState, type ReactNode } from 'react';
import {
  Button,
  Card,
  Col,
  Collapse,
  Empty,
  Input,
  Modal,
  Row,
  Segmented,
  Space,
  Statistic,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  ClockCircleOutlined,
  FireOutlined,
  LeftOutlined,
  PictureOutlined,
  PlayCircleFilled,
  PlayCircleOutlined,
  ReloadOutlined,
  RightOutlined,
  RobotOutlined,
  SafetyCertificateOutlined,
  SearchOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';

import { evaluateChannelSessionHealth } from '../../shared/channel-session-health';
import { ALL_GAMES } from '../../shared/games';
import {
  PUBLISHER_PLATFORM_META,
  PUBLISHER_PLATFORM_ORDER,
  type PromoCreativeRecord,
  type PublisherPlatform,
  type WxChannelsOverviewResponse,
} from '../../shared/publishing';
import { GameIcon } from './GameIcon';

const { Text, Paragraph } = Typography;

const SHANGHAI_OFFSET_MS = 8 * 3600 * 1000;

const UA_CANDIDATE_THRESHOLD: Record<PublisherPlatform, number> = {
  kuaishou: 2000,
  wx_channels: 350,
  xiaohongshu: 300,
  douyin: 300,
  bilibili: 300,
};

function fmtShanghaiDateTime(epochMs: number | null | undefined): string {
  if (!epochMs || !Number.isFinite(epochMs) || epochMs <= 0) return '—';
  const d = new Date(epochMs + SHANGHAI_OFFSET_MS);
  const mo = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${mo}-${day} ${hh}:${mm}`;
}

function fmtNum(n: number): string {
  return Number(n || 0).toLocaleString('zh-CN');
}

function normalizeTitleKey(raw: string): string {
  return String(raw || '')
    .replace(/[\s\p{P}\p{S}]+/gu, '')
    .toLowerCase()
    .slice(0, 14);
}

function openGlobalIdentityGuard(platform?: PublisherPlatform) {
  window.dispatchEvent(new CustomEvent('gameos:open-identity-guard', { detail: { platform } }));
}

interface PreviewableItem {
  key: string;
  platform: PublisherPlatform;
  nickname: string;
  game_key: string;
  game_name: string;
  title: string;
  description: string;
  video_url: string;
  cover_url: string;
  creative_id: string;
  time_label: string;
  time_kind: 'published' | 'scheduled';
  plays?: number;
  likes?: number;
  comments?: number;
  favs?: number;
  shares?: number;
  engRate?: number;
  uaTier?: 'top' | 'high' | 'watch';
}

interface TopPostRow extends PreviewableItem {
  publishedAtMs: number;
  plays: number;
  likes: number;
  comments: number;
  favs: number;
  shares: number;
  engRate: number;
  uaTier: 'top' | 'high' | 'watch';
}

interface UpcomingRow extends PreviewableItem {
  id: number;
  scheduled_at: string;
  status: string;
}

interface Props {
  channelsOverview: WxChannelsOverviewResponse | null;
  allCreatives?: PromoCreativeRecord[];
  loading?: boolean;
  onRefresh: () => void;
  /** 仅在紧急人工介入时折叠展开的旧版发布控制台 */
  manualFallbackNode?: ReactNode;
}

/**
 * AI 原生「官号核心数据看板」（纯数据 + 极顺手交互）：
 * - 点击顶部 5 张平台卡即可联动筛选榜单与排期；
 * - 作品榜完整展示「投放/发布时间」、游戏图标、播放与互动率，支持按播放/按最新一键切换；
 * - 点击任意已发作品或 AI 未来排期行，直接在浏览器弹窗内原地播放高清视频（支持上一条/下一条连播）。
 */
export function OfficialAccountDataPanel({
  channelsOverview,
  allCreatives = [],
  loading = false,
  onRefresh,
  manualFallbackNode,
}: Props) {
  const [platformFilter, setPlatformFilter] = useState<PublisherPlatform | 'all'>('all');
  const [sortBy, setSortBy] = useState<'plays' | 'time'>('plays');
  const [searchText, setSearchText] = useState('');
  const [previewList, setPreviewList] = useState<PreviewableItem[]>([]);
  const [previewIdx, setPreviewIdx] = useState<number>(-1);

  const gameNameMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const g of ALL_GAMES) m.set(g.gameKey, g.displayName);
    return m;
  }, []);

  const { platformCards, allPosts, upcomingJobs, kpis } = useMemo(() => {
    const accounts = channelsOverview?.accounts || [];
    const jobs = channelsOverview?.jobs || [];

    // 建立 3 级视频地址反查索引（linked_job_id -> linked_creative_id -> 标题前缀），确保绝大多数历史爆款都能直接点开播放
    const jobById = new Map<number, (typeof jobs)[number]>();
    const videoByCreative = new Map<string, { video_url: string; cover_url: string; game_key: string }>();
    const videoByTitle = new Map<string, { video_url: string; cover_url: string; game_key: string; creative_id: string }>();

    for (const c of allCreatives) {
      if (c.creative_id && c.preview_url) {
        videoByCreative.set(c.creative_id, {
          video_url: c.preview_url,
          cover_url: c.cover_url || '',
          game_key: c.game_key || '',
        });
      }
    }
    for (const j of jobs) {
      jobById.set(j.id, j);
      if (j.creative_id && j.video_url && !videoByCreative.has(j.creative_id)) {
        videoByCreative.set(j.creative_id, {
          video_url: j.video_url,
          cover_url: j.cover_url || '',
          game_key: j.game_key || '',
        });
      }
      const tk = normalizeTitleKey(j.short_title || '');
      if (tk.length >= 6 && j.video_url && !videoByTitle.has(tk)) {
        videoByTitle.set(tk, {
          video_url: j.video_url,
          cover_url: j.cover_url || '',
          game_key: j.game_key || '',
          creative_id: j.creative_id || '',
        });
      }
    }

    let totalPlays = 0;
    let totalFans = 0;
    let totalPosts = 0;
    const postsList: TopPostRow[] = [];

    const cards = PUBLISHER_PLATFORM_ORDER.map((plat) => {
      const meta = PUBLISHER_PLATFORM_META[plat];
      const acc = accounts.find((a) => a.platform === plat);
      const posts = acc?.recent_posts || [];
      const plays = posts.reduce((s, p) => s + Number(p.play_count ?? 0), 0);
      const fans = Number(acc?.fans_count ?? 0);
      const avgPlays = posts.length > 0 ? Math.round(plays / posts.length) : 0;

      totalPlays += plays;
      totalFans += fans;
      totalPosts += posts.length;

      for (const p of posts) {
        const pv = Number(p.play_count ?? 0);
        const likes = Number(p.like_count ?? 0);
        const comments = Number(p.comment_count ?? 0);
        const favs = Number(p.fav_count ?? 0);
        const shares = Number(p.forward_count ?? 0);
        const engRate = pv > 0 ? ((likes + comments + favs + shares) / pv) * 100 : 0;
        const threshold = UA_CANDIDATE_THRESHOLD[plat] || 300;
        const uaTier: TopPostRow['uaTier'] =
          pv >= Math.max(2500, threshold) ? 'top' : pv >= threshold ? 'high' : 'watch';

        const linkedJob = p.linked_job_id ? jobById.get(Number(p.linked_job_id)) : undefined;
        const creativeHit = p.linked_creative_id ? videoByCreative.get(p.linked_creative_id) : undefined;
        const titleHit = videoByTitle.get(normalizeTitleKey(p.title || ''));

        const videoUrl = linkedJob?.video_url || creativeHit?.video_url || titleHit?.video_url || '';
        const coverUrl = p.cover_url || linkedJob?.cover_url || creativeHit?.cover_url || titleHit?.cover_url || '';
        const resolvedGameKey =
          p.linked_game_key || linkedJob?.game_key || creativeHit?.game_key || titleHit?.game_key || '';
        const resolvedCreativeId =
          p.linked_creative_id || linkedJob?.creative_id || titleHit?.creative_id || '';
        const publishedAtMs = Number(
          p.create_time || linkedJob?.finished_at || linkedJob?.updated_at || p.first_seen_at || 0,
        );

        postsList.push({
          key: `${plat}_${p.feed_id || p.title}_${publishedAtMs}_${pv}`,
          platform: plat,
          nickname: acc?.nickname || meta.shortLabel,
          game_key: resolvedGameKey,
          game_name: resolvedGameKey ? gameNameMap.get(resolvedGameKey) || resolvedGameKey : '',
          title: String(p.title || '').trim() || '（无标题）',
          description: String(p.description || linkedJob?.description || '').trim(),
          video_url: videoUrl,
          cover_url: coverUrl,
          creative_id: resolvedCreativeId,
          publishedAtMs,
          time_label: fmtShanghaiDateTime(publishedAtMs),
          time_kind: 'published',
          plays: pv,
          likes,
          comments,
          favs,
          shares,
          engRate,
          uaTier,
        });
      }

      const platUpcoming = jobs
        .filter(
          (j) =>
            j.platform === plat &&
            j.action === 'publish_video' &&
            (j.status === 'queued' || j.status === 'running' || j.status === 'awaiting_scan'),
        )
        .sort((a, b) => String(a.scheduled_at || '').localeCompare(String(b.scheduled_at || '')));

      const nextSched = platUpcoming[0]?.scheduled_at || '';
      const health =
        acc?.session_health ||
        evaluateChannelSessionHealth({
          platform: plat,
          session_alive: Boolean(acc?.session_alive),
          cookie_ttl_summary: acc?.cookie_ttl_summary,
          last_login_at: acc?.last_login_at,
          last_synced_at: acc?.last_synced_at,
          last_error: acc?.last_error,
          next_scheduled_job_at: nextSched,
          queued_jobs_count: platUpcoming.length,
        });

      return {
        platform: plat,
        meta,
        nickname: acc?.nickname || '未绑定',
        sessionAlive: Boolean(acc?.session_alive),
        plays,
        avgPlays,
        fans,
        postCount: posts.length,
        upcomingCount: platUpcoming.length,
        nextScheduledAt: nextSched,
        health,
      };
    });

    const upcoming: UpcomingRow[] = jobs
      .filter(
        (j) =>
          j.action === 'publish_video' &&
          (j.status === 'queued' || j.status === 'running' || j.status === 'awaiting_scan'),
      )
      .sort((a, b) => String(a.scheduled_at || '9999').localeCompare(String(b.scheduled_at || '9999')))
      .map((j) => {
        const gName = gameNameMap.get(j.game_key) || j.game_key;
        const creativeHit = j.creative_id ? videoByCreative.get(j.creative_id) : undefined;
        return {
          key: `job_${j.id}`,
          id: j.id,
          platform: j.platform,
          nickname: PUBLISHER_PLATFORM_META[j.platform]?.shortLabel || j.platform,
          game_key: j.game_key,
          game_name: gName,
          title: j.short_title || '（AI 自动排期作品）',
          description: String(j.description || '').trim(),
          video_url: j.video_url || creativeHit?.video_url || '',
          cover_url: j.cover_url || creativeHit?.cover_url || '',
          creative_id: j.creative_id || '',
          scheduled_at: j.scheduled_at || '立即执行中',
          time_label: j.scheduled_at ? j.scheduled_at.slice(5) : '立即执行中',
          time_kind: 'scheduled',
          status: j.status,
        };
      });

    const succeeded30d = jobs.filter(
      (j) => j.action === 'publish_video' && j.status === 'succeeded',
    ).length;

    const uaWinnersCount = postsList.filter((p) => p.uaTier === 'top' || p.uaTier === 'high').length;
    const healthyCount = cards.filter((c) => c.sessionAlive).length;

    return {
      platformCards: cards,
      allPosts: postsList,
      upcomingJobs: upcoming,
      kpis: {
        totalPlays,
        totalFans,
        totalPosts,
        upcomingCount: upcoming.length,
        nextDrop: upcoming[0]?.scheduled_at || '待 AI 补货',
        succeeded30d,
        uaWinnersCount,
        healthyCount,
      },
    };
  }, [channelsOverview, allCreatives, gameNameMap]);

  const filteredPosts = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    const list = allPosts.filter((p) => {
      if (platformFilter !== 'all' && p.platform !== platformFilter) return false;
      if (q && !`${p.title} ${p.game_name} ${p.game_key} ${p.creative_id}`.toLowerCase().includes(q)) return false;
      return true;
    });
    if (sortBy === 'time') {
      list.sort((a, b) => b.publishedAtMs - a.publishedAtMs || b.plays - a.plays);
    } else {
      list.sort((a, b) => b.plays - a.plays || b.publishedAtMs - a.publishedAtMs);
    }
    return list;
  }, [allPosts, platformFilter, sortBy, searchText]);

  const filteredUpcoming = useMemo(() => {
    if (platformFilter === 'all') return upcomingJobs;
    return upcomingJobs.filter((u) => u.platform === platformFilter);
  }, [upcomingJobs, platformFilter]);

  const openPreviewByKey = (list: PreviewableItem[], key: string) => {
    const idx = list.findIndex((item) => item.key === key);
    if (idx >= 0) {
      setPreviewList(list);
      setPreviewIdx(idx);
    }
  };

  const activePreview = previewIdx >= 0 && previewIdx < previewList.length ? previewList[previewIdx] : null;

  const topPostCols: ColumnsType<TopPostRow> = [
    {
      title: '平台',
      dataIndex: 'platform',
      width: 78,
      render: (p: PublisherPlatform) => {
        const meta = PUBLISHER_PLATFORM_META[p];
        return <Tag color={meta?.color || 'blue'} style={{ margin: 0 }}>{meta?.shortLabel || p}</Tag>;
      },
    },
    {
      title: '投放时间',
      dataIndex: 'publishedAtMs',
      width: 102,
      sorter: (a, b) => a.publishedAtMs - b.publishedAtMs,
      render: (_: number, r) => (
        <Text className="mono" type="secondary" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>
          {r.time_label}
        </Text>
      ),
    },
    {
      title: '作品（点击直接观看视频）',
      dataIndex: 'title',
      ellipsis: true,
      render: (t: string, r) => (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            minWidth: 0,
          }}
        >
          {r.video_url ? (
            <Tooltip title="点击在浏览器内原地播放高清视频">
              <PlayCircleFilled style={{ color: '#38bdf8', fontSize: 16, flexShrink: 0 }} />
            </Tooltip>
          ) : (
            <Tooltip title="点击查看作品封面与文案详情">
              <PictureOutlined style={{ color: '#94a3b8', fontSize: 14, flexShrink: 0 }} />
            </Tooltip>
          )}
          {r.game_key && (
            <GameIcon gameKey={r.game_key} name={r.game_name} className="pub-game-icon" />
          )}
          <Text
            strong
            ellipsis={{ tooltip: `${t}${r.game_name ? `（${r.game_name}）` : ''} — 点击观看` }}
            style={{ color: r.video_url ? '#e2e8f0' : undefined }}
          >
            {t}
          </Text>
        </div>
      ),
    },
    {
      title: '播放',
      dataIndex: 'plays',
      width: 82,
      align: 'right',
      sorter: (a, b) => a.plays - b.plays,
      render: (v: number) => (
        <Text strong className="mono" style={{ fontSize: 14, color: v >= 2000 ? '#f59e0b' : undefined }}>
          {fmtNum(v)}
        </Text>
      ),
    },
    {
      title: '赞/评/藏',
      width: 96,
      align: 'right',
      render: (_, r) => (
        <Text type="secondary" className="mono" style={{ fontSize: 12 }}>
          {r.likes}/{r.comments}/{r.favs}
        </Text>
      ),
    },
    {
      title: '定级',
      dataIndex: 'uaTier',
      width: 102,
      render: (tier: TopPostRow['uaTier']) =>
        tier === 'top' ? (
          <Tag color="volcano" icon={<FireOutlined />} style={{ margin: 0 }}>
            顶级可买量
          </Tag>
        ) : tier === 'high' ? (
          <Tag color="green" style={{ margin: 0 }}>
            高潜测投
          </Tag>
        ) : (
          <Tag style={{ margin: 0 }}>自然观察</Tag>
        ),
    },
  ];

  const upcomingCols: ColumnsType<UpcomingRow> = [
    {
      title: '排期时间',
      dataIndex: 'time_label',
      width: 108,
      render: (v: string) => (
        <Space size={4}>
          <ClockCircleOutlined style={{ color: '#38bdf8', fontSize: 11 }} />
          <Text className="mono" strong style={{ fontSize: 12, whiteSpace: 'nowrap' }}>
            {v}
          </Text>
        </Space>
      ),
    },
    {
      title: '平台',
      dataIndex: 'platform',
      width: 74,
      render: (p: PublisherPlatform) => (
        <Tag color={PUBLISHER_PLATFORM_META[p]?.color || 'blue'} style={{ margin: 0 }}>
          {PUBLISHER_PLATFORM_META[p]?.shortLabel || p}
        </Tag>
      ),
    },
    {
      title: '游戏 / 作品（点此预览成片）',
      dataIndex: 'title',
      ellipsis: true,
      render: (t: string, r) => (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
          {r.video_url && <PlayCircleOutlined style={{ color: '#38bdf8', fontSize: 14, flexShrink: 0 }} />}
          <GameIcon gameKey={r.game_key} name={r.game_name} className="pub-game-icon" />
          <Text ellipsis={{ tooltip: `${r.game_name} · ${t}（点击预览成片）` }} style={{ fontSize: 12 }}>
            {t}
          </Text>
        </div>
      ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 82,
      render: (st: string) =>
        st === 'running' ? (
          <Tag color="processing" style={{ margin: 0 }}>
            上传中
          </Tag>
        ) : st === 'awaiting_scan' ? (
          <Tag
            color="error"
            style={{ margin: 0, cursor: 'pointer' }}
            onClick={(e) => {
              e.stopPropagation();
              openGlobalIdentityGuard();
            }}
          >
            待刷码
          </Tag>
        ) : (
          <Tag color="cyan" style={{ margin: 0 }}>
            待自动发
          </Tag>
        ),
    },
  ];

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      {/* 顶部 AI 全托管状态总览条 */}
      <Card
        size="small"
        style={{
          background: 'linear-gradient(135deg, rgba(15, 23, 42, 0.92), rgba(14, 34, 46, 0.88))',
          border: '1px solid rgba(56, 189, 248, 0.28)',
        }}
      >
        <Row justify="space-between" align="middle" gutter={[12, 12]}>
          <Col>
            <Space size={10} wrap>
              <RobotOutlined style={{ fontSize: 20, color: '#38bdf8' }} />
              <div>
                <div style={{ fontWeight: 800, fontSize: 15, color: '#f8fafc' }}>
                  五平台官号 · AI 全自动养号托管中
                </div>
                <Text style={{ fontSize: 12, color: '#94a3b8' }}>
                  做片、洗稿、错峰发布与断线恢复全由 AI 自动跑；点击下方任意平台卡可筛选，点击任意作品行直接在浏览器内观看视频。
                </Text>
              </div>
            </Space>
          </Col>
          <Col>
            <Space wrap>
              <Button
                size="small"
                icon={<SafetyCertificateOutlined />}
                onClick={() => openGlobalIdentityGuard()}
              >
                身份状态 ({kpis.healthyCount}/5 在线)
              </Button>
              <Button size="small" icon={<ReloadOutlined spin={loading} />} onClick={onRefresh}>
                刷新数据
              </Button>
            </Space>
          </Col>
        </Row>
      </Card>

      {/* 核心 4 大经营指标 */}
      <Row gutter={[12, 12]}>
        <Col xs={12} md={6}>
          <Card size="small">
            <Statistic
              title="五平台累计播放 / 阅读"
              value={kpis.totalPlays}
              valueStyle={{ fontWeight: 800, color: '#38bdf8' }}
            />
            <Text type="secondary" style={{ fontSize: 11 }}>
              在架作品 {kpis.totalPosts} 篇 · 累计粉丝 {kpis.totalFans}
            </Text>
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small">
            <Statistic
              title="高潜可买量爆款数"
              value={kpis.uaWinnersCount}
              suffix="条"
              valueStyle={{ fontWeight: 800, color: '#f59e0b' }}
            />
            <Text type="secondary" style={{ fontSize: 11 }}>
              自然流已验证高完播，点击即看原片
            </Text>
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small">
            <Statistic
              title="AI 自动排期库存"
              value={kpis.upcomingCount}
              suffix="条"
              valueStyle={{ fontWeight: 800, color: '#10b981' }}
            />
            <Text type="secondary" style={{ fontSize: 11 }}>
              下一场自动发布：{kpis.nextDrop}
            </Text>
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small">
            <Statistic
              title="AI 累计自动发出"
              value={kpis.succeeded30d}
              suffix="次"
              valueStyle={{ fontWeight: 800 }}
            />
            <Text type="secondary" style={{ fontSize: 11 }}>
              本机执行器：{channelsOverview?.runner_online ? '🟢 在线运行中' : '🔴 离线'}
            </Text>
          </Card>
        </Col>
      </Row>

      {/* 五平台官号单号数据矩阵（5 等分自适应满宽网格，点击任意卡片快速联动筛选） */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(185px, 1fr))',
          gap: 12,
          width: '100%',
        }}
      >
        {platformCards.map((c) => {
          const isErr = !c.sessionAlive || c.health.status === 'expired' || c.health.status === 'unbound';
          const isSelected = platformFilter === c.platform;
          return (
            <Card
              key={c.platform}
              size="small"
              hoverable
              onClick={() => setPlatformFilter((prev) => (prev === c.platform ? 'all' : c.platform))}
              style={{
                height: '100%',
                cursor: 'pointer',
                borderColor: isSelected
                  ? '#38bdf8'
                  : isErr
                    ? 'rgba(248, 113, 113, 0.55)'
                    : undefined,
                boxShadow: isSelected ? '0 0 0 1px rgba(56, 189, 248, 0.45)' : undefined,
                background: isSelected ? 'rgba(56, 189, 248, 0.08)' : undefined,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, gap: 4 }}>
                <Space size={5} style={{ minWidth: 0 }}>
                  <Tag color={c.meta.color} style={{ margin: 0, fontWeight: 700 }}>
                    {c.meta.shortLabel}
                  </Tag>
                  <Text type="secondary" ellipsis style={{ fontSize: 12, maxWidth: 74 }}>
                    {c.nickname}
                  </Text>
                </Space>
                <Tag
                  color={isErr ? 'error' : 'success'}
                  style={{ margin: 0, cursor: 'pointer', fontSize: 11 }}
                  onClick={(e) => {
                    e.stopPropagation();
                    openGlobalIdentityGuard(c.platform);
                  }}
                >
                  {isErr ? '已失效·刷码' : '在线'}
                </Tag>
              </div>

              <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, marginBottom: 6 }}>
                <span className="mono" style={{ fontSize: 22, fontWeight: 800, lineHeight: 1.1 }}>
                  {fmtNum(c.plays)}
                </span>
                <Text type="secondary" style={{ fontSize: 11 }}>
                  均 {fmtNum(c.avgPlays)}/条
                </Text>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: '#94a3b8' }}>
                <span>作品 {c.postCount} · 粉 {c.fans}</span>
                <span style={{ color: c.upcomingCount > 0 ? '#38bdf8' : '#64748b', fontWeight: c.upcomingCount > 0 ? 700 : 400 }}>
                  AI 待发 {c.upcomingCount}
                </span>
              </div>
              <div style={{ marginTop: 4, fontSize: 11, color: isSelected ? '#38bdf8' : '#64748b' }}>
                {isSelected
                  ? '✓ 已筛选该平台（再点恢复全部）'
                  : c.nextScheduledAt
                    ? `下班次：${c.nextScheduledAt.slice(5)}`
                    : '点击筛选该平台作品'}
              </div>
            </Card>
          );
        })}
      </div>

      {/* 爆款可买量榜单 + AI 未来自动发片时间线 */}
      <Row gutter={[16, 16]}>
        <Col xs={24} xl={14}>
          <Card
            size="small"
            title={
              <Space size={8} wrap>
                <FireOutlined style={{ color: '#f59e0b' }} />
                <span>
                  高潜爆款与作品数据榜（{filteredPosts.length} 条
                  {platformFilter !== 'all' ? ` · ${PUBLISHER_PLATFORM_META[platformFilter]?.shortLabel}` : ''}）
                </span>
                {platformFilter !== 'all' && (
                  <Button size="small" type="link" style={{ padding: 0, fontSize: 12 }} onClick={() => setPlatformFilter('all')}>
                    查看全部平台
                  </Button>
                )}
              </Space>
            }
            extra={
              <Space size={8} wrap>
                <Input
                  size="small"
                  allowClear
                  prefix={<SearchOutlined style={{ color: '#64748b' }} />}
                  placeholder="搜标题/游戏"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  style={{ width: 136 }}
                />
                <Segmented
                  size="small"
                  value={sortBy}
                  onChange={(v) => setSortBy(v as 'plays' | 'time')}
                  options={[
                    { label: '按播放', value: 'plays' },
                    { label: '按最新', value: 'time' },
                  ]}
                />
              </Space>
            }
          >
            {filteredPosts.length === 0 ? (
              <Empty description="暂无匹配作品数据" />
            ) : (
              <Table
                rowKey="key"
                size="small"
                columns={topPostCols}
                dataSource={filteredPosts}
                pagination={{ pageSize: 10, showSizeChanger: false, showTotal: (tot) => `共 ${tot} 条` }}
                scroll={{ x: 640 }}
                onRow={(record) => ({
                  style: { cursor: 'pointer' },
                  onClick: () => openPreviewByKey(filteredPosts, record.key),
                })}
              />
            )}
          </Card>
        </Col>
        <Col xs={24} xl={10}>
          <Card
            size="small"
            title={
              <Space size={6}>
                <ThunderboltOutlined style={{ color: '#38bdf8' }} />
                <span>AI 未来自动发片时间线（{filteredUpcoming.length} 条 · 点击预览成片）</span>
              </Space>
            }
          >
            {filteredUpcoming.length === 0 ? (
              <Empty description="当前筛选平台暂无未来排期" />
            ) : (
              <Table
                rowKey="id"
                size="small"
                columns={upcomingCols}
                dataSource={filteredUpcoming}
                pagination={{ pageSize: 10, showSizeChanger: false }}
                scroll={{ x: 460 }}
                onRow={(record) => ({
                  style: { cursor: 'pointer' },
                  onClick: () => openPreviewByKey(filteredUpcoming, record.key),
                })}
              />
            )}
          </Card>
        </Col>
      </Row>

      {/* 原地高清视频预览弹窗（浏览器内直接播，零 COS 下载触发，支持上一条/下一条连播） */}
      <Modal
        open={Boolean(activePreview)}
        onCancel={() => setPreviewIdx(-1)}
        footer={
          activePreview ? (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
              <Space size={8}>
                <Button
                  size="small"
                  icon={<LeftOutlined />}
                  disabled={previewIdx <= 0}
                  onClick={() => setPreviewIdx((i) => Math.max(0, i - 1))}
                >
                  上一条
                </Button>
                <Text type="secondary" className="mono" style={{ fontSize: 12 }}>
                  {previewIdx + 1} / {previewList.length}
                </Text>
                <Button
                  size="small"
                  disabled={previewIdx >= previewList.length - 1}
                  onClick={() => setPreviewIdx((i) => Math.min(previewList.length - 1, i + 1))}
                >
                  下一条 <RightOutlined />
                </Button>
              </Space>
              <Button type="primary" onClick={() => setPreviewIdx(-1)}>
                关闭
              </Button>
            </div>
          ) : null
        }
        centered
        destroyOnClose
        width={520}
        title={
          activePreview ? (
            <Space size={8} wrap>
              <Tag color={PUBLISHER_PLATFORM_META[activePreview.platform]?.color || 'blue'} style={{ margin: 0 }}>
                {PUBLISHER_PLATFORM_META[activePreview.platform]?.shortLabel || activePreview.platform}
              </Tag>
              {activePreview.game_key && (
                <GameIcon gameKey={activePreview.game_key} name={activePreview.game_name} className="pub-game-icon" />
              )}
              <span style={{ fontWeight: 700 }}>
                {activePreview.game_name ? `${activePreview.game_name} · ` : ''}
                {activePreview.time_kind === 'published' ? '已投放作品预览' : 'AI 排期成片预览'}
              </span>
              <Tag icon={<ClockCircleOutlined />} color="geekblue" style={{ margin: 0 }}>
                {activePreview.time_kind === 'published' ? `投放 ${activePreview.time_label}` : `排期 ${activePreview.time_label}`}
              </Tag>
            </Space>
          ) : null
        }
      >
        {activePreview && (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <div
              style={{
                background: '#05070d',
                borderRadius: 12,
                overflow: 'hidden',
                border: '1px solid rgba(148, 163, 184, 0.22)',
                display: 'flex',
                justifyContent: 'center',
                alignItems: 'center',
                minHeight: 240,
              }}
            >
              {activePreview.video_url ? (
                <video
                  key={activePreview.video_url}
                  src={activePreview.video_url}
                  poster={activePreview.cover_url || undefined}
                  controls
                  autoPlay
                  playsInline
                  preload="metadata"
                  controlsList="nodownload"
                  style={{
                    width: '100%',
                    maxHeight: '62vh',
                    display: 'block',
                    objectFit: 'contain',
                    background: '#05070d',
                  }}
                />
              ) : activePreview.cover_url ? (
                <img
                  src={activePreview.cover_url}
                  alt={activePreview.title}
                  style={{
                    width: '100%',
                    maxHeight: '56vh',
                    display: 'block',
                    objectFit: 'contain',
                    background: '#05070d',
                  }}
                />
              ) : (
                <Empty description="历史早期外部作品暂未入库原视频文件" style={{ padding: '32px 0' }} />
              )}
            </div>

            <Space direction="vertical" size={6} style={{ width: '100%' }}>
              <Text strong style={{ fontSize: 14 }}>
                {activePreview.title}
              </Text>
              <Space size={6} wrap>
                {typeof activePreview.plays === 'number' && (
                  <Tag color={activePreview.plays >= 2000 ? 'volcano' : 'blue'} style={{ margin: 0 }}>
                    播放 {fmtNum(activePreview.plays)}
                  </Tag>
                )}
                {typeof activePreview.engRate === 'number' && (
                  <Tag style={{ margin: 0 }}>
                    赞 {activePreview.likes ?? 0} · 评 {activePreview.comments ?? 0} · 藏 {activePreview.favs ?? 0} · 互动 {activePreview.engRate.toFixed(2)}%
                  </Tag>
                )}
                {activePreview.creative_id && (
                  <Tag color="purple" style={{ margin: 0, fontSize: 11 }}>
                    素材：{activePreview.creative_id}
                  </Tag>
                )}
              </Space>
              {activePreview.description && (
                <Paragraph
                  type="secondary"
                  ellipsis={{ rows: 3, expandable: true, symbol: '展开文案' }}
                  style={{ margin: 0, fontSize: 12 }}
                >
                  {activePreview.description}
                </Paragraph>
              )}
            </Space>
          </Space>
        )}
      </Modal>

      {/* 极简折叠：紧急排障时才展开旧版手工控制台 */}
      {manualFallbackNode && (
        <Collapse
          size="small"
          ghost
          items={[
            {
              key: 'manual_fallback',
              label: (
                <Text type="secondary" style={{ fontSize: 12 }}>
                  🛠️ 高级维护：展开人工发布 / 队列排障控制台（日常由 AI 全自动托管，无需打开）
                </Text>
              ),
              children: manualFallbackNode,
            },
          ]}
        />
      )}
    </Space>
  );
}
