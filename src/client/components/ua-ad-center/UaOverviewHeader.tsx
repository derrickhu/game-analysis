import { Badge, Button, Card, Col, Row, Segmented, Select, Space, Statistic, Tag, Typography } from 'antd';
import {
  CloudUploadOutlined,
  KeyOutlined,
  PlusOutlined,
  ReloadOutlined,
  RobotOutlined,
  SafetyCertificateOutlined,
  SyncOutlined,
} from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import { ALL_GAMES } from '../../../shared/games';
import type { UaCenterOverviewResponse, UaDualLedgerSummary } from '../../../shared/ua-ad-center';
import { fmtCny, fmtPct, type UaCenterTabKey } from './format';
import type { UaPlatformFilter } from './useUaAdCenter';

const { Text, Title } = Typography;

interface Props {
  windowDays: number;
  overview: UaCenterOverviewResponse | null;
  summary?: UaDualLedgerSummary;
  loading: boolean;
  scanning: boolean;
  syncingLive: boolean;
  subTab: UaCenterTabKey;
  filterGame: string;
  filterPlatform: UaPlatformFilter;
  onChangeSubTab: (tab: UaCenterTabKey) => void;
  onChangeFilterGame: (gameKey: string) => void;
  onChangeFilterPlatform: (platform: UaPlatformFilter) => void;
  onOpenDraftModal: () => void;
  onRunScan: () => void;
  onSyncLiveMetrics: () => void;
  onOpenCsvModal: () => void;
  onReload: () => void;
}

