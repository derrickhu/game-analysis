import {
  BugOutlined,
  BulbOutlined,
  CheckCircleOutlined,
  CloudSyncOutlined,
  CopyOutlined,
  ExclamationCircleOutlined,
  EyeOutlined,
  FilterOutlined,
  HeartOutlined,
  MessageOutlined,
  MobileOutlined,
  RobotOutlined,
  RocketOutlined,
  SearchOutlined,
  StarOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  Col,
  Empty,
  Image,
  Input,
  Modal,
  Row,
  Select,
  Space,
  Spin,
  Switch,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd';
import dayjs from 'dayjs';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { ALL_GAMES, getGameDescriptor } from '../../shared/games';
import {
  FEEDBACK_CATEGORY_META,
  FEEDBACK_SOURCE_META,
  FEEDBACK_STATUS_META,
  type FeedbackCategory,
  type FeedbackOverviewPayload,
  type FeedbackPriority,
  type FeedbackRoadmapBucketItem,
  type FeedbackRoadmapDigest,
  type FeedbackSource,
  type FeedbackTriageStatus,
  type PlayerFeedbackItemRecord,
} from '../../shared/player-feedback';
import { GameIcon } from '../components/GameIcon';
import { fetchJson } from '../fetchJson';

const { Title, Text, Paragraph } = Typography;

interface OverviewResp extends FeedbackOverviewPayload {
  ok: boolean;
}

const WINDOW_OPTIONS = [
  { value: 7, label: '近7天' },
  { value: 30, label: '近30天（推荐）' },
  { value: 90, label: '近90天' },
  { value: 0, label: '全部历史' },
];

function ageTagText(ts?: number | null): string {
  if (!ts) return '';
  const days = Math.floor((Date.now() - ts) / 86_400_000);
  if (days <= 30) return '';
  if (days >= 60) return `早期历史·${Math.floor(days / 30)}个月前`;
  return `早期历史·${days}天前`;
}

interface ItemsResp {
  ok: boolean;
  items: PlayerFeedbackItemRecord[];
  total: number;
}

interface RoadmapResp {
  ok: boolean;
  digest: FeedbackRoadmapDigest | null;
}

const PRIORITY_COLORS: Record<FeedbackPriority, string> = {
  P0: '#DC2626',
  P1: '#D97706',
  P2: '#2563EB',
  P3: '#64748B',
};

function formatTime(ts?: number | null): string {
  if (!ts) return '-';
  return dayjs(ts).format('YYYY-MM-DD HH:mm');
}

function buildRoadmapMarkdown(gameName: string, digest: FeedbackRoadmapDigest): string {
  const lines: string[] = [
    `# ${gameName} · 玩家反馈驱动下版本规划建议`,
    '',
    `- 生成时间：${formatTime(digest.created_at)} | 模型：${digest.model}`,
    `- 分析样本：近 ${digest.window_days} 天共 ${digest.total_analyzed} 条玩家原声，筛出 ${digest.valuable_count} 条高价值反馈`,
    '',
    `> **制作人总评**：${digest.executive_summary}`,
    '',
  ];
  const pushSection = (heading: string, arr: FeedbackRoadmapBucketItem[]) => {
    if (!arr.length) return;
    lines.push(`## ${heading}`, '');
    arr.forEach((b, i) => {
      lines.push(`${i + 1}. **[${b.priority}] ${b.title}**`);
      lines.push(`   - 原因：${b.rationale}`);
      lines.push(`   - 建议动作：${b.suggested_action}`);
      if (b.evidence_quotes?.length) {
        lines.push(`   - 玩家原声：${b.evidence_quotes.join(' / ')}`);
      }
    });
    lines.push('');
  };
  pushSection('P0 必修体验/崩溃问题', digest.p0_fixes || []);
  pushSection('P1 数值/玩法/商业化调优', digest.p1_improvements || []);
  pushSection('P2 新内容与玩家愿望单', digest.p2_wishlist || []);
  if (digest.community_highlights?.length) {
    lines.push('## 核心玩家口碑亮点', '');
    digest.community_highlights.forEach((h) => lines.push(`- ${h}`));
  }
  return lines.join('\n');
}

export function FeedbackPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [selectedGame, setSelectedGame] = useState<string>(searchParams.get('game') || 'all');
  const [windowDays, setWindowDays] = useState<number>(30);
  const [sourceFilter, setSourceFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [valuableOnly, setValuableOnly] = useState<boolean>(false);
  const [includeOfficial, setIncludeOfficial] = useState<boolean>(false);
  const [searchText, setSearchText] = useState<string>('');

  const [overview, setOverview] = useState<OverviewResp | null>(null);
  const [items, setItems] = useState<PlayerFeedbackItemRecord[]>([]);
  const [totalItems, setTotalItems] = useState<number>(0);
  const [roadmap, setRoadmap] = useState<FeedbackRoadmapDigest | null>(null);

  const [loading, setLoading] = useState<boolean>(true);
  const [syncing, setSyncing] = useState<boolean>(false);
  const [triagingAi, setTriagingAi] = useState<boolean>(false);
  const [generatingRoadmap, setGeneratingRoadmap] = useState<boolean>(false);

  const [planModalItem, setPlanModalItem] = useState<PlayerFeedbackItemRecord | null>(null);
  const [planTargetVersion, setPlanTargetVersion] = useState<string>('');
  const [planOwnerNote, setPlanOwnerNote] = useState<string>('');
  const [savingPlan, setSavingPlan] = useState<boolean>(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      qs.set('days', String(windowDays));
      if (selectedGame && selectedGame !== 'all') qs.set('game', selectedGame);
      if (sourceFilter !== 'all') qs.set('source', sourceFilter);
      if (categoryFilter !== 'all') qs.set('category', categoryFilter);
      if (statusFilter !== 'all') qs.set('status', statusFilter);
      if (valuableOnly) qs.set('valuable_only', '1');
      if (includeOfficial) qs.set('include_official', '1');
      if (searchText.trim()) qs.set('search', searchText.trim());
      qs.set('limit', '100');

      const [ov, list, rm] = await Promise.all([
        fetchJson<OverviewResp>(`/api/manage/feedback/overview?days=${windowDays}&game=${encodeURIComponent(selectedGame)}`),
        fetchJson<ItemsResp>(`/api/manage/feedback/items?${qs.toString()}`),
        fetchJson<RoadmapResp>(`/api/manage/feedback/roadmap?game=${encodeURIComponent(selectedGame)}`),
      ]);
      setOverview(ov);
      setItems(list.items || []);
      setTotalItems(list.total || 0);
      setRoadmap(rm.digest || null);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '加载玩家反馈失败');
    } finally {
      setLoading(false);
    }
  }, [windowDays, selectedGame, sourceFilter, categoryFilter, statusFilter, valuableOnly, includeOfficial, searchText]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSelectGame = (gk: string) => {
    setSelectedGame(gk);
    if (gk === 'all') {
      searchParams.delete('game');
    } else {
      searchParams.set('game', gk);
    }
    setSearchParams(searchParams, { replace: true });
  };

  const handleSyncNow = async () => {
    setSyncing(true);
    try {
      const res = await fetchJson<{ ok: boolean; job?: { id: number }; message?: string; error?: string }>(
        '/api/manage/feedback/sync-now',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ game_key: selectedGame, actor: 'GameOS管理员' }),
        },
      );
      if (!res.ok) throw new Error(res.error || '触发同步失败');
      message.success(res.message || '已派发同步任务，正在拉取微信游戏圈与用户反馈…');
      // 轮询任务状态最多 25 秒，完成后自动刷新列表
      const jobId = res.job?.id;
      if (jobId) {
        for (let i = 0; i < 12; i++) {
          await new Promise((r) => setTimeout(r, 2000));
          const jr = await fetchJson<{ ok: boolean; job?: { status: string; step_text?: string; error_message?: string } }>(
            `/api/manage/releases/jobs/${jobId}`,
          ).catch(() => null);
          const st = jr?.job?.status;
          if (st === 'succeeded') {
            message.success(jr?.job?.step_text || '玩家舆情同步完成！');
            await loadAll();
            return;
          }
          if (st === 'failed') {
            message.warning(jr?.job?.error_message || '同步任务未完成');
            return;
          }
        }
      }
      await loadAll();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '同步失败');
    } finally {
      setSyncing(false);
    }
  };

  const handleRunAiTriage = async (forceRecheck = false) => {
    setTriagingAi(true);
    try {
      const res = await fetchJson<{
        ok: boolean;
        triaged_count: number;
        valuable_count: number;
        model: string;
        fallback_reason?: string;
      }>('/api/manage/feedback/ai-triage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ game_key: selectedGame, force_recheck: forceRecheck, limit: 40 }),
      });
      if (res.triaged_count === 0) {
        message.info('当前所有玩家反馈均已完成 AI 筛选评分（可点“重评全部”强制刷新）');
      } else {
        message.success(`AI（${res.model}）已完成 ${res.triaged_count} 条反馈评分，筛出 ${res.valuable_count} 条高价值反馈！`);
      }
      await loadAll();
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'AI 筛选失败');
    } finally {
      setTriagingAi(false);
    }
  };

  const handleGenerateRoadmap = async () => {
    setGeneratingRoadmap(true);
    try {
      const res = await fetchJson<RoadmapResp>('/api/manage/feedback/roadmap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ game_key: selectedGame, window_days: windowDays }),
      });
      setRoadmap(res.digest || null);
      message.success('已基于高价值玩家反馈生成最新「下版本规划建议」！');
      await loadAll();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '生成规划建议失败');
    } finally {
      setGeneratingRoadmap(false);
    }
  };

  const handleQuickStatus = async (item: PlayerFeedbackItemRecord, nextStatus: FeedbackTriageStatus) => {
    try {
      await fetchJson(`/api/manage/feedback/items/${item.id}/triage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ triage_status: nextStatus }),
      });
      message.success(`已标记为「${FEEDBACK_STATUS_META[nextStatus].label}」`);
      await loadAll();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '更新状态失败');
    }
  };

  const openPlanModal = (item: PlayerFeedbackItemRecord) => {
    setPlanModalItem(item);
    setPlanTargetVersion(item.target_version || '');
    setPlanOwnerNote(item.owner_note || item.ai_action_suggestion || '');
  };

  const handleSavePlan = async () => {
    if (!planModalItem) return;
    setSavingPlan(true);
    try {
      await fetchJson(`/api/manage/feedback/items/${planModalItem.id}/triage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          triage_status: 'planned',
          target_version: planTargetVersion,
          owner_note: planOwnerNote,
          ai_is_valuable: true,
        }),
      });
      message.success('已纳入下版本规划！');
      setPlanModalItem(null);
      await loadAll();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSavingPlan(false);
    }
  };

  const selectedGameName = useMemo(() => {
    if (selectedGame === 'all') return '全部游戏';
    return getGameDescriptor(selectedGame)?.displayName || selectedGame;
  }, [selectedGame]);

  const activeGameRow = useMemo(() => {
    if (!overview || selectedGame === 'all') return null;
    return overview.games.find((g) => g.game_key === selectedGame) || null;
  }, [overview, selectedGame]);

  const summary = overview?.summary;
  const windowLabel = windowDays === 0 ? '全部历史' : `近${windowDays}天`;
  const connectedGames = useMemo(
    () => (overview?.games || []).filter((g) => g.mp_session_alive || g.channels.length > 0 || g.archive_player_items > 0),
    [overview],
  );

  const copyRoadmapMd = () => {
    if (!roadmap) return;
    const md = buildRoadmapMarkdown(selectedGameName, roadmap);
    navigator.clipboard
      .writeText(md)
      .then(() => message.success('已复制 Markdown 格式版本规划，可直接粘贴给策划或 AI 研发！'))
      .catch(() => message.error('复制失败，请手动选中复制'));
  };

  const renderBucket = (title: string, color: string, icon: React.ReactNode, list: FeedbackRoadmapBucketItem[]) => {
    if (!list.length) return null;
    return (
      <div style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8, fontWeight: 700, fontSize: 13, color }}>
          {icon}
          <span>{title}</span>
          <Tag color={color === '#DC2626' ? 'red' : color === '#D97706' ? 'gold' : 'blue'} style={{ marginLeft: 4 }}>
            {list.length}
          </Tag>
        </div>
        <Space direction="vertical" size={8} style={{ width: '100%' }}>
          {list.map((b, idx) => (
            <div
              key={`${b.title}-${idx}`}
              style={{
                padding: '10px 12px',
                borderRadius: 10,
                background: 'var(--bg-subtle, #F8FAFC)',
                border: '1px solid var(--border-subtle, #E2E8F0)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <Text strong style={{ fontSize: 13 }}>
                  {b.title}
                </Text>
                <Tag color={b.priority === 'P0' ? 'red' : b.priority === 'P1' ? 'orange' : 'blue'} style={{ margin: 0 }}>
                  {b.priority}
                </Tag>
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-secondary, #475569)', marginTop: 4 }}>{b.rationale}</div>
              <div style={{ fontSize: 12, color: '#0F766E', marginTop: 4, fontWeight: 500 }}>
                建议：{b.suggested_action}
              </div>
              {b.evidence_quotes?.length > 0 && (
                <div style={{ fontSize: 11, color: '#64748B', marginTop: 6, fontStyle: 'italic' }}>
                  原声：{b.evidence_quotes.slice(0, 2).join(' · ')}
                </div>
              )}
            </div>
          ))}
        </Space>
      </div>
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* 顶部标题与核心动作条 */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
        }}
      >
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Title level={4} style={{ margin: 0 }}>
              玩家舆情与版本规划
            </Title>
            <Tag color="green">微信游戏圈 + 用户反馈 自动采集</Tag>
          </div>
          <Text type="secondary" style={{ fontSize: 13 }}>
            复用已保活的微信公众平台 Cookie，每 30 分钟自动拉取游戏圈主帖/评论/老玩家时长与官方异常工单，AI 自动筛选高价值反馈反哺下版本迭代。
          </Text>
        </div>
        <Space wrap>
          <Select
            style={{ width: 140 }}
            value={windowDays}
            onChange={(v) => setWindowDays(Number(v))}
            options={WINDOW_OPTIONS}
          />
          <Button icon={<CloudSyncOutlined />} loading={syncing} onClick={() => void handleSyncNow()}>
            立即拉取最新反馈
          </Button>
          <Button icon={<RobotOutlined />} loading={triagingAi} onClick={() => void handleRunAiTriage(true)}>
            AI 重新筛选打分
          </Button>
          <Button
            type="primary"
            icon={<BulbOutlined />}
            loading={generatingRoadmap}
            onClick={() => void handleGenerateRoadmap()}
          >
            生成{windowLabel}版本规划
          </Button>
        </Space>
      </div>

      {/* 顶部 4 枚核心 KPI 卡片 */}
      <Row gutter={[12, 12]}>
        <Col xs={12} md={6}>
          <Card size="small" styles={{ body: { padding: '14px 16px' } }}>
            <Text type="secondary" style={{ fontSize: 12 }}>
              玩家原声总数（已排除官方帖）
            </Text>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginTop: 4 }}>
              <span style={{ fontSize: 26, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                {summary?.player_items ?? 0}
              </span>
              <Text type="secondary" style={{ fontSize: 12 }}>
                已接入 {summary?.connected_games ?? 0} 款游戏
              </Text>
            </div>
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small" styles={{ body: { padding: '14px 16px' } }}>
            <Text type="secondary" style={{ fontSize: 12 }}>
              AI 筛出高价值反馈（≥60 分）
            </Text>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginTop: 4 }}>
              <span style={{ fontSize: 26, fontWeight: 700, color: '#2563EB', fontVariantNumeric: 'tabular-nums' }}>
                {summary?.valuable_count ?? 0}
              </span>
              <Text type="secondary" style={{ fontSize: 12 }}>
                价值过滤率{' '}
                {summary && summary.player_items > 0
                  ? `${Math.round((summary.valuable_count / summary.player_items) * 100)}%`
                  : '-'}
              </Text>
            </div>
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small" styles={{ body: { padding: '14px 16px' } }}>
            <Text type="secondary" style={{ fontSize: 12 }}>
              P0 严重体验/崩溃阻断
            </Text>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginTop: 4 }}>
              <span
                style={{
                  fontSize: 26,
                  fontWeight: 700,
                  color: (summary?.p0_bug_count || 0) > 0 ? '#DC2626' : '#059669',
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {summary?.p0_bug_count ?? 0}
              </span>
              <Text type="secondary" style={{ fontSize: 12 }}>
                含精确机型与系统参数
              </Text>
            </div>
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small" styles={{ body: { padding: '14px 16px' } }}>
            <Text type="secondary" style={{ fontSize: 12 }}>
              已纳入版本迭代规划
            </Text>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginTop: 4 }}>
              <span style={{ fontSize: 26, fontWeight: 700, color: '#7C3AED', fontVariantNumeric: 'tabular-nums' }}>
                {summary?.planned_count ?? 0}
              </span>
              <Text type="secondary" style={{ fontSize: 12 }}>
                已闭环追踪至目标版本
              </Text>
            </div>
          </Card>
        </Col>
      </Row>

      {/* 分类汇总条：按渠道 + 按 5 大根因一键切换 */}
      <Card size="small" styles={{ body: { padding: '10px 14px', display: 'flex', flexDirection: 'column', gap: 8 } }}>
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <Text strong style={{ fontSize: 12, marginRight: 4 }}>
            渠道分类（{windowLabel}）：
          </Text>
          <Button size="small" type={sourceFilter === 'all' ? 'primary' : 'default'} onClick={() => setSourceFilter('all')}>
            全部渠道 ({summary?.player_items ?? 0})
          </Button>
          <Button
            size="small"
            type={sourceFilter === 'wechat_game_circle' ? 'primary' : 'default'}
            onClick={() => setSourceFilter('wechat_game_circle')}
          >
            微信游戏圈 ({overview?.source_counts?.wechat_game_circle ?? 0})
          </Button>
          <Button
            size="small"
            type={sourceFilter === 'wechat_mp_feedback' ? 'primary' : 'default'}
            onClick={() => setSourceFilter('wechat_mp_feedback')}
          >
            微信用户反馈工单 ({overview?.source_counts?.wechat_mp_feedback ?? 0})
          </Button>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
          <Text strong style={{ fontSize: 12, marginRight: 4 }}>
            问题分类：
          </Text>
          <Button size="small" type={categoryFilter === 'all' ? 'primary' : 'default'} onClick={() => setCategoryFilter('all')}>
            全部分类
          </Button>
          {(['bug_crash', 'save_ad_issue', 'balance_monetization', 'expectation_gap', 'feature_praise'] as FeedbackCategory[]).map((cat) => (
            <Button
              key={cat}
              size="small"
              type={categoryFilter === cat ? 'primary' : 'default'}
              onClick={() => setCategoryFilter(cat)}
            >
              {FEEDBACK_CATEGORY_META[cat].label} ({overview?.category_counts?.[cat] ?? 0})
            </Button>
          ))}
        </div>
      </Card>

      {/* 已接入游戏的渠道同步健康度快捷切换条 */}
      <Card size="small" styles={{ body: { padding: '10px 14px' } }}>
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <Text strong style={{ fontSize: 12, marginRight: 4 }}>
            渠道监控：
          </Text>
          <Button
            size="small"
            type={selectedGame === 'all' ? 'primary' : 'default'}
            onClick={() => handleSelectGame('all')}
          >
            全部游戏 ({summary?.player_items ?? 0})
          </Button>
          {connectedGames.map((g) => {
            const gc = g.channels.find((c) => c.source === 'wechat_game_circle');
            const fb = g.channels.find((c) => c.source === 'wechat_mp_feedback');
            const needsBind = gc?.status === 'needs_bind';
            return (
              <Tooltip
                key={g.game_key}
                title={
                  <div>
                    <div>游戏圈：{gc ? `${gc.status} · ${gc.message}` : '等待首次拉取'}</div>
                    <div>用户反馈：{fb ? `${fb.status} · ${fb.message}` : '等待首次拉取'}</div>
                  </div>
                }
              >
                <Button
                  size="small"
                  type={selectedGame === g.game_key ? 'primary' : 'default'}
                  onClick={() => handleSelectGame(g.game_key)}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                >
                  <GameIcon gameKey={g.game_key} name={g.display_name} size={16} />
                  <span>{g.display_name}</span>
                  {g.p0_bug_count > 0 && <Badge count={`P0:${g.p0_bug_count}`} style={{ backgroundColor: '#DC2626' }} />}
                  {g.p0_bug_count === 0 && g.valuable_count > 0 && (
                    <Badge count={g.valuable_count} style={{ backgroundColor: '#2563EB' }} />
                  )}
                  {needsBind && <ExclamationCircleOutlined style={{ color: '#D97706' }} />}
                </Button>
              </Tooltip>
            );
          })}
          <Text type="secondary" style={{ fontSize: 12, marginLeft: 'auto' }}>
            其它游戏在「游戏管理」扫码登录一次 MP 即可自动开启游戏圈 + 用户反馈定时采集
          </Text>
        </div>
      </Card>

      {/* 若当前选中游戏尚未绑定游戏圈官方账号，给出清晰 1 步操作提示 */}
      {activeGameRow?.channels.some((c) => c.status === 'needs_bind') && (
        <Alert
          type="warning"
          showIcon
          message={`「${activeGameRow.display_name}」微信游戏圈尚未绑定官方管理账号`}
          description="前往微信公众平台「功能 → 游戏能力地图 → 游戏圈 → 基础设置」绑定一次官方账号后，本系统将自动拉取该游戏全部玩家帖子与评论（无需任何开发改动）。当前微信官方「用户反馈」通道已正常工作。"
        />
      )}

      {/* 主工作区：左 15 列玩家原声流 + 右 9 列 AI 版本规划洞察 */}
      <Row gutter={[16, 16]} align="top">
        <Col xs={24} lg={15}>
          <Card
            size="small"
            title={
              <Space>
                <FilterOutlined />
                <span>
                  {selectedGameName} · 玩家原声反馈池 ({totalItems})
                </span>
              </Space>
            }
            extra={
              <Space size={12}>
                <Space size={4}>
                  <Switch size="small" checked={valuableOnly} onChange={setValuableOnly} />
                  <Text style={{ fontSize: 12 }}>仅看高价值</Text>
                </Space>
                <Space size={4}>
                  <Switch size="small" checked={includeOfficial} onChange={setIncludeOfficial} />
                  <Text style={{ fontSize: 12 }}>含官方帖</Text>
                </Space>
              </Space>
            }
          >
            {/* 筛选工具栏 */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>
              <Select
                size="small"
                style={{ width: 148 }}
                value={selectedGame}
                onChange={handleSelectGame}
                options={[
                  { value: 'all', label: '全部游戏' },
                  ...ALL_GAMES.map((g) => ({ value: g.gameKey, label: g.displayName })),
                ]}
              />
              <Select
                size="small"
                style={{ width: 126 }}
                value={sourceFilter}
                onChange={setSourceFilter}
                options={[
                  { value: 'all', label: '全部渠道' },
                  ...Object.entries(FEEDBACK_SOURCE_META).map(([k, v]) => ({ value: k, label: v.label })),
                ]}
              />
              <Select
                size="small"
                style={{ width: 146 }}
                value={categoryFilter}
                onChange={setCategoryFilter}
                options={[
                  { value: 'all', label: '全部 5 大根因' },
                  ...Object.entries(FEEDBACK_CATEGORY_META).map(([k, v]) => ({ value: k, label: v.label })),
                ]}
              />
              <Select
                size="small"
                style={{ width: 112 }}
                value={statusFilter}
                onChange={setStatusFilter}
                options={[
                  { value: 'all', label: '全部状态' },
                  ...Object.entries(FEEDBACK_STATUS_META).map(([k, v]) => ({ value: k, label: v.label })),
                ]}
              />
              <Input
                size="small"
                allowClear
                style={{ width: 190 }}
                prefix={<SearchOutlined />}
                placeholder="搜正文/作者/机型…"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
              />
            </div>

            <Spin spinning={loading}>
              {items.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '18px 0' }}>
                  <Empty
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description={
                      windowDays > 0 && (summary?.archive_player_items || 0) > 0
                        ? `${windowLabel}暂无新增玩家反馈（早期历史归档共 ${summary?.archive_player_items} 条，通常旧版问题已修复）`
                        : '当前筛选条件下暂无反馈记录'
                    }
                  />
                  {windowDays > 0 && (summary?.archive_player_items || 0) > 0 && (
                    <Button size="small" onClick={() => setWindowDays(0)}>
                      查看全部历史归档 ({summary?.archive_player_items})
                    </Button>
                  )}
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {items.map((item) => {
                    const gameName = getGameDescriptor(item.game_key)?.displayName || item.game_key;
                    const srcMeta = FEEDBACK_SOURCE_META[item.source as FeedbackSource] || { label: item.source, color: 'default' };
                    const catMeta = item.ai_category ? FEEDBACK_CATEGORY_META[item.ai_category as FeedbackCategory] : null;
                    const stMeta = FEEDBACK_STATUS_META[item.triage_status] || { label: item.triage_status, color: 'default' };
                    const prioColor = item.ai_priority ? PRIORITY_COLORS[item.ai_priority as FeedbackPriority] : '#64748B';
                    const typeLabel =
                      item.item_type === 'comment'
                        ? '评论'
                        : item.item_type === 'bug_ticket'
                          ? '异常工单'
                          : item.item_type === 'review'
                            ? '评价'
                            : '主帖';
                    const devText = item.device_info
                      ? [
                          [item.device_info.brand, item.device_info.model].filter(Boolean).join(' '),
                          item.device_info.cpuType,
                          item.device_info.system,
                          item.device_info.memorySize ? `${(item.device_info.memorySize / 1024).toFixed(1)}GB` : '',
                          item.device_info.wechatVersion ? `微信${item.device_info.wechatVersion}` : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')
                      : '';

                    return (
                      <div
                        key={item.id}
                        style={{
                          padding: '14px 16px',
                          borderRadius: 12,
                          border:
                            item.ai_priority === 'P0' && item.triage_status !== 'resolved'
                              ? '1px solid #FCA5A5'
                              : item.ai_is_valuable
                                ? '1px solid #BFDBFE'
                                : '1px solid var(--border-subtle, #E2E8F0)',
                          background: 'var(--bg-card, #FFFFFF)',
                        }}
                      >
                        {/* 顶部标签行 */}
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            flexWrap: 'wrap',
                            gap: 8,
                            marginBottom: 8,
                          }}
                        >
                          <Space size={6} wrap>
                            <GameIcon gameKey={item.game_key} name={gameName} size={18} />
                            <Text strong style={{ fontSize: 13 }}>
                              {gameName}
                            </Text>
                            <Tag color={srcMeta.color} style={{ margin: 0 }}>
                              {srcMeta.label}·{typeLabel}
                            </Tag>
                            {item.is_official && (
                              <Tag color="geekblue" style={{ margin: 0 }}>
                                官方发帖
                              </Tag>
                            )}
                            {!item.is_official && item.ai_priority && (
                              <Tag
                                style={{
                                  margin: 0,
                                  color: '#FFFFFF',
                                  backgroundColor: prioColor,
                                  borderColor: prioColor,
                                  fontWeight: 700,
                                }}
                              >
                                {item.ai_priority} · 价值 {item.ai_value_score}
                              </Tag>
                            )}
                            {catMeta && !item.is_official && (
                              <Tag color={catMeta.color} style={{ margin: 0 }}>
                                {catMeta.label}
                              </Tag>
                            )}
                            <Tag color={stMeta.color} style={{ margin: 0 }}>
                              {stMeta.label}
                              {item.target_version ? ` → ${item.target_version}` : ''}
                            </Tag>
                            {ageTagText(item.published_at) && (
                              <Tag style={{ margin: 0, color: '#64748B', background: '#F1F5F9', borderColor: '#E2E8F0' }}>
                                {ageTagText(item.published_at)}
                              </Tag>
                            )}
                          </Space>
                          <Text type="secondary" style={{ fontSize: 12 }}>
                            {formatTime(item.published_at)}
                          </Text>
                        </div>

                        {/* 作者与老玩家/设备标签行 */}
                        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
                          <Avatar size={22} src={item.author_avatar || undefined}>
                            {(item.author_name || '玩').slice(0, 1)}
                          </Avatar>
                          <Text style={{ fontSize: 12, fontWeight: 600 }}>{item.author_name || '匿名玩家'}</Text>
                          {item.author_tags.map((t) => (
                            <Tag key={t} icon={<StarOutlined />} color="gold" style={{ margin: 0, fontSize: 11 }}>
                              {t}
                            </Tag>
                          ))}
                          {devText && (
                            <Tag icon={<MobileOutlined />} color="volcano" style={{ margin: 0, fontSize: 11 }}>
                              {devText}
                            </Tag>
                          )}
                        </div>

                        {/* 原文标题与正文 */}
                        {item.title && (
                          <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 4 }}>{item.title}</div>
                        )}
                        <Paragraph
                          style={{
                            marginBottom: 8,
                            fontSize: 13,
                            whiteSpace: 'pre-wrap',
                            lineHeight: 1.6,
                            color: 'var(--text-primary, #0F172A)',
                          }}
                          ellipsis={{ rows: 5, expandable: true, symbol: '展开全文' }}
                        >
                          {item.content}
                        </Paragraph>

                        {/* 帖子附带图片预览 */}
                        {item.media_urls.length > 0 && (
                          <div style={{ marginBottom: 10 }}>
                            <Image.PreviewGroup>
                              <Space size={8} wrap>
                                {item.media_urls.slice(0, 4).map((u, idx) => (
                                  <Image
                                    key={`${item.id}-img-${idx}`}
                                    src={u}
                                    width={72}
                                    height={72}
                                    style={{ objectFit: 'cover', borderRadius: 8 }}
                                  />
                                ))}
                              </Space>
                            </Image.PreviewGroup>
                          </div>
                        )}

                        {/* AI 提炼摘要与可执行建议 */}
                        {!item.is_official && (item.ai_summary || item.ai_action_suggestion) && (
                          <div
                            style={{
                              padding: '8px 10px',
                              borderRadius: 8,
                              background: item.ai_is_valuable ? '#F0F9FF' : '#F8FAFC',
                              border: item.ai_is_valuable ? '1px solid #BAE6FD' : '1px solid #E2E8F0',
                              fontSize: 12,
                              marginBottom: 10,
                            }}
                          >
                            <div>
                              <RobotOutlined style={{ color: '#0284C7', marginRight: 6 }} />
                              <Text strong style={{ fontSize: 12 }}>
                                AI 提炼：
                              </Text>
                              <span>{item.ai_summary}</span>
                            </div>
                            {item.ai_action_suggestion && (
                              <div style={{ marginTop: 3, color: '#0F766E' }}>
                                <ThunderboltOutlined style={{ marginRight: 5 }} />
                                <span>建议动作：{item.ai_action_suggestion}</span>
                              </div>
                            )}
                            {item.owner_note && (
                              <div style={{ marginTop: 3, color: '#6D28D9' }}>
                                <span>制作人备注：{item.owner_note}</span>
                              </div>
                            )}
                          </div>
                        )}

                        {/* 底部互动指标 + 快速流转动作 */}
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            flexWrap: 'wrap',
                            gap: 8,
                          }}
                        >
                          <Space size={14} style={{ fontSize: 12, color: '#64748B' }}>
                            {item.view_count > 0 && (
                              <span>
                                <EyeOutlined /> {item.view_count}
                              </span>
                            )}
                            {item.like_count > 0 && (
                              <span>
                                <HeartOutlined /> {item.like_count}
                              </span>
                            )}
                            {item.reply_count > 0 && (
                              <span>
                                <MessageOutlined /> {item.reply_count}
                              </span>
                            )}
                          </Space>
                          {!item.is_official && (
                            <Space size={6}>
                              <Button
                                size="small"
                                type={item.triage_status === 'planned' ? 'primary' : 'default'}
                                icon={<RocketOutlined />}
                                onClick={() => openPlanModal(item)}
                              >
                                {item.triage_status === 'planned' ? '编辑规划' : '纳入版本规划'}
                              </Button>
                              {item.triage_status !== 'resolved' && (
                                <Button
                                  size="small"
                                  icon={<CheckCircleOutlined />}
                                  onClick={() => void handleQuickStatus(item, 'resolved')}
                                >
                                  已解决
                                </Button>
                              )}
                              {item.triage_status !== 'ignored' && (
                                <Button
                                  size="small"
                                  type="text"
                                  onClick={() => void handleQuickStatus(item, 'ignored')}
                                >
                                  忽略
                                </Button>
                              )}
                            </Space>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Spin>
          </Card>
        </Col>

        {/* 右侧 9 列：AI 下版本规划建议报告 */}
        <Col xs={24} lg={9}>
          <Card
            size="small"
            style={{ position: 'sticky', top: 72 }}
            title={
              <Space>
                <BulbOutlined style={{ color: '#2563EB' }} />
                <span>AI 下版本规划建议 · {selectedGameName}</span>
              </Space>
            }
            extra={
              <Space size={6}>
                {roadmap && (
                  <Tooltip title="复制为策划 Markdown，可直接粘贴给 AI 研发执行">
                    <Button size="small" icon={<CopyOutlined />} onClick={copyRoadmapMd}>
                      复制 MD
                    </Button>
                  </Tooltip>
                )}
                <Button
                  size="small"
                  type="primary"
                  ghost
                  loading={generatingRoadmap}
                  onClick={() => void handleGenerateRoadmap()}
                >
                  刷新规划
                </Button>
              </Space>
            }
          >
            {!roadmap ? (
              <div style={{ textAlign: 'center', padding: '28px 12px' }}>
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description={`尚未为「${selectedGameName}」生成玩家反馈驱动的版本规划`}
                />
                <Button
                  type="primary"
                  icon={<BulbOutlined />}
                  loading={generatingRoadmap}
                  onClick={() => void handleGenerateRoadmap()}
                >
                  立即用 AI 提炼下版本规划
                </Button>
              </div>
            ) : (
              <div>
                <Alert
                  type="info"
                  showIcon
                  style={{ marginBottom: 14 }}
                  message={
                    <span style={{ fontWeight: 600, fontSize: 13 }}>
                      制作人摘要（分析 {roadmap.total_analyzed} 条 · 高价值 {roadmap.valuable_count} 条）
                    </span>
                  }
                  description={roadmap.executive_summary}
                />

                {renderBucket('P0 必修体验 / 兼容性缺陷', '#DC2626', <BugOutlined />, roadmap.p0_fixes || [])}
                {renderBucket('P1 数值 / 玩法 / 变现体验调优', '#D97706', <ThunderboltOutlined />, roadmap.p1_improvements || [])}
                {renderBucket('P2 新内容与玩家愿望单', '#2563EB', <RocketOutlined />, roadmap.p2_wishlist || [])}

                {roadmap.community_highlights?.length > 0 && (
                  <div style={{ marginTop: 12 }}>
                    <div style={{ fontWeight: 700, fontSize: 13, color: '#059669', marginBottom: 6 }}>
                      <StarOutlined style={{ marginRight: 6 }} />
                      高价值玩家口碑亮点
                    </div>
                    <ul style={{ paddingLeft: 18, margin: 0, fontSize: 12, color: '#334155', lineHeight: 1.7 }}>
                      {roadmap.community_highlights.map((h, i) => (
                        <li key={i}>{h}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <div style={{ marginTop: 14, fontSize: 11, color: '#94A3B8', textAlign: 'right' }}>
                  生成于 {formatTime(roadmap.created_at)} · 引擎：{roadmap.model}
                </div>
              </div>
            )}
          </Card>
        </Col>
      </Row>

      {/* 纳入版本规划弹窗 */}
      <Modal
        open={Boolean(planModalItem)}
        title="纳入版本迭代规划"
        confirmLoading={savingPlan}
        onOk={() => void handleSavePlan()}
        onCancel={() => setPlanModalItem(null)}
        okText="确认纳入规划"
      >
        {planModalItem && (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <div style={{ padding: '10px 12px', borderRadius: 8, background: '#F8FAFC', fontSize: 12 }}>
              <Text strong>玩家原声：</Text>
              <div>{planModalItem.content.slice(0, 220)}</div>
            </div>
            <div>
              <Text style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>计划落地的目标版本号（选填）</Text>
              <Input
                placeholder="例如 v2.34.0 / v1.1.0"
                value={planTargetVersion}
                onChange={(e) => setPlanTargetVersion(e.target.value)}
              />
            </div>
            <div>
              <Text style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>研发/策划处理备注</Text>
              <Input.TextArea
                rows={3}
                placeholder="记录具体的排查方向或优化方案…"
                value={planOwnerNote}
                onChange={(e) => setPlanOwnerNote(e.target.value)}
              />
            </div>
          </Space>
        )}
      </Modal>
    </div>
  );
}
