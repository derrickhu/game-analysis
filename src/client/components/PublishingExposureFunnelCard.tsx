import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Segmented,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import {
  ArrowRightOutlined,
  ReloadOutlined,
  RocketOutlined,
  ThunderboltOutlined,
  TrophyOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';

import { PUBLISHER_PLATFORM_META } from '../../shared/publishing';
import type {
  ExposureFunnelGameRow,
  ExposureFunnelHookRow,
  ExposureFunnelPlatformRow,
  ExposureFunnelReport,
} from '../../shared/publishing-exposure-funnel';
import type { PublishingPillarKey } from '../../shared/publishing-executive-summary';
import { fetchJson } from '../fetchJson';
import { GameIcon } from './GameIcon';

const { Text } = Typography;

interface Props {
  onDrillGame: (gameKey: string, targetTab?: string) => void;
  onNavigatePillar: (pillar: PublishingPillarKey, opts?: { subTab?: string; gameKey?: string }) => void;
}

const HOOK_VERDICT_TAG: Record<ExposureFunnelHookRow['verdict'], { label: string; color: string }> = {
  winning: { label: '🏆 赢家繁殖', color: 'success' },
  rising: { label: '📈 稳步起量', color: 'processing' },
  testing: { label: '🧪 赛马测试', color: 'default' },
  needs_refresh: { label: '⚠️ 换头迭代', color: 'warning' },
};

const GAME_LEVERAGE_COLOR: Record<ExposureFunnelGameRow['leverage_tag'], string> = {
  ignite_cashcow: 'volcano',
  scale_winner: 'success',
  fix_conversion: 'warning',
  steady: 'default',
};

export function PublishingExposureFunnelCard({ onDrillGame, onNavigatePillar }: Props) {
  const [loading, setLoading] = useState(false);
  const [report, setReport] = useState<ExposureFunnelReport | null>(null);
  const [view, setView] = useState<'hooks' | 'games' | 'platforms'>('hooks');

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

  const hookCols: ColumnsType<ExposureFunnelHookRow> = [
    {
      title: '爆款内容基因',
      key: 'gene',
      width: 220,
      render: (_, r) => (
        <Space direction="vertical" size={2}>
          <Space size={6} wrap>
            <Tag color={r.color} style={{ margin: 0, fontWeight: 600 }}>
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
      title: '已发 / 总播',
      key: 'plays',
      width: 120,
      align: 'right',
      render: (_, r) => (
        <Space direction="vertical" size={0} style={{ alignItems: 'flex-end' }}>
          <Text strong style={{ color: '#f8fafc', fontSize: 14 }}>
            {r.total_plays.toLocaleString()}
          </Text>
          <Text type="secondary" style={{ fontSize: 11 }}>
            {r.posts} 篇
          </Text>
        </Space>
      ),
    },
    {
      title: '篇均播放',
      dataIndex: 'avg_plays',
      width: 96,
      align: 'right',
      render: (v: number) => (
        <Text strong style={{ color: v >= 180 ? '#10b981' : v >= 75 ? '#38bdf8' : '#cbd5e1' }}>
          {v.toLocaleString()}
        </Text>
      ),
    },
    {
      title: '互动 / 互动率',
      key: 'eng',
      width: 110,
      align: 'right',
      render: (_, r) => (
        <Space direction="vertical" size={0} style={{ alignItems: 'flex-end' }}>
          <Text>{r.engagements.toLocaleString()}</Text>
          <Text type="secondary" style={{ fontSize: 11 }}>
            {r.engagement_rate !== null ? `${(r.engagement_rate * 100).toFixed(2)}%` : '—'}
          </Text>
        </Space>
      ),
    },
    {
      title: '最强代表作与下一步动作',
      key: 'top',
      render: (_, r) => (
        <Space direction="vertical" size={2}>
          {r.top_post ? (
            <Space size={6} wrap>
              <Tag color={PUBLISHER_PLATFORM_META[r.top_post.platform]?.tagColor} style={{ margin: 0 }}>
                {PUBLISHER_PLATFORM_META[r.top_post.platform]?.shortLabel}
              </Tag>
              <Text style={{ fontSize: 12 }} ellipsis={{ tooltip: r.top_post.title }}>
                「{r.top_post.title.slice(0, 26)}」
              </Text>
              <Tag color="gold" style={{ margin: 0 }}>
                {r.top_post.plays.toLocaleString()} 播
              </Tag>
            </Space>
          ) : (
            <Text type="secondary" style={{ fontSize: 12 }}>
              暂无线上样本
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
          <GameIcon gameKey={r.game_key} name={r.display_name} size={24} />
          <Text strong>{r.display_name}</Text>
        </Space>
      ),
    },
    {
      title: '14d 百新产值',
      dataIndex: 'rev_per_100_new_cny',
      width: 112,
      align: 'right',
      render: (v: number) => (
        <Text strong style={{ color: v >= 15 ? '#10b981' : v >= 8 ? '#38bdf8' : '#94a3b8' }}>
          ¥{v.toFixed(2)}
        </Text>
      ),
    },
    {
      title: '官号曝光 (篇/播)',
      key: 'exp',
      width: 132,
      align: 'right',
      render: (_, r) => (
        <Space direction="vertical" size={0} style={{ alignItems: 'flex-end' }}>
          <Text strong style={{ color: r.official_plays === 0 ? '#f97316' : '#f8fafc' }}>
            {r.official_plays.toLocaleString()} 播
          </Text>
          <Text type="secondary" style={{ fontSize: 11 }}>
            {r.official_posts} 篇 · 领料母带 {r.kit_videos}
          </Text>
        </Space>
      ),
    },
    {
      title: '48h 新增 / 搜一搜',
      key: 'pulse48',
      width: 125,
      align: 'right',
      render: (_, r) => (
        <Space direction="vertical" size={0} style={{ alignItems: 'flex-end' }}>
          <Text>{r.new_48h} 新</Text>
          <Text type="secondary" style={{ fontSize: 11 }}>
            搜一搜 {r.wx_search_48h}
          </Text>
        </Space>
      ),
    },
    {
      title: '顶级发行机会判定与动作',
      key: 'action',
      render: (_, r) => (
        <Space direction="vertical" size={2}>
          <Tag color={GAME_LEVERAGE_COLOR[r.leverage_tag]} style={{ margin: 0, fontWeight: 600 }}>
            {r.leverage_label}
          </Tag>
          <Text type="secondary" style={{ fontSize: 11 }}>
            {r.action_note}
          </Text>
        </Space>
      ),
    },
    {
      title: '直达',
      key: 'go',
      width: 86,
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
      width: 180,
      render: (_, r) => (
        <Space size={6} wrap>
          <Tag color={r.tag_color} style={{ margin: 0 }}>
            {r.short_label}
          </Tag>
          <Text strong>{r.nickname}</Text>
          {!r.online && (
            <Tag color="error" icon={<WarningOutlined />} style={{ margin: 0 }}>
              需续期
            </Tag>
          )}
        </Space>
      ),
    },
    { title: '已发篇数', dataIndex: 'posts', align: 'right', width: 88 },
    {
      title: '累计播放',
      dataIndex: 'plays',
      align: 'right',
      width: 105,
      render: (v: number) => <Text strong>{v.toLocaleString()}</Text>,
    },
    {
      title: '篇均播放',
      dataIndex: 'avg_plays',
      align: 'right',
      width: 96,
      render: (v: number) => (
        <Text strong style={{ color: v >= 120 ? '#10b981' : v >= 25 ? '#38bdf8' : '#94a3b8' }}>
          {v.toLocaleString()}
        </Text>
      ),
    },
    {
      title: '互动 / 互动率',
      key: 'eng',
      align: 'right',
      width: 115,
      render: (_, r) => (
        <span>
          {r.engagements}（{r.engagement_rate !== null ? `${(r.engagement_rate * 100).toFixed(2)}%` : '—'}）
        </span>
      ),
    },
    {
      title: '通道状态与破池建议',
      dataIndex: 'status_warning',
      render: (w: string, r) =>
        w ? (
          <Text style={{ fontSize: 12, color: r.online ? '#cbd5e1' : '#f87171' }}>{w}</Text>
        ) : (
          <Text type="secondary" style={{ fontSize: 12 }}>
            运行健康 · 保持 4h 错峰跨游放量
          </Text>
        ),
    },
  ];

  const t = report?.totals;

  return (
    <Card
      size="small"
      loading={loading && !report}
      title={
        <Space wrap size={8}>
          <TrophyOutlined style={{ color: '#fbbf24' }} />
          <span>曝光 → 进游 48h 归因脉冲 × 6 大爆款基因赛马榜</span>
          {t && (
            <>
              <Tag color="blue" style={{ margin: 0 }}>
                五平台累计 {t.total_plays.toLocaleString()} 播（{t.total_posts} 篇）
              </Tag>
              <Tag color="green" style={{ margin: 0 }}>
                48h 微信搜一搜 {t.wx_search_48h} 人
                {t.search_per_1k_plays !== null ? ` · ${t.search_per_1k_plays.toFixed(1)}/千播` : ''}
              </Tag>
              {t.yod_growth_pct !== null && (
                <Tag color={t.yod_growth_pct >= 0 ? 'success' : 'warning'} style={{ margin: 0 }}>
                  今日新增 {t.today_new_users}（环比昨同时段 {t.yod_growth_pct >= 0 ? '+' : ''}
                  {(t.yod_growth_pct * 100).toFixed(0)}%）
                </Tag>
              )}
            </>
          )}
        </Space>
      }
      extra={
        <Space wrap size={8}>
          <Segmented
            size="small"
            value={view}
            onChange={(v) => setView(v as 'hooks' | 'games' | 'platforms')}
            options={[
              { label: '🏆 6大基因赛马', value: 'hooks' },
              { label: '💎 现金牛曝光雷达', value: 'games' },
              { label: '📡 5平台效率', value: 'platforms' },
            ]}
          />
          <Tooltip title="直达五平台内容管线使用赢家基因批量放量">
            <Button
              size="small"
              type="primary"
              ghost
              icon={<RocketOutlined />}
              onClick={() => onNavigatePillar('content', { subTab: 'dispatch' })}
            >
              去错峰放量
            </Button>
          </Tooltip>
          <Button size="small" icon={<ReloadOutlined />} loading={loading} onClick={() => void load()} />
        </Space>
      }
    >
      <Space direction="vertical" size={10} style={{ width: '100%' }}>
        {t && t.offline_platforms.length > 0 && (
          <Alert
            type="warning"
            showIcon
            icon={<ThunderboltOutlined />}
            message={`⚠️ 检测到 ${t.offline_platforms.map((p) => p.label).join('、')} 登录态已过期`}
            description="为避免今晚错峰排期到点停在扫码态，请点右上角「去错峰放量」在顶部账号栏点 1 下「重绑/续期」。"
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

        {report && report.executive_insights.length > 0 && (
          <div
            style={{
              padding: '8px 12px',
              borderRadius: 8,
              background: 'rgba(15, 23, 42, 0.72)',
              border: '1px solid rgba(56, 189, 248, 0.22)',
              display: 'flex',
              flexDirection: 'column',
              gap: 4,
            }}
          >
            {report.executive_insights.map((line, idx) => (
              <Text key={idx} style={{ fontSize: 12, color: '#e2e8f0' }}>
                {line}
              </Text>
            ))}
          </div>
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
