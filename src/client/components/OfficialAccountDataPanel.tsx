import { useMemo, type ReactNode } from 'react';
import {
  Button,
  Card,
  Col,
  Collapse,
  Empty,
  Row,
  Space,
  Statistic,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  ClockCircleOutlined,
  FireOutlined,
  ReloadOutlined,
  RobotOutlined,
  SafetyCertificateOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';

import { evaluateChannelSessionHealth } from '../../shared/channel-session-health';
import { ALL_GAMES } from '../../shared/games';
import {
  PUBLISHER_PLATFORM_META,
  PUBLISHER_PLATFORM_ORDER,
  type PublisherPlatform,
  type WxChannelsOverviewResponse,
} from '../../shared/publishing';
import { GameIcon } from './GameIcon';

const { Text } = Typography;

const UA_CANDIDATE_THRESHOLD: Record<PublisherPlatform, number> = {
  kuaishou: 2000,
  wx_channels: 350,
  xiaohongshu: 300,
  douyin: 300,
  bilibili: 300,
};

interface TopPostRow {
  key: string;
  platform: PublisherPlatform;
  nickname: string;
  title: string;
  plays: number;
  likes: number;
  comments: number;
  favs: number;
  shares: number;
  engRate: number;
  uaTier: 'top' | 'high' | 'watch';
}

interface UpcomingRow {
  id: number;
  platform: PublisherPlatform;
  game_key: string;
  game_name: string;
  short_title: string;
  scheduled_at: string;
  status: string;
  creative_id: string;
}

interface Props {
  channelsOverview: WxChannelsOverviewResponse | null;
  loading?: boolean;
  onRefresh: () => void;
  /** 仅在紧急人工介入时折叠展开的旧版发布控制台 */
  manualFallbackNode?: ReactNode;
}

function fmtNum(n: number): string {
  return Number(n || 0).toLocaleString('zh-CN');
}

function openGlobalIdentityGuard(platform?: PublisherPlatform) {
  window.dispatchEvent(new CustomEvent('gameos:open-identity-guard', { detail: { platform } }));
}

/**
 * AI 原生「官号核心数据看板」（纯数据、零手动发片操作）：
 * - 老板只需看五平台总播/均播/增势、高潜可买量爆款榜、以及 AI 未来自动排期时间线；
 * - 身份失效或临期时点击标签直连全站身份保障中心，刷完码自动恢复队列。
 */
export function OfficialAccountDataPanel({
  channelsOverview,
  loading = false,
  onRefresh,
  manualFallbackNode,
}: Props) {
  const gameNameMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const g of ALL_GAMES) m.set(g.gameKey, g.displayName);
    return m;
  }, []);

  const { platformCards, topPosts, upcomingJobs, kpis } = useMemo(() => {
    const accounts = channelsOverview?.accounts || [];
    const jobs = channelsOverview?.jobs || [];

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
        postsList.push({
          key: `${plat}_${p.feed_id || p.title}_${pv}`,
          platform: plat,
          nickname: acc?.nickname || meta.shortLabel,
          title: String(p.title || '').trim() || '（无标题）',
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
        plays,
        avgPlays,
        fans,
        postCount: posts.length,
        upcomingCount: platUpcoming.length,
        nextScheduledAt: nextSched,
        health,
      };
    });

    postsList.sort((a, b) => b.plays - a.plays);

    const upcoming: UpcomingRow[] = jobs
      .filter(
        (j) =>
          j.action === 'publish_video' &&
          (j.status === 'queued' || j.status === 'running' || j.status === 'awaiting_scan'),
      )
      .sort((a, b) => String(a.scheduled_at || '9999').localeCompare(String(b.scheduled_at || '9999')))
      .map((j) => ({
        id: j.id,
        platform: j.platform,
        game_key: j.game_key,
        game_name: gameNameMap.get(j.game_key) || j.game_key,
        short_title: j.short_title || '（AI 自动排期作品）',
        scheduled_at: j.scheduled_at || '立即执行中',
        status: j.status,
        creative_id: j.creative_id || '',
      }));

    const succeeded30d = jobs.filter(
      (j) => j.action === 'publish_video' && j.status === 'succeeded',
    ).length;

    const uaWinnersCount = postsList.filter((p) => p.uaTier === 'top' || p.uaTier === 'high').length;
    const healthyCount = cards.filter((c) => c.health.status === 'healthy').length;

    return {
      platformCards: cards,
      topPosts: postsList.slice(0, 15),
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
  }, [channelsOverview, gameNameMap]);

  const topPostCols: ColumnsType<TopPostRow> = [
    {
      title: '平台',
      dataIndex: 'platform',
      width: 96,
      render: (p: PublisherPlatform) => {
        const meta = PUBLISHER_PLATFORM_META[p];
        return <Tag color={meta?.color || 'blue'}>{meta?.shortLabel || p}</Tag>;
      },
    },
    {
      title: '爆款作品标题',
      dataIndex: 'title',
      ellipsis: true,
      render: (t: string) => <Text strong>{t}</Text>,
    },
    {
      title: '播放 / 阅读',
      dataIndex: 'plays',
      width: 112,
      align: 'right',
      sorter: (a, b) => a.plays - b.plays,
      defaultSortOrder: 'descend',
      render: (v: number) => (
        <Text strong className="mono" style={{ fontSize: 14, color: v >= 2000 ? '#f59e0b' : undefined }}>
          {fmtNum(v)}
        </Text>
      ),
    },
    {
      title: '赞 / 评 / 藏 / 转',
      width: 138,
      align: 'right',
      render: (_, r) => (
        <Text type="secondary" className="mono" style={{ fontSize: 12 }}>
          {r.likes} / {r.comments} / {r.favs} / {r.shares}
        </Text>
      ),
    },
    {
      title: '互动率',
      dataIndex: 'engRate',
      width: 82,
      align: 'right',
      render: (v: number) => <Text className="mono">{v.toFixed(2)}%</Text>,
    },
    {
      title: '买量复用定级',
      dataIndex: 'uaTier',
      width: 136,
      render: (tier: TopPostRow['uaTier']) =>
        tier === 'top' ? (
          <Tag color="volcano" icon={<FireOutlined />}>
            顶级可买量
          </Tag>
        ) : tier === 'high' ? (
          <Tag color="green">高潜可测投</Tag>
        ) : (
          <Tag>自然观察</Tag>
        ),
    },
  ];

  const upcomingCols: ColumnsType<UpcomingRow> = [
    {
      title: '黄金发布时间',
      dataIndex: 'scheduled_at',
      width: 148,
      render: (v: string) => (
        <Space size={4}>
          <ClockCircleOutlined style={{ color: '#38bdf8', fontSize: 12 }} />
          <Text className="mono" strong style={{ fontSize: 12 }}>
            {v}
          </Text>
        </Space>
      ),
    },
    {
      title: '平台',
      dataIndex: 'platform',
      width: 92,
      render: (p: PublisherPlatform) => (
        <Tag color={PUBLISHER_PLATFORM_META[p]?.color || 'blue'}>{PUBLISHER_PLATFORM_META[p]?.shortLabel || p}</Tag>
      ),
    },
    {
      title: '游戏',
      dataIndex: 'game_key',
      width: 130,
      render: (gk: string, r) => (
        <Space size={6}>
          <GameIcon gameKey={gk} name={r.game_name} className="pub-game-icon" />
          <Text style={{ fontSize: 12 }}>{r.game_name}</Text>
        </Space>
      ),
    },
    {
      title: 'AI 自动排期作品',
      dataIndex: 'short_title',
      ellipsis: true,
    },
    {
      title: '执行态',
      dataIndex: 'status',
      width: 100,
      render: (st: string) =>
        st === 'running' ? (
          <Tag color="processing">自动上传中</Tag>
        ) : st === 'awaiting_scan' ? (
          <Tag
            color="error"
            style={{ cursor: 'pointer' }}
            onClick={() => openGlobalIdentityGuard()}
          >
            待刷身份
          </Tag>
        ) : (
          <Tag color="cyan">AI 定时待发</Tag>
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
                  做片、洗稿、错峰排期、发布与断线恢复已全由 AI 闭环接管；你只需看核心数据，身份过期时站点会首屏弹窗提醒刷码。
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
              自然流已验证高完播，可直接交买量侧放大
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

      {/* 五平台官号单号数据矩阵 */}
      <Row gutter={[12, 12]}>
        {platformCards.map((c) => {
          const isWarn = c.health.status === 'expiring_soon';
          const isErr = c.health.status === 'expired' || c.health.status === 'unbound';
          return (
            <Col key={c.platform} xs={24} sm={12} lg={8} xl={4} style={{ flex: '1 1 200px' }}>
              <Card
                size="small"
                style={{
                  height: '100%',
                  borderColor: isErr
                    ? 'rgba(248, 113, 113, 0.5)'
                    : isWarn
                      ? 'rgba(251, 191, 36, 0.45)'
                      : undefined,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <Space size={6}>
                    <Tag color={c.meta.color} style={{ margin: 0, fontWeight: 700 }}>
                      {c.meta.shortLabel}
                    </Tag>
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      {c.nickname}
                    </Text>
                  </Space>
                  <Tag
                    color={isErr ? 'error' : isWarn ? 'warning' : 'success'}
                    style={{ margin: 0, cursor: 'pointer', fontSize: 11 }}
                    onClick={() => openGlobalIdentityGuard(c.platform)}
                  >
                    {isErr ? '已失效·刷码' : isWarn ? '临期·刷码' : c.health.countdown_text}
                  </Tag>
                </div>

                <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 6 }}>
                  <span className="mono" style={{ fontSize: 24, fontWeight: 800, lineHeight: 1.1 }}>
                    {fmtNum(c.plays)}
                  </span>
                  <Text type="secondary" style={{ fontSize: 11 }}>
                    总播（均 {fmtNum(c.avgPlays)}/条）
                  </Text>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: '#94a3b8' }}>
                  <span>作品 {c.postCount} · 粉丝 {c.fans}</span>
                  <span style={{ color: c.upcomingCount > 0 ? '#38bdf8' : '#64748b' }}>
                    AI 待发 {c.upcomingCount}
                  </span>
                </div>
                {c.nextScheduledAt && (
                  <div style={{ marginTop: 4, fontSize: 11, color: '#64748b' }}>
                    下班次：{c.nextScheduledAt}
                  </div>
                )}
              </Card>
            </Col>
          );
        })}
      </Row>

      {/* 爆款可买量榜单 + AI 未来自动发片时间线 */}
      <Row gutter={[16, 16]}>
        <Col xs={24} xl={13}>
          <Card
            size="small"
            title={
              <Space size={6}>
                <FireOutlined style={{ color: '#f59e0b' }} />
                <span>高潜爆款与可买量素材榜（自然流实回流 Top 15）</span>
              </Space>
            }
          >
            {topPosts.length === 0 ? (
              <Empty description="暂无平台回流作品数据" />
            ) : (
              <Table
                rowKey="key"
                size="small"
                columns={topPostCols}
                dataSource={topPosts}
                pagination={{ pageSize: 8, hideOnSinglePage: true }}
                scroll={{ x: 640 }}
              />
            )}
          </Card>
        </Col>
        <Col xs={24} xl={11}>
          <Card
            size="small"
            title={
              <Space size={6}>
                <ThunderboltOutlined style={{ color: '#38bdf8' }} />
                <span>AI 未来自动发片时间线（全自动执行 · 无需操作）</span>
              </Space>
            }
          >
            {upcomingJobs.length === 0 ? (
              <Empty description="当前排期已发完，等待下次 09:30 AI 自动补货" />
            ) : (
              <Table
                rowKey="id"
                size="small"
                columns={upcomingCols}
                dataSource={upcomingJobs}
                pagination={{ pageSize: 8, hideOnSinglePage: true }}
                scroll={{ x: 540 }}
              />
            )}
          </Card>
        </Col>
      </Row>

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