export function UaOverviewHeader({
  windowDays,
  overview,
  summary,
  loading,
  scanning,
  syncingLive,
  subTab,
  filterGame,
  filterPlatform,
  onChangeSubTab,
  onChangeFilterGame,
  onChangeFilterPlatform,
  onOpenDraftModal,
  onRunScan,
  onSyncLiveMetrics,
  onOpenCsvModal,
  onReload,
}: Props) {
  const navigate = useNavigate();
  const sum = summary || overview?.summary;
  const wxLive = overview?.live_pulse?.by_platform?.wechat;
  const dyLive = overview?.live_pulse?.by_platform?.douyin;

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Card
        size="small"
        style={{
          background: 'linear-gradient(135deg, rgba(15, 23, 42, 0.96), rgba(30, 27, 75, 0.90))',
          borderColor: 'rgba(139, 92, 246, 0.42)',
        }}
      >
        <Row justify="space-between" align="middle" gutter={[12, 12]}>
          <Col xs={24} lg={12}>
            <Space direction="vertical" size={4}>
              <Space size={8} wrap>
                <RobotOutlined style={{ color: '#a78bfa', fontSize: 18 }} />
                <Title level={5} style={{ margin: 0 }}>
                  GameOS 原生 AI 投放中心（AI UA Hub）
                </Title>
                <Tag color="purple" icon={<SafetyCertificateOutlined />} style={{ margin: 0 }}>
                  Draft-Only + AES256 护栏
                </Tag>
                <Tag
                  color={overview?.remote_write_enabled ? 'error' : 'cyan'}
                  style={{ margin: 0 }}
                >
                  {overview?.remote_write_enabled ? '⚡ 实盘远端写已开启' : '🛡️ 仅观察台账（远端写锁关）'}
                </Tag>
                <Tag color={(sum?.connected_accounts_count || 0) > 0 ? 'success' : 'warning'} style={{ margin: 0 }}>
                  已接账户 {sum?.connected_accounts_count ?? 0} 个
                </Tag>
              </Space>
              <Text type="secondary" style={{ fontSize: 12 }}>
                已打通巨量引擎 / 腾讯广告日报消耗同步 + 真实归因次留/收入回填 + oCPX 自动队列消费 + 每日 09:25 无人值守 48h 盯盘审批（单次扩量 ≤ +30% / 账户累计日预算硬顶强锁）。
              </Text>
            </Space>
          </Col>
          <Col xs={24} lg={12} style={{ textAlign: 'right' }}>
            <Space wrap>
              <Button type="primary" icon={<PlusOutlined />} onClick={onOpenDraftModal}>
                AI 一键建单（草稿）
              </Button>
              <Button icon={<SyncOutlined />} loading={syncingLive} onClick={onSyncLiveMetrics}>
                同步实耗与归因
              </Button>
              <Button icon={<RobotOutlined />} loading={scanning} onClick={onRunScan}>
                48h 盯盘巡检
              </Button>
              <Button icon={<CloudUploadOutlined />} onClick={onOpenCsvModal}>
                导入 CSV
              </Button>
              <Button icon={<KeyOutlined />} onClick={() => navigate('/accounts')}>
                账号与密钥中心
              </Button>
              <Button icon={<ReloadOutlined />} loading={loading} onClick={onReload} />
            </Space>
          </Col>
        </Row>
      </Card>

      <Row gutter={[12, 12]}>
        <Col xs={12} lg={6}>
          <Card size="small">
            <Statistic
              title={`近 ${windowDays} 天总实耗（现金 + 激励金）`}
              value={sum?.total_spend_cny ?? 0}
              precision={2}
              prefix="¥"
              valueStyle={{ color: '#f8fafc', fontSize: 22 }}
            />
            <Text type="secondary" style={{ fontSize: 11 }}>
              现金 {fmtCny(sum?.cash_spend_cny)} · 广告金 {fmtCny(sum?.incentive_spend_cny)}
              {wxLive || dyLive
                ? ` ｜ 今日微 ${fmtCny(wxLive?.today_spend_cny ?? 0)} · 抖 ${fmtCny(dyLive?.today_spend_cny ?? 0)}`
                : ''}
            </Text>
          </Card>
        </Col>
        <Col xs={12} lg={6}>
          <Card size="small">
            <Statistic
              title="买量归因新增 & 均价 CPI"
              value={sum?.attributed_new_users ?? 0}
              suffix="人"
              valueStyle={{ color: '#38bdf8', fontSize: 22 }}
            />
            <Text type="secondary" style={{ fontSize: 11 }}>
              实测 CPI：{sum?.avg_cpi_cny !== null && sum?.avg_cpi_cny !== undefined ? `¥${sum.avg_cpi_cny.toFixed(2)}` : '待首笔导入/实耗'} · CTR {fmtPct(sum?.avg_ctr)}
            </Text>
          </Card>
        </Col>
        <Col xs={12} lg={6}>
          <Card size="small">
            <Statistic
              title="双口径 D7 ROAS（全消耗 / 实付现金）"
              value={
                sum?.naked_cash_d7_roas !== null && sum?.naked_cash_d7_roas !== undefined
                  ? `${(sum.naked_cash_d7_roas * 100).toFixed(1)}%`
                  : '待开投'
              }
              valueStyle={{
                color: (sum?.naked_cash_d7_roas || 0) >= 0.75 ? '#10b981' : '#f59e0b',
                fontSize: 22,
              }}
            />
            <Text type="secondary" style={{ fontSize: 11 }}>
              实付现金 D7 ROAS：{fmtPct(sum?.blended_d7_roas_with_incentive)}（归因估算 D7 变现 {fmtCny(sum?.d7_revenue_cny)}）
            </Text>
          </Card>
        </Col>
        <Col xs={12} lg={6}>
          <Card size="small">
            <Statistic
              title="AI 盯盘待审批单 / 账户余额"
              value={sum?.pending_decisions_count ?? 0}
              suffix="条待批"
              valueStyle={{ color: (sum?.p0_alerts_count || 0) > 0 ? '#ef4444' : '#a78bfa', fontSize: 22 }}
            />
            <Text type="secondary" style={{ fontSize: 11 }}>
              激励金余 {fmtCny(sum?.total_incentive_balance_cny)} · 现金余 {fmtCny(sum?.total_cash_balance_cny)}
            </Text>
          </Card>
        </Col>
      </Row>

      <Card size="small">
        <Row justify="space-between" align="middle" gutter={[12, 8]}>
          <Col>
            <Segmented
              value={subTab}
              onChange={(v) => onChangeSubTab(v as UaCenterTabKey)}
              options={[
                {
                  label: (
                    <Space size={4}>
                      <span>🤖 AI 盯盘与计划台</span>
                      {(sum?.pending_decisions_count || 0) > 0 && (
                        <Badge count={sum?.pending_decisions_count} size="small" />
                      )}
                    </Space>
                  ),
                  value: 'campaigns',
                },
                {
                  label: `🔥 素材晋升池 (${overview?.promotable_creatives?.length ?? 0})`,
                  value: 'creatives',
                },
                {
                  label: '📡 oCPX 门禁与回传',
                  value: 'ocpx',
                },
                {
                  label: `🔑 投放账户概览 (${overview?.accounts?.length ?? 0})`,
                  value: 'accounts',
                },
                {
                  label: '📊 渠道来源 / 口令 / 总账',
                  value: 'legacy_sources',
                },
              ]}
            />
          </Col>
          {subTab !== 'legacy_sources' && (
            <Col>
              <Space size={8} wrap>
                <Segmented
                  size="small"
                  value={filterPlatform}
                  onChange={(v) => onChangeFilterPlatform(v as UaPlatformFilter)}
                  options={[
                    { value: 'all', label: '双端全盘' },
                    { value: 'wechat', label: `微信·腾讯 (${wxLive?.active_campaigns_count ?? 0})` },
                    { value: 'douyin', label: `抖音·巨量 (${dyLive?.active_campaigns_count ?? 0})` },
                  ]}
                />
                <Select
                  size="small"
                  value={filterGame}
                  onChange={onChangeFilterGame}
                  style={{ width: 170 }}
                  options={[
                    { value: 'all', label: '全工作室全部游戏' },
                    ...ALL_GAMES.map((g) => ({
                      value: g.gameKey,
                      label: g.douyinAppId ? `${g.displayName} [微+抖]` : `${g.displayName} [微]`,
                    })),
                  ]}
                />
              </Space>
            </Col>
          )}
        </Row>
      </Card>
    </Space>
  );
}
