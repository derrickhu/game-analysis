import {
  BranchesOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
  SyncOutlined,
} from '@ant-design/icons';
import {
  Alert,
  Button,
  Card,
  Col,
  Input,
  Row,
  Segmented,
  Select,
  Space,
  Statistic,
  Tag,
  Typography,
} from 'antd';
import { ALL_GAMES } from '../../../shared/games';
import { CREATIVE_ASSET_ROLE_META, type CreativeAssetRole } from '../../../shared/creative-hub';
import type { CreativeStatus } from '../../../shared/publishing';
import type { PublishingPillarKey } from '../../../shared/publishing-executive-summary';
import { CreativeAssetModals } from './CreativeAssetModals';
import { CreativeAssetTable } from './CreativeAssetTable';
import { useCreativeAssetHub } from './useCreativeAssetHub';

const { Text } = Typography;

interface Props {
  windowDays: number;
  selectedGameKey?: string;
  onRefreshParent?: () => void;
  onNavigatePillar?: (pillar: PublishingPillarKey, opts?: { gameKey?: string; subTab?: string }) => void;
}

export function CreativeAssetHubPanel({
  windowDays,
  selectedGameKey,
  onRefreshParent,
  onNavigatePillar,
}: Props) {
  const hub = useCreativeAssetHub({
    initialGameKey: selectedGameKey && selectedGameKey !== 'all' ? selectedGameKey : 'all',
    windowDays,
    onRefreshParent,
  });

  const s = hub.overview?.summary;

  return (
    <Space direction="vertical" size={14} style={{ width: '100%' }}>
      {/* 顶层架构阐释条：素材母库为底座，上层三轨统一演化 */}
      <Alert
        type="info"
        showIcon
        message="🧱 统一素材资产母库（Creative-First SSOT）— 上层「官号分发 × 达人/CPS × AI 投放」全部围绕同一 creative_id 演化"
        description={
          <Space size={8} wrap>
            <span>① 每一支实机母带/精剪成片先入母库</span>
            <span>→</span>
            <span>② 一键同步铺官号 5 端测自然流 · 实时开关上架公开达人领料站 · 一键送入 AI 投放草稿池</span>
            <span>→</span>
            <span>③ 三轨播放/带新/ROAS 统一回流，对跑赢或衰减素材一键派生 V+1 钩子变体持续赛马。</span>
          </Space>
        }
      />

      {/* 全局 5 维资产水位 KPI */}
      <Row gutter={[12, 12]}>
        <Col xs={12} md={4}>
          <Card size="small">
            <Statistic
              title="母库总资产"
              value={s?.total_assets ?? 0}
              suffix={<Text type="secondary" style={{ fontSize: 12 }}>({s?.previewable_assets ?? 0}可预览)</Text>}
            />
          </Card>
        </Col>
        <Col xs={12} md={5}>
          <Card size="small">
            <Statistic
              title="🎬 官号已覆盖 / 累计播"
              value={s?.official_covered_assets ?? 0}
              suffix={
                <Text type="secondary" style={{ fontSize: 12 }}>
                  支 · {(s?.total_official_plays ?? 0).toLocaleString()}播
                </Text>
              }
            />
          </Card>
        </Col>
        <Col xs={12} md={5}>
          <Card size="small">
            <Statistic
              title="🤝 达人领料站上架 / 绑定"
              value={s?.creator_kit_assets ?? 0}
              valueStyle={{ color: '#f59e0b' }}
              suffix={
                <Text type="secondary" style={{ fontSize: 12 }}>
                  支 · {s?.total_creator_links ?? 0}人次
                </Text>
              }
            />
          </Card>
        </Col>
        <Col xs={12} md={5}>
          <Card size="small">
            <Statistic
              title="🎯 AI 投放关联 / 消耗"
              value={s?.ua_linked_assets ?? 0}
              valueStyle={{ color: '#3b82f6' }}
              suffix={
                <Text type="secondary" style={{ fontSize: 12 }}>
                  支 · ¥{(s?.total_ua_spend_cny ?? 0).toFixed(0)}
                </Text>
              }
            />
          </Card>
        </Col>
        <Col xs={24} md={5}>
          <Card size="small">
            <Statistic
              title="🧬 三轨打通 / 演化变体"
              value={s?.all_three_tracks_assets ?? 0}
              valueStyle={{ color: '#10b981' }}
              suffix={
                <Text type="secondary" style={{ fontSize: 12 }}>
                  三轨 · {s?.evolved_variants ?? 0}子代
                </Text>
              }
            />
          </Card>
        </Col>
      </Row>

      {/* 筛选控制条 + 游戏速切 */}
      <Card size="small">
        <Space direction="vertical" size={10} style={{ width: '100%' }}>
          <Row justify="space-between" align="middle" gutter={[10, 10]}>
            <Col>
              <Space wrap size={8}>
                <Select
                  size="small"
                  style={{ width: 170 }}
                  value={hub.filterGame}
                  onChange={hub.setFilterGame}
                  showSearch
                  optionFilterProp="label"
                  options={[
                    { value: 'all', label: '全部游戏母库' },
                    ...ALL_GAMES.map((g) => ({ value: g.gameKey, label: g.displayName })),
                  ]}
                />
                <Segmented
                  size="small"
                  value={hub.filterTrack}
                  onChange={(v) => hub.setFilterTrack(v as typeof hub.filterTrack)}
                  options={[
                    { label: '全部资产', value: 'all' },
                    { label: '🔥 三轨有缺口', value: 'gap' },
                    { label: '🎬 官号已发', value: 'official' },
                    { label: '🤝 达人已用', value: 'creator' },
                    { label: '🎯 投放已进', value: 'ua' },
                  ]}
                />
                <Select
                  size="small"
                  style={{ width: 126 }}
                  value={hub.filterRole}
                  onChange={(v) => hub.setFilterRole(v as 'all' | CreativeAssetRole)}
                  options={[
                    { value: 'all', label: '全部分层' },
                    ...Object.entries(CREATIVE_ASSET_ROLE_META).map(([k, v]) => ({
                      value: k,
                      label: v.shortLabel,
                    })),
                  ]}
                />
                <Select
                  size="small"
                  style={{ width: 112 }}
                  value={hub.filterStatus}
                  onChange={(v) => hub.setFilterStatus(v as 'all' | CreativeStatus)}
                  options={[
                    { value: 'all', label: '全部状态' },
                    { value: 'winning', label: '赢家基因' },
                    { value: 'fresh', label: '测试期' },
                    { value: 'fatiguing', label: '衰减预警' },
                    { value: 'retired', label: '已归档' },
                  ]}
                />
                <Input
                  size="small"
                  allowClear
                  prefix={<SearchOutlined />}
                  placeholder="搜 ID / 标题 / 钩子 / 版本"
                  style={{ width: 200 }}
                  value={hub.searchText}
                  onChange={(e) => hub.setSearchText(e.target.value)}
                />
              </Space>
            </Col>
            <Col>
              <Space wrap size={8}>
                <Button
                  size="small"
                  icon={<SyncOutlined spin={hub.syncing} />}
                  loading={hub.syncing}
                  onClick={() => void hub.handleSyncFromTracks()}
                >
                  同步历史孤片
                </Button>
                <Button
                  size="small"
                  icon={<ReloadOutlined />}
                  loading={hub.loading}
                  onClick={() => void hub.loadOverview()}
                >
                  刷新
                </Button>
                <Button
                  size="small"
                  type="primary"
                  icon={<PlusOutlined />}
                  onClick={hub.openCreateModal}
                >
                  入库新素材
                </Button>
              </Space>
            </Col>
          </Row>

          {/* 按游戏资产分布速切胶囊 */}
          {(hub.overview?.by_game?.length || 0) > 0 && (
            <Space size={6} wrap>
              <Tag
                color={hub.filterGame === 'all' ? 'blue' : 'default'}
                style={{ cursor: 'pointer', margin: 0 }}
                onClick={() => hub.setFilterGame('all')}
              >
                全工作室 ({s?.total_assets ?? 0})
              </Tag>
              {hub.overview?.by_game.map((g) => (
                <Tag
                  key={g.game_key}
                  color={hub.filterGame === g.game_key ? 'blue' : 'default'}
                  style={{ cursor: 'pointer', margin: 0 }}
                  onClick={() => hub.setFilterGame(g.game_key)}
                >
                  {g.display_name} · {g.total_assets}支 (官{g.official_covered}/达{g.creator_kit_count}/投{g.ua_linked_count})
                </Tag>
              ))}
            </Space>
          )}
        </Space>
      </Card>

      {/* 核心 360° 三轨矩阵表 */}
      <Card
        size="small"
        title={
          <Space>
            <BranchesOutlined />
            <span>素材母库 × 三轨实绩与血统演化矩阵（{hub.overview?.assets.length ?? 0} 条）</span>
          </Space>
        }
      >
        <CreativeAssetTable
          assets={hub.overview?.assets || []}
          loading={hub.loading}
          busyKey={hub.busyKey}
          onOpenDetail={hub.setDetailAsset}
          onOpenEdit={hub.openEditModal}
          onOpenEvolve={hub.openEvolveModal}
          onOpenBindCreators={(a) => void hub.openBindCreatorsModal(a)}
          onToggleCreatorKit={(a, checked) =>
            void hub.handleToggleTrack(a, { distribute_creator_kit: checked })
          }
          onDispatchOfficial={(a) => void hub.handleDispatchOfficial(a)}
          onDispatchUa={(a) => void hub.handleDispatchUa(a)}
          onDeleteAsset={(a) => void hub.handleDeleteAsset(a)}
          onNavigatePillar={onNavigatePillar}
        />
      </Card>

      <CreativeAssetModals
        detailAsset={hub.detailAsset}
        assetsByKey={hub.assetsByKey}
        onCloseDetail={() => hub.setDetailAsset(null)}
        onSelectDetail={hub.setDetailAsset}
        onUpdateStatus={(a, st) => void hub.handleUpdateStatus(a, st)}
        onToggleCreatorKit={(a, c) => void hub.handleToggleTrack(a, { distribute_creator_kit: c })}
        onDispatchOfficial={(a) => void hub.handleDispatchOfficial(a)}
        onDispatchUa={(a) => void hub.handleDispatchUa(a)}
        onOpenEvolve={hub.openEvolveModal}
        onOpenBindCreators={(a) => void hub.openBindCreatorsModal(a)}
        upsertModalOpen={hub.upsertModalOpen}
        editingAsset={hub.editingAsset}
        upsertForm={hub.upsertForm}
        onCloseUpsert={() => hub.setUpsertModalOpen(false)}
        onSubmitUpsert={hub.submitUpsertModal}
        evolveParent={hub.evolveParent}
        evolveForm={hub.evolveForm}
        onCloseEvolve={() => hub.setEvolveParent(null)}
        onSubmitEvolve={hub.submitEvolveModal}
        bindCreatorsAsset={hub.bindCreatorsAsset}
        outreachCreators={hub.outreachCreators}
        loadingCreators={hub.loadingCreators}
        bindForm={hub.bindForm}
        onCloseBindCreators={() => hub.setBindCreatorsAsset(null)}
        onSubmitBindCreators={hub.submitBindCreatorsModal}
      />
    </Space>
  );
}
