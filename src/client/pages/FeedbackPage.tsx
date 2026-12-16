import {
  BugOutlined,
  BulbOutlined,
  CheckCircleOutlined,
  CloudSyncOutlined,
  CopyOutlined,
  EyeOutlined,
  FilterOutlined,
  HeartOutlined,
  MessageOutlined,
  MobileOutlined,
  PlusOutlined,
  QrcodeOutlined,
  RadarChartOutlined,
  RobotOutlined,
  RocketOutlined,
  SearchOutlined,
  StarOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import {
  Alert,
  Avatar,
  Button,
  Card,
  Col,
  Empty,
  Image,
  Input,
  Modal,
  Row,
  Segmented,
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
  type FeedbackGameOverviewRow,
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

interface ItemsResp {
  ok: boolean;
  items: PlayerFeedbackItemRecord[];
  total: number;
}

interface RoadmapResp {
  ok: boolean;
  digest: FeedbackRoadmapDigest | null;
}

interface ScanJobState {
  gameKey: string;
  gameName: string;
  jobId: number | null;
  status: string;
  stepText: string;
  qrImage: string;
  error: string;
}

const WINDOW_SEGMENTS = [
  { value: 7, label: '近7天' },
  { value: 30, label: '近30天' },
  { value: 90, label: '近90天' },
  { value: 0, label: '全部历史' },
];

const CORE_CATEGORIES: Array<{ key: FeedbackCategory; label: string; color: string }> = [
  { key: 'bug_crash', label: '闪退/黑屏/卡顿', color: '#fb7185' },
  { key: 'save_ad_issue', label: '存档/广告异常', color: '#fb923c' },
  { key: 'balance_monetization', label: '数值/难度/广告', color: '#fbbf24' },
  { key: 'expectation_gap', label: '玩法理解/引导', color: '#a78bfa' },
  { key: 'feature_praise', label: '建议/老玩家口碑', color: '#34d399' },
];

const CHANNEL_ORDER: Array<{ key: FeedbackSource; label: string; dot: string }> = [
  { key: 'wechat_game_circle', label: '微信游戏圈', dot: '#34d399' },
  { key: 'wechat_mp_feedback', label: '微信用户反馈', dot: '#fb7185' },
  { key: 'taptap_review', label: 'TapTap评价', dot: '#38bdf8' },
  { key: 'wechat_channels_comment', label: '微信视频号', dot: '#a78bfa' },
  { key: 'douyin_comment', label: '抖音评论', dot: '#f472b6' },
  { key: 'in_game_feedback', label: '游戏内/外部录入', dot: '#818cf8' },
];

const PRIORITY_COLORS: Record<FeedbackPriority, string> = {
  P0: '#e11d48',
  P1: '#d97706',
  P2: '#2563eb',
  P3: '#475569',
};

function formatTime(ts?: number | null): string {
  if (!ts) return '-';
  return dayjs(ts).format('YYYY-MM-DD HH:mm');
}

function ageTagText(ts?: number | null): string {
  if (!ts) return '';
  const days = Math.floor((Date.now() - ts) / 86_400_000);
  if (days <= 30) return '';
  if (days >= 60) return `早期历史·${Math.floor(days / 30)}个月前`;
  return `早期历史·${days}天前`;
}

function buildRoadmapMarkdown(gameName: string, digest: FeedbackRoadmapDigest): string {
  const lines: string[] = [
    `# ${gameName} · 玩家反馈驱动下版本规划建议`,
    '',
    `- 生成时间：${formatTime(digest.created_at)} | 模型：${digest.model}`,
    `- 分析样本：近 ${digest.window_days || '全历史'} 天共 ${digest.total_analyzed} 条玩家原声，筛出 ${digest.valuable_count} 条高价值反馈`,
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
  const [valuableOnly, setValuableOnly] = useState<boolean>(true);
  const [includeOfficial, setIncludeOfficial] = useState<boolean>(false);
  const [searchText, setSearchText] = useState<string>('');
  const [showFullMatrix, setShowFullMatrix] = useState<boolean>(true);

  const [overview, setOverview] = useState<OverviewResp | null>(null);
  const [items, setItems] = useState<PlayerFeedbackItemRecord[]>([]);
  const [totalItems, setTotalItems] = useState<number>(0);
  const [roadmap, setRoadmap] = useState<FeedbackRoadmapDigest | null>(null);

  const [loading, setLoading] = useState<boolean>(true);
  const [syncing, setSyncing] = useState<boolean>(false);
  const [triagingAi, setTriagingAi] = useState<boolean>(false);
  const [generatingRoadmap, setGeneratingRoadmap] = useState<boolean>(false);

  // 纳入规划弹窗
  const [planModalItem, setPlanModalItem] = useState<PlayerFeedbackItemRecord | null>(null);
  const [planTargetVersion, setPlanTargetVersion] = useState<string>('');
  const [planOwnerNote, setPlanOwnerNote] = useState<string>('');
  const [savingPlan, setSavingPlan] = useState<boolean>(false);

  // 手动录入外部舆情弹窗
  const [manualOpen, setManualOpen] = useState<boolean>(false);
  const [manualGame, setManualGame] = useState<string>('blackrosa');
  const [manualSource, setManualSource] = useState<FeedbackSource>('douyin_comment');
  const [manualAuthor, setManualAuthor] = useState<string>('');
  const [manualDevice, setManualDevice] = useState<string>('');
  const [manualTitle, setManualTitle] = useState<string>('');
  const [manualContent, setManualContent] = useState<string>('');
  const [savingManual, setSavingManual] = useState<boolean>(false);

  // 扫码接入微信 MP 官方反馈弹窗
  const [scanModal, setScanModal] = useState<ScanJobState | null>(null);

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

  const handleSyncNow = async (wechatOnly = false) => {
    setSyncing(true);
    try {
      const res = await fetchJson<{ ok: boolean; partial?: boolean; job?: { id: number } | null; message?: string; error?: string }>(
        '/api/manage/feedback/sync-now',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ game_key: selectedGame, source: wechatOnly ? 'wechat_mp_feedback' : 'all' }),
        },
      );
      if (res.partial) message.warning(res.message || '部分渠道未同步，已保留原记录');
      else if (!res.ok) throw new Error(res.error || '触发同步失败');
      else message.success(res.message || '已同步');
      const jobId = res.job?.id;
      if (jobId) {
        let finished = false;
        for (let i = 0; i < 45; i++) {
          await new Promise((r) => setTimeout(r, 2500));
          const jr = await fetchJson<{ ok: boolean; job?: { status: string; step_text?: string; error_message?: string } }>(
            `/api/manage/releases/jobs/${jobId}`,
          ).catch(() => null);
          const st = jr?.job?.status;
          if (st === 'succeeded') {
            finished = true;
            const txt = jr?.job?.step_text || '全游舆情同步完成！';
            if (txt.includes('⚠️') || /失败|部分更新/.test(txt)) message.warning(txt);
            else message.success(txt);
            await loadAll();
            return;
          }
          if (st === 'failed') {
            finished = true;
            message.error(jr?.job?.error_message || jr?.job?.step_text || '同步任务失败，当前舆情未更新到最新');
            break;
          }
        }
        if (!finished) {
          message.warning('游戏圈拉取耗时较长，后台仍在继续同步，当前展示可能还不是最新，请稍后刷新');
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
        body: JSON.stringify({ game_key: selectedGame, force_recheck: forceRecheck, limit: 25 }),
      });
      if (res.triaged_count === 0) {
        message.info('当前所有玩家反馈均已完成 AI 筛选评分');
      } else {
        message.success(`AI（${res.model}）已完成 ${res.triaged_count} 条反馈评分，筛出 ${res.valuable_count} 条高价值信号！`);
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

  const handleSaveManual = async () => {
    if (!manualContent.trim()) {
      message.warning('请输入玩家反馈原文');
      return;
    }
    setSavingManual(true);
    try {
      const res = await fetchJson<{ ok: boolean; error?: string }>('/api/manage/feedback/manual', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          game_key: manualGame,
          source: manualSource,
          author_name: manualAuthor.trim() || undefined,
          device_model: manualDevice.trim() || undefined,
          title: manualTitle.trim() || undefined,
          content: manualContent.trim(),
        }),
      });
      if (!res.ok) throw new Error(res.error || '录入失败');
      message.success('已录入并自动完成 AI 价值评分与归类！');
      setManualOpen(false);
      setManualTitle('');
      setManualContent('');
      setManualAuthor('');
      setManualDevice('');
      await loadAll();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '录入失败');
    } finally {
      setSavingManual(false);
    }
  };

  // 一键在本页扫码接入任意游戏的微信 MP 官方反馈工单
  const handleConnectMpSession = async (gameKey: string, gameName: string) => {
    setScanModal({
      gameKey,
      gameName,
      jobId: null,
      status: 'starting',
      stepText: `正在为「${gameName}」拉起微信公众平台登录二维码…`,
      qrImage: '',
      error: '',
    });
    try {
      const res = await fetchJson<{ ok: boolean; job?: { id: number }; error?: string }>(
        `/api/manage/releases/${encodeURIComponent(gameKey)}/runner-sync`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ platform: 'wechat', actor: 'GameOS舆情中心', source: 'web' }),
        },
      );
      if (!res.ok || !res.job?.id) throw new Error(res.error || '创建扫码任务失败');
      const jobId = res.job.id;
      setScanModal((prev) => (prev ? { ...prev, jobId, status: 'running' } : null));

      for (let i = 0; i < 65; i++) {
        await new Promise((r) => setTimeout(r, 2000));
        const jr = await fetchJson<{
          ok: boolean;
          job?: { status: string; step_text?: string; qr_image_base64?: string; error_message?: string };
        }>(`/api/manage/releases/jobs/${jobId}`).catch(() => null);
        const j = jr?.job;
        if (!j) continue;
        setScanModal((prev) =>
          prev && prev.jobId === jobId
            ? {
                ...prev,
                status: j.status,
                stepText: j.step_text || prev.stepText,
                qrImage: j.status === 'awaiting_scan' ? j.qr_image_base64 || prev.qrImage : '',
                error: j.error_message || '',
              }
            : prev,
        );
        if (j.status === 'succeeded') {
          message.success(`「${gameName}」MP 会话已保活接入，正在同步最新官方反馈工单！`);
          await fetchJson('/api/manage/feedback/sync-now', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ game_key: gameKey, actor: 'GameOS舆情中心' }),
          }).catch(() => {});
          await loadAll();
          return;
        }
        if (j.status === 'failed' || j.status === 'cancelled') {
          return;
        }
      }
    } catch (err) {
      setScanModal((prev) =>
        prev
          ? { ...prev, status: 'failed', error: err instanceof Error ? err.message : '拉起扫码失败' }
          : null,
      );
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

  // 计算覆盖率统计（基于全部 15 款工作室游戏）
  const coverageStats = useMemo(() => {
    const games = overview?.games || [];
    let circleOk = 0;
    let circleNeedsBind = 0;
    let mpOk = 0;
    let tapOk = 0;
    for (const g of games) {
      const gc = g.channels.find((c) => c.source === 'wechat_game_circle');
      const mp = g.channels.find((c) => c.source === 'wechat_mp_feedback');
      const tap = g.channels.find((c) => c.source === 'taptap_review');
      if (gc?.status === 'ok') circleOk += 1;
      else if (gc?.status === 'needs_bind') circleNeedsBind += 1;
      if (g.mp_session_alive || mp?.status === 'ok') mpOk += 1;
      if (tap?.status === 'ok' || getGameDescriptor(g.game_key)?.taptapAppId) tapOk += 1;
    }
    return { total: games.length || ALL_GAMES.length, circleOk, circleNeedsBind, mpOk, tapOk };
  }, [overview]);

  // 当前视图 KPI（选中单游时聚焦该游戏数据，全部游戏时看大盘）
  const displayKpi = useMemo(() => {
    if (activeGameRow) {
      return {
        playerItems: activeGameRow.player_items,
        valuableCount: activeGameRow.valuable_count,
        p0BugCount: activeGameRow.p0_bug_count,
        plannedCount: activeGameRow.planned_count,
        archivePlayerItems: activeGameRow.archive_player_items,
      };
    }
    return {
      playerItems: summary?.player_items ?? 0,
      valuableCount: summary?.valuable_count ?? 0,
      p0BugCount: summary?.p0_bug_count ?? 0,
      plannedCount: summary?.planned_count ?? 0,
      archivePlayerItems: summary?.archive_player_items ?? 0,
    };
  }, [activeGameRow, summary]);

  const valuableRate =
    displayKpi.playerItems > 0 ? Math.round((displayKpi.valuableCount / displayKpi.playerItems) * 100) : 0;

  const totalSubstantiveCat = useMemo(
    () => CORE_CATEGORIES.reduce((acc, c) => acc + Number(overview?.category_counts?.[c.key] || 0), 0),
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

  const renderBucket = (
    title: string,
    tone: 'p0' | 'p1' | 'p2',
    color: string,
    icon: React.ReactNode,
    list: FeedbackRoadmapBucketItem[],
  ) => {
    if (!list.length) return null;
    return (
      <div style={{ marginBottom: 16 }}>
        <div className="fb-rm-bucket-head" style={{ color }}>
          {icon}
          <span>{title}</span>
          <Tag color={tone === 'p0' ? 'error' : tone === 'p1' ? 'warning' : 'processing'} style={{ marginLeft: 4 }}>
            {list.length}
          </Tag>
        </div>
        <Space direction="vertical" size={9} style={{ width: '100%' }}>
          {list.map((b, idx) => (
            <div key={`${b.title}-${idx}`} className={`fb-rm-card tone-${tone}`}>
              <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
                <span className="fb-rm-card-title">{b.title}</span>
                <Tag
                  color={b.priority === 'P0' ? 'error' : b.priority === 'P1' ? 'warning' : 'processing'}
                  style={{ margin: 0, flexShrink: 0 }}
                >
                  {b.priority}
                </Tag>
              </div>
              <div className="fb-rm-card-rationale">{b.rationale}</div>
              <div className="fb-rm-card-action">
                <ThunderboltOutlined style={{ marginRight: 5 }} />
                建议：{b.suggested_action}
              </div>
              {b.evidence_quotes?.length > 0 && (
                <div className="fb-rm-card-quote">“{b.evidence_quotes.slice(0, 2).join('” / “')}”</div>
              )}
            </div>
          ))}
        </Space>
      </div>
    );
  };

  const renderGameCell = (g: FeedbackGameOverviewRow) => {
    const gc = g.channels.find((c) => c.source === 'wechat_game_circle');
    const mp = g.channels.find((c) => c.source === 'wechat_mp_feedback');
    const tap = g.channels.find((c) => c.source === 'taptap_review');
    const hasTap = Boolean(tap?.status === 'ok' || getGameDescriptor(g.game_key)?.taptapAppId);
    const isActive = selectedGame === g.game_key;
    const countVal = windowDays > 0 ? g.player_items : g.archive_player_items;
    const badgeCls = g.p0_bug_count > 0 ? 'is-p0' : countVal > 0 ? 'is-hot' : 'is-muted';

    return (
      <Tooltip
        key={g.game_key}
        title={
          <div style={{ fontSize: 12, lineHeight: 1.6 }}>
            <div style={{ fontWeight: 700, marginBottom: 4 }}>{g.display_name}（{g.game_key}）</div>
            <div>微信游戏圈：{gc ? `${gc.status} · ${gc.message}` : '等待首次跨游同步'}</div>
            <div>官方反馈工单：{mp ? `${mp.status} · ${mp.message}` : g.mp_session_alive ? '已保活' : '未扫码接入'}</div>
            {hasTap && <div>TapTap 评价：{tap ? `${tap.status} · ${tap.message}` : '云端自动巡检中'}</div>}
            <div style={{ opacity: 0.8, marginTop: 3 }}>
              {windowLabel} {g.player_items} 条 · 历史归档 {g.archive_player_items} 条
            </div>
          </div>
        }
      >
        <div
          className={`fb-game-cell ${isActive ? 'is-active' : ''}`}
          onClick={() => handleSelectGame(isActive ? 'all' : g.game_key)}
        >
          <div className="fb-game-cell-top">
            <div className="fb-game-cell-id">
              <GameIcon gameKey={g.game_key} name={g.display_name} size={20} />
              <span className="fb-game-cell-name">{g.display_name}</span>
            </div>
            <span className={`fb-game-cell-cnt ${badgeCls}`}>
              {g.p0_bug_count > 0
                ? `P0·${g.p0_bug_count}`
                : countVal > 0
                  ? countVal
                  : g.archive_player_items > 0
                    ? `史${g.archive_player_items}`
                    : '0'}
            </span>
          </div>
          <div className="fb-game-cell-chs">
            <div className="fb-ch-dots">
              <span
                className={`fb-ch-pill ${gc?.status === 'ok' ? 'ok' : gc?.status === 'needs_bind' ? 'warn' : 'off'}`}
              >
                {gc?.status === 'ok' ? '游戏圈✓' : gc?.status === 'needs_bind' ? '圈待绑' : '游戏圈'}
              </span>
              <span className={`fb-ch-pill ${g.mp_session_alive || mp?.status === 'ok' ? 'ok' : 'off'}`}>
                {g.mp_session_alive || mp?.status === 'ok' ? '工单✓' : '工单'}
              </span>
              {hasTap && <span className="fb-ch-pill tap">Tap✓</span>}
            </div>
            {!g.mp_session_alive && (
              <span
                className="fb-scan-link"
                onClick={(e) => {
                  e.stopPropagation();
                  void handleConnectMpSession(g.game_key, g.display_name);
                }}
              >
                <QrcodeOutlined style={{ marginRight: 2 }} />
                接入
              </span>
            )}
          </div>
        </div>
      </Tooltip>
    );
  };

  return (
    <div className="fb-page">
      {/* 1. Aurora Glass Command Header */}
      <div className="fb-hero">
        <div className="fb-hero-row">
          <div className="fb-hero-title-wrap">
            <div className="fb-hero-title-line">
              <Title level={4} className="fb-hero-title">
                玩家舆情情报与版本规划中心
              </Title>
              <span className="fb-live-pill">
                <span className="fb-live-dot" />
                全 {coverageStats.total} 游多渠道自动汇聚
              </span>
            </div>
            <div className="fb-hero-sub">
              微信用户反馈走微信官方接口直拉（不依赖本机执行器）；游戏圈按本机执行器与 MP 会话自动汇聚
              {overview?.sync_health?.last_ok_sync_at
                ? ` · 最近成功同步：${dayjs(overview.sync_health.last_ok_sync_at).format('MM-DD HH:mm')}（${overview.sync_health.headline}）`
                : ''}
            </div>
          </div>

          <Space wrap size={8}>
            <Segmented
              value={windowDays}
              onChange={(v) => setWindowDays(Number(v))}
              options={WINDOW_SEGMENTS}
            />
            <Button icon={<CloudSyncOutlined />} loading={syncing} onClick={() => void handleSyncNow(true)}>
              同步微信用户反馈
            </Button>
            <Button loading={syncing} onClick={() => void handleSyncNow()}>
              同步全部渠道
            </Button>
            <Button icon={<RobotOutlined />} loading={triagingAi} onClick={() => void handleRunAiTriage(false)}>
              AI 补评未打分
            </Button>
            <Button
              icon={<PlusOutlined />}
              onClick={() => {
                setManualGame(selectedGame !== 'all' ? selectedGame : 'blackrosa');
                setManualOpen(true);
              }}
            >
              录入外部舆情
            </Button>
            <Button
              type="primary"
              icon={<BulbOutlined />}
              loading={generatingRoadmap}
              onClick={() => void handleGenerateRoadmap()}
            >
              生成{windowLabel}规划
            </Button>
          </Space>
        </div>
      </div>

      {/* 1.5 同步健康与未更新告警条（拉取失败/登录态过期/执行器离线/数据陈旧必显原因） */}
      {overview?.sync_health && overview.sync_health.status !== 'ok' && (
        <Alert
          type={overview.sync_health.status === 'error' ? 'error' : 'warning'}
          showIcon
          style={{ marginBottom: 14, borderRadius: 12 }}
          message={overview.sync_health.headline}
          description={
            overview.sync_health.reasons.length > 0
              ? overview.sync_health.reasons.join('；')
              : '部分或全部渠道未成功拉取，当前数据可能不是最新，请检查执行器与微信登录态后重试。'
          }
          action={
            <Button size="small" loading={syncing} onClick={() => void handleSyncNow()}>
              重试同步
            </Button>
          }
        />
      )}

      {valuableOnly && overview?.sync_health && overview.sync_health.hidden_newer_count > 0 && (
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 14, borderRadius: 12 }}
          message={`已同步至最新（${overview.sync_health.latest_item_at ? dayjs(overview.sync_health.latest_item_at).format('MM-DD HH:mm') : ''}），另有 ${overview.sync_health.hidden_newer_count} 条近期玩家原声被「仅看高价值」折叠`}
          action={
            <Button size="small" type="link" onClick={() => setValuableOnly(false)}>
              展开查看全部最新
            </Button>
          }
        />
      )}

      {/* 2. Executive 4 KPI Glass Tiles */}
      <div className="fb-kpi-grid">
        <div className="fb-kpi-tile">
          <div className="fb-kpi-accent" style={{ background: 'linear-gradient(90deg, var(--ga-accent), transparent)' }} />
          <div className="fb-kpi-label">
            <span>{selectedGameName} · {windowLabel}玩家原声</span>
            <span className="mono" style={{ fontSize: 11 }}>已剔除官方帖</span>
          </div>
          <div className="fb-kpi-val-row">
            <span className="fb-kpi-val">{displayKpi.playerItems}</span>
            <span className="fb-kpi-sub">
              历史归档共 {displayKpi.archivePlayerItems} 条
            </span>
          </div>
          <div className="fb-kpi-bar">
            <div
              className="fb-kpi-bar-fill"
              style={{
                width: `${Math.min(100, Math.round((coverageStats.circleOk / Math.max(1, coverageStats.total)) * 100))}%`,
                background: 'var(--ga-accent)',
              }}
            />
          </div>
        </div>

        <div className="fb-kpi-tile">
          <div className="fb-kpi-accent" style={{ background: 'linear-gradient(90deg, var(--ga-info), transparent)' }} />
          <div className="fb-kpi-label">
            <span>AI 筛出高价值信号（≥60分）</span>
            <span className="mono" style={{ fontSize: 11, color: 'var(--ga-info)' }}>
              信号率 {displayKpi.playerItems > 0 ? `${valuableRate}%` : '—'}
            </span>
          </div>
          <div className="fb-kpi-val-row">
            <span className="fb-kpi-val" style={{ color: 'var(--ga-info)' }}>
              {displayKpi.valuableCount}
            </span>
            <span className="fb-kpi-sub">自动过滤纯打卡/表情水帖</span>
          </div>
          <div className="fb-kpi-bar">
            <div className="fb-kpi-bar-fill" style={{ width: `${valuableRate}%`, background: 'var(--ga-info)' }} />
          </div>
        </div>

        <div className="fb-kpi-tile">
          <div
            className="fb-kpi-accent"
            style={{
              background:
                displayKpi.p0BugCount > 0
                  ? 'linear-gradient(90deg, var(--ga-danger), transparent)'
                  : 'linear-gradient(90deg, var(--ga-brand-emerald), transparent)',
            }}
          />
          <div className="fb-kpi-label">
            <span>P0 崩溃 / 严重体验阻断</span>
            <span
              className="mono"
              style={{
                fontSize: 11,
                color: displayKpi.p0BugCount > 0 ? 'var(--ga-danger)' : 'var(--ga-brand-emerald)',
              }}
            >
              {displayKpi.p0BugCount > 0 ? '需优先修复' : '运行平稳'}
            </span>
          </div>
          <div className="fb-kpi-val-row">
            <span
              className="fb-kpi-val"
              style={{ color: displayKpi.p0BugCount > 0 ? 'var(--ga-danger)' : 'var(--ga-brand-emerald)' }}
            >
              {displayKpi.p0BugCount}
            </span>
            <span className="fb-kpi-sub">含精确机型 / CPU / 系统参数</span>
          </div>
          <div className="fb-kpi-bar">
            <div
              className="fb-kpi-bar-fill"
              style={{
                width: displayKpi.p0BugCount > 0 ? '100%' : '18%',
                background: displayKpi.p0BugCount > 0 ? 'var(--ga-danger)' : 'var(--ga-brand-emerald)',
              }}
            />
          </div>
        </div>

        <div className="fb-kpi-tile">
          <div className="fb-kpi-accent" style={{ background: 'linear-gradient(90deg, #a78bfa, transparent)' }} />
          <div className="fb-kpi-label">
            <span>已纳入下版本迭代规划</span>
            <span className="mono" style={{ fontSize: 11, color: '#a78bfa' }}>
              全渠道覆盖 {coverageStats.circleOk}/{coverageStats.total}
            </span>
          </div>
          <div className="fb-kpi-val-row">
            <span className="fb-kpi-val" style={{ color: '#a78bfa' }}>
              {displayKpi.plannedCount}
            </span>
            <span className="fb-kpi-sub">已闭环追踪至目标版本号</span>
          </div>
          <div className="fb-kpi-bar">
            <div
              className="fb-kpi-bar-fill"
              style={{
                width: `${
                  displayKpi.valuableCount > 0
                    ? Math.min(100, Math.round((displayKpi.plannedCount / displayKpi.valuableCount) * 100))
                    : 0
                }%`,
                background: '#a78bfa',
              }}
            />
          </div>
        </div>
      </div>

      {/* 3. 全工作室 15 款游戏全景覆盖矩阵 */}
      <div className="fb-panel">
        <div className="fb-panel-head">
          <div className="fb-panel-title">
            <RadarChartOutlined style={{ color: 'var(--ga-brand-emerald)' }} />
            <span>全工作室 15 游舆情全景矩阵</span>
            <Tag color="success" style={{ margin: 0 }}>
              游戏圈直通 {coverageStats.circleOk}/{coverageStats.total}
            </Tag>
            <Tag color="processing" style={{ margin: 0 }}>
              MP工单保活 {coverageStats.mpOk}/{coverageStats.total}
            </Tag>
            <Tag color="cyan" style={{ margin: 0 }}>
              TapTap 自动发现 {coverageStats.tapOk} 款
            </Tag>
            {coverageStats.circleNeedsBind > 0 && (
              <Tag color="warning" style={{ margin: 0 }}>
                {coverageStats.circleNeedsBind} 款待绑游戏圈官方号
              </Tag>
            )}
          </div>
          <Space size={8}>
            {selectedGame !== 'all' && (
              <Button size="small" onClick={() => handleSelectGame('all')}>
                返回全部 15 款游戏
              </Button>
            )}
            <Button size="small" type="text" onClick={() => setShowFullMatrix((v) => !v)}>
              {showFullMatrix ? '收起矩阵' : '展开全部 15 游'}
            </Button>
          </Space>
        </div>

        {showFullMatrix && (
          <div className="fb-matrix-grid">
            {(overview?.games || []).map(renderGameCell)}
          </div>
        )}
      </div>

      {/* 若当前选中游戏尚未绑定游戏圈官方账号，给出清晰 1 步操作提示 */}
      {activeGameRow?.channels.some((c) => c.status === 'needs_bind') && (
        <Alert
          type="warning"
          showIcon
          message={`「${activeGameRow.display_name}」微信游戏圈尚未绑定官方管理号`}
          description="前往微信公众平台「功能 → 游戏能力地图 → 游戏圈 → 基础设置」绑定一次官方号后，无需任何二次开发或额外扫码，本系统跨全游网关将在下个 30 分钟周期自动拉取该游戏全部玩家帖子与评论。"
        />
      )}

      {/* 4. 渠道来源 + 5 大根因结构化分类分布条 */}
      <div className="fb-panel" style={{ padding: '13px 18px' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="fb-chip-row">
            <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--ga-text-muted)', marginRight: 2 }}>
              渠道 ({windowLabel})
            </span>
            <button
              type="button"
              className={`fb-chip-btn ${sourceFilter === 'all' ? 'is-on' : ''}`}
              onClick={() => setSourceFilter('all')}
            >
              <span>全部渠道</span>
              <span className="fb-chip-cnt">{displayKpi.playerItems}</span>
            </button>
            {CHANNEL_ORDER.map((ch) => {
              const cnt = Number(overview?.source_counts?.[ch.key] || 0);
              return (
                <button
                  key={ch.key}
                  type="button"
                  className={`fb-chip-btn ${sourceFilter === ch.key ? 'is-on' : ''}`}
                  onClick={() => setSourceFilter(ch.key)}
                >
                  <span className="fb-chip-dot" style={{ background: ch.dot }} />
                  <span>{ch.label}</span>
                  <span className="fb-chip-cnt">{cnt}</span>
                </button>
              );
            })}
          </div>

          <div>
            <div className="fb-dist-bar">
              {totalSubstantiveCat > 0 ? (
                CORE_CATEGORIES.map((c) => {
                  const cnt = Number(overview?.category_counts?.[c.key] || 0);
                  if (!cnt) return null;
                  return (
                    <Tooltip key={c.key} title={`${c.label}：${cnt} 条 (${Math.round((cnt / totalSubstantiveCat) * 100)}%)`}>
                      <div
                        className="fb-dist-seg"
                        style={{
                          width: `${(cnt / totalSubstantiveCat) * 100}%`,
                          background: c.color,
                        }}
                      />
                    </Tooltip>
                  );
                })
              ) : (
                <div className="fb-dist-seg" style={{ width: '100%', background: 'var(--ga-border)' }} />
              )}
            </div>

            <div className="fb-chip-row">
              <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--ga-text-muted)', marginRight: 2 }}>
                5大根因
              </span>
              <button
                type="button"
                className={`fb-chip-btn ${categoryFilter === 'all' ? 'is-on' : ''}`}
                onClick={() => setCategoryFilter('all')}
              >
                <span>全部分类</span>
              </button>
              {CORE_CATEGORIES.map((c) => {
                const cnt = Number(overview?.category_counts?.[c.key] || 0);
                return (
                  <button
                    key={c.key}
                    type="button"
                    className={`fb-chip-btn ${categoryFilter === c.key ? 'is-on' : ''}`}
                    onClick={() => setCategoryFilter(c.key)}
                  >
                    <span className="fb-chip-dot" style={{ background: c.color }} />
                    <span>{c.label}</span>
                    <span className="fb-chip-cnt">{cnt}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* 5. 主工作区：左 15 列玩家原声流 + 右 9 列 AI 版本规划洞察 */}
      <Row gutter={[16, 16]} align="top">
        <Col xs={24} lg={15}>
          <Card
            size="small"
            title={
              <Space>
                <FilterOutlined style={{ color: 'var(--ga-accent)' }} />
                <span>
                  {selectedGameName} · 玩家原声反馈池 ({totalItems})
                </span>
              </Space>
            }
            extra={
              <Space size={14}>
                <Space size={5}>
                  <Switch size="small" checked={valuableOnly} onChange={setValuableOnly} />
                  <Text style={{ fontSize: 12 }}>仅看高价值</Text>
                </Space>
                <Space size={5}>
                  <Switch size="small" checked={includeOfficial} onChange={setIncludeOfficial} />
                  <Text style={{ fontSize: 12 }}>含官方帖</Text>
                </Space>
              </Space>
            }
          >
            {/* 精细筛选栏 */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>
              <Select
                size="small"
                style={{ width: 148 }}
                value={selectedGame}
                onChange={handleSelectGame}
                options={[
                  { value: 'all', label: '全部 15 款游戏' },
                  ...ALL_GAMES.map((g) => ({ value: g.gameKey, label: g.displayName })),
                ]}
              />
              <Select
                size="small"
                style={{ width: 132 }}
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
                style={{ width: 200 }}
                prefix={<SearchOutlined />}
                placeholder="搜正文/作者/机型…"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
              />
            </div>

            <Spin spinning={loading}>
              {items.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '26px 12px' }}>
                  <Empty
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description={
                      valuableOnly && displayKpi.playerItems > 0
                        ? `${windowLabel}共有 ${displayKpi.playerItems} 条玩家动态，其中高价值反馈 0 条（其余为普通打卡/短评）`
                        : windowDays > 0 && displayKpi.archivePlayerItems > 0
                          ? `${windowLabel}暂无新增玩家反馈（早期历史归档共 ${displayKpi.archivePlayerItems} 条）`
                          : '当前筛选条件下暂无反馈记录'
                    }
                  />
                  <Space wrap style={{ marginTop: 8 }}>
                    {valuableOnly && displayKpi.playerItems > 0 && (
                      <Button size="small" onClick={() => setValuableOnly(false)}>
                        显示全部 {displayKpi.playerItems} 条原声（含打卡）
                      </Button>
                    )}
                    {windowDays > 0 && displayKpi.archivePlayerItems > 0 && (
                      <Button size="small" type="primary" ghost onClick={() => setWindowDays(0)}>
                        查看全部历史归档 ({displayKpi.archivePlayerItems})
                      </Button>
                    )}
                    {(sourceFilter !== 'all' || categoryFilter !== 'all' || statusFilter !== 'all' || searchText) && (
                      <Button
                        size="small"
                        onClick={() => {
                          setSourceFilter('all');
                          setCategoryFilter('all');
                          setStatusFilter('all');
                          setSearchText('');
                        }}
                      >
                        重置筛选
                      </Button>
                    )}
                  </Space>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {items.map((item) => {
                    const gameName = getGameDescriptor(item.game_key)?.displayName || item.game_key;
                    const srcMeta = FEEDBACK_SOURCE_META[item.source as FeedbackSource] || {
                      label: item.source,
                      color: 'default',
                    };
                    const catMeta = item.ai_category ? FEEDBACK_CATEGORY_META[item.ai_category as FeedbackCategory] : null;
                    const stMeta = FEEDBACK_STATUS_META[item.triage_status] || {
                      label: item.triage_status,
                      color: 'default',
                    };
                    const prioColor = item.ai_priority ? PRIORITY_COLORS[item.ai_priority as FeedbackPriority] : '#475569';
                    const ageTxt = ageTagText(item.published_at);
                    const isArchive = Boolean(ageTxt);
                    const prioCls =
                      !isArchive && item.ai_priority === 'P0' && item.triage_status !== 'resolved'
                        ? 'prio-p0'
                        : item.ai_priority === 'P1'
                          ? 'prio-p1'
                          : item.ai_is_valuable
                            ? 'prio-p2'
                            : '';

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
                      <div key={item.id} className={`fb-item-card ${prioCls} ${isArchive ? 'is-archive' : ''}`}>
                        {/* 顶部标签行 */}
                        <div className="fb-item-head">
                          <Space size={6} wrap>
                            <GameIcon gameKey={item.game_key} name={gameName} size={20} />
                            <span className="fb-item-gname">{gameName}</span>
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
                                  backgroundColor: isArchive ? '#475569' : prioColor,
                                  borderColor: isArchive ? '#64748b' : prioColor,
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
                            {ageTxt && <span className="fb-age-pill">{ageTxt}</span>}
                          </Space>
                          <span className="fb-item-time">{formatTime(item.published_at)}</span>
                        </div>

                        {/* 作者与老玩家/星级/设备标签行 */}
                        <div className="fb-item-author-row">
                          <Avatar
                            size={22}
                            src={
                              item.author_avatar ? (
                                <img src={item.author_avatar} alt="" referrerPolicy="no-referrer" />
                              ) : undefined
                            }
                          >
                            {(item.author_name || '玩').slice(0, 1)}
                          </Avatar>
                          <span className="fb-item-author">{item.author_name || '匿名玩家'}</span>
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
                        {item.title && <div className="fb-item-title">{item.title}</div>}
                        <Paragraph
                          className="fb-item-content"
                          ellipsis={{ rows: 5, expandable: true, symbol: '展开全文' }}
                        >
                          {item.content}
                        </Paragraph>

                        {/* 帖子附带图片预览 */}
                        {item.media_urls.length > 0 && (
                          <div style={{ marginBottom: 10 }}>
                            <Image.PreviewGroup>
                              <Space size={8} wrap>
                                {item.media_urls.slice(0, 9).map((u, idx) => (
                                  <Image
                                    key={`${item.id}-img-${idx}`}
                                    src={u}
                                    referrerPolicy="no-referrer"
                                    width={76}
                                    height={76}
                                    style={{ objectFit: 'cover', borderRadius: 8, border: '1px solid var(--ga-border)' }}
                                  />
                                ))}
                              </Space>
                            </Image.PreviewGroup>
                          </div>
                        )}

                        {/* AI 提炼摘要与可执行建议（暗/亮双主题高对比度） */}
                        {!item.is_official && (item.ai_summary || item.ai_action_suggestion) && (
                          <div className={`fb-ai-callout ${item.ai_is_valuable ? 'is-val' : ''}`}>
                            <div className="fb-ai-callout-sum">
                              <RobotOutlined style={{ color: 'var(--ga-info)', marginRight: 6 }} />
                              <strong>AI 提炼：</strong>
                              <span>{item.ai_summary}</span>
                            </div>
                            {item.ai_action_suggestion && (
                              <div className="fb-ai-callout-act">
                                <ThunderboltOutlined style={{ marginRight: 5 }} />
                                <span>建议动作：{item.ai_action_suggestion}</span>
                              </div>
                            )}
                            {item.owner_note && (
                              <div className="fb-ai-callout-note">
                                <span>制作人备注：{item.owner_note}</span>
                              </div>
                            )}
                          </div>
                        )}

                        {/* 底部互动指标 + 快速流转动作 */}
                        <div className="fb-item-foot">
                          <div className="fb-item-metrics">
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
                          </div>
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
                <BulbOutlined style={{ color: 'var(--ga-accent)' }} />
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
                <div className="fb-exec-banner">
                  <div className="fb-exec-banner-title">
                    <span>制作人摘要</span>
                    <span className="mono" style={{ fontSize: 11.5 }}>
                      分析 {roadmap.total_analyzed} 条 · 高价值 {roadmap.valuable_count} 条
                    </span>
                  </div>
                  <div className="fb-exec-banner-body">{roadmap.executive_summary}</div>
                </div>

                {renderBucket('P0 必修体验 / 兼容性缺陷', 'p0', 'var(--ga-danger)', <BugOutlined />, roadmap.p0_fixes || [])}
                {renderBucket(
                  'P1 数值 / 玩法 / 变现体验调优',
                  'p1',
                  'var(--ga-warning)',
                  <ThunderboltOutlined />,
                  roadmap.p1_improvements || [],
                )}
                {renderBucket('P2 新内容与玩家愿望单', 'p2', 'var(--ga-info)', <RocketOutlined />, roadmap.p2_wishlist || [])}

                {roadmap.community_highlights?.length > 0 && (
                  <div className="fb-highlights-box">
                    <div className="fb-highlights-title">
                      <StarOutlined style={{ marginRight: 6 }} />
                      高价值玩家口碑亮点
                    </div>
                    <ul className="fb-highlights-list">
                      {roadmap.community_highlights.map((h, i) => (
                        <li key={i}>{h}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <div
                  className="mono"
                  style={{ marginTop: 14, fontSize: 11, color: 'var(--ga-text-muted)', textAlign: 'right' }}
                >
                  生成于 {formatTime(roadmap.created_at)} · 引擎：{roadmap.model}
                </div>
              </div>
            )}
          </Card>
        </Col>
      </Row>

      {/* 弹窗 1：纳入版本规划 */}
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
            <div className="fb-modal-quote">
              <strong style={{ color: 'var(--ga-text)' }}>玩家原声：</strong>
              <div>{planModalItem.content.slice(0, 260)}</div>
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

      {/* 弹窗 2：快速录入外部渠道舆情（抖音/小红书/视频号/玩家群/客服） */}
      <Modal
        open={manualOpen}
        title="快速录入外部玩家舆情（自动 AI 评分与归类）"
        confirmLoading={savingManual}
        onOk={() => void handleSaveManual()}
        onCancel={() => setManualOpen(false)}
        okText="入库并 AI 评分"
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Row gutter={10}>
            <Col span={12}>
              <Text style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>所属游戏</Text>
              <Select
                style={{ width: '100%' }}
                value={manualGame}
                onChange={setManualGame}
                options={ALL_GAMES.map((g) => ({ value: g.gameKey, label: g.displayName }))}
              />
            </Col>
            <Col span={12}>
              <Text style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>来源渠道</Text>
              <Select
                style={{ width: '100%' }}
                value={manualSource}
                onChange={(v) => setManualSource(v as FeedbackSource)}
                options={[
                  { value: 'douyin_comment', label: '抖音评论 / 私信' },
                  { value: 'wechat_channels_comment', label: '微信视频号评论' },
                  { value: 'taptap_review', label: 'TapTap 评价 / 论坛' },
                  { value: 'in_game_feedback', label: '玩家群 / 小红书 / 客服录入' },
                  { value: 'wechat_mp_feedback', label: '微信官方用户反馈' },
                ]}
              />
            </Col>
          </Row>
          <Row gutter={10}>
            <Col span={12}>
              <Text style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>玩家昵称（选填）</Text>
              <Input placeholder="例如：抖音热评玩家" value={manualAuthor} onChange={(e) => setManualAuthor(e.target.value)} />
            </Col>
            <Col span={12}>
              <Text style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>设备/版本信息（选填）</Text>
              <Input placeholder="例如：iPhone 15 / Android 14" value={manualDevice} onChange={(e) => setManualDevice(e.target.value)} />
            </Col>
          </Row>
          <div>
            <Text style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>简短标题（选填）</Text>
            <Input placeholder="一句话概括问题或建议" value={manualTitle} onChange={(e) => setManualTitle(e.target.value)} />
          </div>
          <div>
            <Text style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>玩家原声内容（必填）</Text>
            <Input.TextArea
              rows={4}
              placeholder="直接粘贴玩家评论、私信、客服记录或吐槽原文，入库后 DeepSeek 将自动打分并归纳进版本规划…"
              value={manualContent}
              onChange={(e) => setManualContent(e.target.value)}
            />
          </div>
        </Space>
      </Modal>

      {/* 弹窗 3：本页直接扫码接入微信 MP 官方用户反馈工单 */}
      <Modal
        open={Boolean(scanModal)}
        title={scanModal ? `扫码接入「${scanModal.gameName}」微信官方反馈工单` : '扫码接入'}
        footer={[
          <Button key="close" type="primary" onClick={() => setScanModal(null)}>
            关闭
          </Button>,
        ]}
        onCancel={() => setScanModal(null)}
      >
        {scanModal && (
          <div style={{ textAlign: 'center', padding: '8px 0' }}>
            <div style={{ marginBottom: 12, fontSize: 13, color: 'var(--ga-text)' }}>{scanModal.stepText}</div>
            {scanModal.qrImage && (
              <div
                style={{
                  display: 'inline-block',
                  padding: 12,
                  borderRadius: 12,
                  background: '#FFFFFF',
                  marginBottom: 12,
                }}
              >
                <img
                  src={scanModal.qrImage.startsWith('data:') ? scanModal.qrImage : `data:image/png;base64,${scanModal.qrImage}`}
                  alt="微信扫码登录"
                  style={{ width: 220, height: 220, display: 'block' }}
                />
              </div>
            )}
            {scanModal.status === 'succeeded' && (
              <Alert type="success" showIcon message={`「${scanModal.gameName}」MP 登录态已保活并开始自动拉取官方故障工单！`} />
            )}
            {scanModal.error && <Alert type="error" showIcon message={scanModal.error} />}
            {!scanModal.qrImage && scanModal.status !== 'succeeded' && !scanModal.error && (
              <div style={{ padding: '24px 0' }}>
                <Spin tip="正在联系本机执行器生成官方二维码…" />
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
