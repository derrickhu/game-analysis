import {
  BranchesOutlined,
  DeleteOutlined,
  EditOutlined,
  EyeOutlined,
  PlayCircleOutlined,
  RocketOutlined,
  SendOutlined,
  TeamOutlined,
} from '@ant-design/icons';
import {
  Button,
  Popconfirm,
  Space,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  CREATIVE_ASSET_ROLE_META,
  CREATIVE_NEXT_ACTION_META,
  type CreativeHubAssetItem,
} from '../../../shared/creative-hub';
import { PUBLISHER_PLATFORM_META, PUBLISHER_PLATFORM_ORDER } from '../../../shared/publishing';
import type { PublishingPillarKey } from '../../../shared/publishing-executive-summary';
import { GameIcon } from '../GameIcon';

const { Text } = Typography;

const STATUS_META: Record<CreativeHubAssetItem['status'], { label: string; color: string }> = {
  winning: { label: '赢家基因', color: 'green' },
  fresh: { label: '测试期', color: 'blue' },
  fatiguing: { label: '衰减预警', color: 'orange' },
  retired: { label: '已归档', color: 'default' },
};

function isImageUrl(url: string, format: string): boolean {
  return format === 'image_card' || /\.(png|jpe?g|webp)(\?.*)?$/i.test(url);
}

interface Props {
  assets: CreativeHubAssetItem[];
  loading: boolean;
  busyKey: string | null;
  onOpenDetail: (asset: CreativeHubAssetItem) => void;
  onOpenEdit: (asset: CreativeHubAssetItem) => void;
  onOpenEvolve: (asset: CreativeHubAssetItem) => void;
  onOpenBindCreators: (asset: CreativeHubAssetItem) => void;
  onToggleCreatorKit: (asset: CreativeHubAssetItem, checked: boolean) => void;
  onDispatchOfficial: (asset: CreativeHubAssetItem) => void;
  onDispatchUa: (asset: CreativeHubAssetItem) => void;
  onDeleteAsset: (asset: CreativeHubAssetItem) => void;
  onNavigatePillar?: (pillar: PublishingPillarKey, opts?: { gameKey?: string; subTab?: string }) => void;
}

export function CreativeAssetTable({
  assets,
  loading,
  busyKey,
  onOpenDetail,
  onOpenEdit,
  onOpenEvolve,
  onOpenBindCreators,
  onToggleCreatorKit,
  onDispatchOfficial,
  onDispatchUa,
  onDeleteAsset,
  onNavigatePillar,
}: Props) {
  const columns: ColumnsType<CreativeHubAssetItem> = [
    {
      title: '基础素材资产 & 演化血统',
      key: 'asset',
      width: 340,
      fixed: 'left',
      render: (_, r) => {
        const roleMeta = CREATIVE_ASSET_ROLE_META[r.asset_role];
        const statusMeta = STATUS_META[r.status];
        const hasPreview = Boolean(r.preview_url);
        const thumbUrl = r.cover_url || (isImageUrl(r.preview_url, r.format) ? r.preview_url : '');
        return (
          <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
            <div
              onClick={() => onOpenDetail(r)}
              style={{
                width: 54,
                height: 76,
                borderRadius: 8,
                overflow: 'hidden',
                flexShrink: 0,
                cursor: 'pointer',
                background: 'linear-gradient(135deg, #0f172a, #1e293b)',
                border: '1px solid rgba(148, 163, 184, 0.25)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                position: 'relative',
              }}
            >
              {thumbUrl ? (
                <img
                  src={thumbUrl}
                  alt={r.title}
                  style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                />
              ) : hasPreview ? (
                <PlayCircleOutlined style={{ fontSize: 22, color: '#38bdf8' }} />
              ) : (
                <Text type="secondary" style={{ fontSize: 10 }}>
                  无直链
                </Text>
              )}
              <span
                style={{
                  position: 'absolute',
                  bottom: 2,
                  right: 2,
                  fontSize: 9,
                  fontWeight: 700,
                  padding: '0 4px',
                  borderRadius: 4,
                  background: 'rgba(15, 23, 42, 0.82)',
                  color: '#e2e8f0',
                }}
              >
                {r.version_tag || 'V1'}
              </span>
            </div>
            <div style={{ minWidth: 0, flex: 1 }}>
              <Space size={4} wrap style={{ marginBottom: 3 }}>
                <GameIcon gameKey={r.game_key} name={r.display_name} className="pub-game-icon" />
                <Text strong style={{ fontSize: 12 }}>
                  {r.display_name}
                </Text>
                <Tag color={roleMeta.color} style={{ margin: 0, fontSize: 10 }}>
                  {roleMeta.shortLabel}
                </Tag>
                <Tag color={statusMeta.color} style={{ margin: 0, fontSize: 10 }}>
                  {statusMeta.label}
                </Tag>
                {r.watermark_free && (
                  <Tag color="cyan" style={{ margin: 0, fontSize: 10 }}>
                    无水印
                  </Tag>
                )}
              </Space>
              <div style={{ lineHeight: 1.35 }}>
                <Button
                  type="link"
                  size="small"
                  style={{ padding: 0, height: 'auto', fontWeight: 600, fontSize: 13, textAlign: 'left', whiteSpace: 'normal' }}
                  onClick={() => onOpenDetail(r)}
                >
                  {r.title || r.creative_id}
                </Button>
              </div>
              <Text type="secondary" code style={{ fontSize: 10 }}>
                {r.creative_id}
              </Text>
              {(r.parent_creative_id || r.children_creative_ids.length > 0) && (
                <div style={{ marginTop: 4 }}>
                  <Space size={4} wrap>
                    {r.parent_creative_id && (
                      <Tag icon={<BranchesOutlined />} color="purple" style={{ margin: 0, fontSize: 10 }}>
                        源自 {r.parent_creative_id}
                      </Tag>
                    )}
                    {r.children_creative_ids.length > 0 && (
                      <Tag color="geekblue" style={{ margin: 0, fontSize: 10 }}>
                        已衍生 {r.children_creative_ids.length} 代子变体
                      </Tag>
                    )}
                  </Space>
                </div>
              )}
            </div>
          </div>
        );
      },
    },
    {
      title: '轨① 官号矩阵（5 端分发 & 自然流）',
      key: 'official',
      width: 235,
      render: (_, r) => {
        const busy = busyKey === `${r.game_key}::${r.creative_id}`;
        const pubCount = r.official.published_platforms.length;
        return (
          <Space direction="vertical" size={4} style={{ width: '100%' }}>
            <Space size={3} wrap>
              {PUBLISHER_PLATFORM_ORDER.map((plat) => {
                const meta = PUBLISHER_PLATFORM_META[plat];
                const isPub = r.official.published_platforms.includes(plat);
                const isQueued = r.official.queued_platforms.includes(plat);
                const isFail = r.official.failed_platforms.includes(plat);
                const color = isPub ? 'success' : isQueued ? 'processing' : isFail ? 'error' : 'default';
                return (
                  <Tooltip
                    key={plat}
                    title={`${meta.label}：${isPub ? '已发表' : isQueued ? '排队/待审中' : isFail ? '失败待重试' : '未铺'}`}
                  >
                    <Tag
                      color={color}
                      style={{
                        margin: 0,
                        fontSize: 10,
                        padding: '0 4px',
                        opacity: isPub || isQueued || isFail ? 1 : 0.45,
                      }}
                    >
                      {meta.shortLabel.slice(0, 2)}
                    </Tag>
                  </Tooltip>
                );
              })}
            </Space>
            <div style={{ fontSize: 12 }}>
              播放 <b>{r.official.total_plays.toLocaleString()}</b>
              {r.official.engagement_rate !== null && (
                <Text type="secondary" style={{ fontSize: 11, marginLeft: 6 }}>
                  互动 {(r.official.engagement_rate * 100).toFixed(1)}%
                </Text>
              )}
            </div>
            <Space size={6}>
              <Button
                size="small"
                type={pubCount === 0 ? 'primary' : 'default'}
                ghost={pubCount === 0}
                icon={<SendOutlined />}
                loading={busy}
                disabled={!r.preview_url}
                onClick={() => onDispatchOfficial(r)}
                style={{ fontSize: 11, height: 22 }}
              >
                {pubCount >= 5 ? '补查重发' : `铺官号 (${pubCount}/5)`}
              </Button>
              {onNavigatePillar && pubCount > 0 && (
                <Button
                  size="small"
                  type="link"
                  style={{ padding: 0, fontSize: 11, height: 22 }}
                  onClick={() => onNavigatePillar('content', { gameKey: r.game_key, subTab: 'dispatch' })}
                >
                  去官号
                </Button>
              )}
            </Space>
          </Space>
        );
      },
    },
    {
      title: '轨② 达人领料站 & CPS 建联',
      key: 'creator',
      width: 220,
      render: (_, r) => {
        const busy = busyKey === `${r.game_key}::${r.creative_id}`;
        return (
          <Space direction="vertical" size={4} style={{ width: '100%' }}>
            <Space size={6} align="center">
              <Tooltip title="打开后立即在公开达人领料站（/creator-kit）对外展示，全网达人可直接领取二创">
                <Switch
                  size="small"
                  checked={r.creator.in_creator_kit}
                  loading={busy}
                  disabled={!r.preview_url && !r.creator.in_creator_kit}
                  onChange={(checked) => onToggleCreatorKit(r, checked)}
                />
              </Tooltip>
              <Text style={{ fontSize: 11 }}>
                {r.creator.in_creator_kit ? (
                  <b style={{ color: '#f59e0b' }}>领料站已上架</b>
                ) : (
                  <Text type="secondary">未上架领料站</Text>
                )}
              </Text>
            </Space>
            <div style={{ fontSize: 12 }}>
              绑定达人 <b>{r.creator.linked_creators_count}</b> 位
              {r.creator.attributed_new_users > 0 && (
                <Text style={{ color: '#10b981', fontSize: 11, marginLeft: 6 }}>
                  带新 {r.creator.attributed_new_users}
                </Text>
              )}
            </div>
            <Space size={4} wrap>
              <Button
                size="small"
                icon={<TeamOutlined />}
                onClick={() => onOpenBindCreators(r)}
                style={{ fontSize: 11, height: 22 }}
              >
                推给达人
              </Button>
              {r.creator.gift_codes.slice(0, 2).map((code) => (
                <Tag key={code} style={{ margin: 0, fontSize: 10 }}>
                  码 {code}
                </Tag>
              ))}
            </Space>
          </Space>
        );
      },
    },
    {
      title: '轨③ AI 付费投放（测款/放量）',
      key: 'ua',
      width: 220,
      render: (_, r) => {
        const busy = busyKey === `${r.game_key}::${r.creative_id}`;
        return (
          <Space direction="vertical" size={4} style={{ width: '100%' }}>
            <Space size={4} wrap>
              {r.ua.campaign_count > 0 ? (
                <Tag color={r.ua.active_campaign_count > 0 ? 'success' : 'processing'} style={{ margin: 0, fontSize: 11 }}>
                  计划 {r.ua.campaign_count}（在投 {r.ua.active_campaign_count}）
                </Tag>
              ) : r.ua.enabled ? (
                <Tag color="blue" style={{ margin: 0, fontSize: 11 }}>
                  已入测款备选池
                </Tag>
              ) : (
                <Tag style={{ margin: 0, fontSize: 11 }}>尚未投放</Tag>
              )}
            </Space>
            <div style={{ fontSize: 12 }}>
              消耗 <b>¥{r.ua.total_spend_cny.toFixed(0)}</b>
              {r.ua.roas_d1 !== null && (
                <Text style={{ marginLeft: 6, fontSize: 11, color: r.ua.roas_d1 >= 0.3 ? '#10b981' : '#f59e0b' }}>
                  D1 ROAS {(r.ua.roas_d1 * 100).toFixed(1)}%
                </Text>
              )}
              {r.ua.cpi_cny !== null && (
                <Text type="secondary" style={{ marginLeft: 6, fontSize: 11 }}>
                  CPI ¥{r.ua.cpi_cny.toFixed(2)}
                </Text>
              )}
            </div>
            <Space size={6}>
              <Button
                size="small"
                type={r.next_action === 'promote_ua' ? 'primary' : 'default'}
                icon={<RocketOutlined />}
                loading={busy}
                onClick={() => onDispatchUa(r)}
                style={{ fontSize: 11, height: 22 }}
              >
                建投放草稿
              </Button>
              {onNavigatePillar && r.ua.campaign_count > 0 && (
                <Button
                  size="small"
                  type="link"
                  style={{ padding: 0, fontSize: 11, height: 22 }}
                  onClick={() => onNavigatePillar('acquisition', { gameKey: r.game_key })}
                >
                  去投放
                </Button>
              )}
            </Space>
          </Space>
        );
      },
    },
    {
      title: '资产分 & 下一步演化',
      key: 'evolution',
      width: 225,
      render: (_, r) => {
        const nextMeta = CREATIVE_NEXT_ACTION_META[r.next_action];
        const scoreColor = r.asset_score >= 75 ? '#10b981' : r.asset_score >= 55 ? '#3b82f6' : '#f59e0b';
        return (
          <Space direction="vertical" size={4} style={{ width: '100%' }}>
            <Space size={6}>
              <Text strong style={{ fontSize: 14, color: scoreColor }}>
                {r.asset_score} 分
              </Text>
              <Tag color={r.coverage_tracks === 3 ? 'success' : r.coverage_tracks === 0 ? 'default' : 'warning'} style={{ margin: 0, fontSize: 10 }}>
                {r.coverage_tracks}/3 轨覆盖
              </Tag>
            </Space>
            <Tooltip title={r.next_action_reason}>
              <Tag color={nextMeta.color} style={{ margin: 0, fontSize: 11 }}>
                建议：{nextMeta.label}
              </Tag>
            </Tooltip>
            <Space size={4} wrap>
              <Button
                size="small"
                type="primary"
                ghost
                icon={<BranchesOutlined />}
                onClick={() => onOpenEvolve(r)}
                style={{ fontSize: 11, height: 22 }}
              >
                派生 V+1
              </Button>
              <Tooltip title="360° 详情与预览">
                <Button size="small" icon={<EyeOutlined />} onClick={() => onOpenDetail(r)} style={{ height: 22 }} />
              </Tooltip>
              <Tooltip title="编辑素材档案">
                <Button size="small" icon={<EditOutlined />} onClick={() => onOpenEdit(r)} style={{ height: 22 }} />
              </Tooltip>
              <Popconfirm
                title={`彻底移除母库素材「${r.creative_id}」？`}
                description="会同时清理关联的未发/失败草稿任务，已发布线上作品保留。"
                onConfirm={() => onDeleteAsset(r)}
              >
                <Button size="small" danger icon={<DeleteOutlined />} style={{ height: 22 }} />
              </Popconfirm>
            </Space>
          </Space>
        );
      },
    },
  ];

  return (
    <Table
      rowKey={(r) => `${r.game_key}::${r.creative_id}`}
      columns={columns}
      dataSource={assets}
      loading={loading}
      size="small"
      scroll={{ x: 1260 }}
      pagination={{ pageSize: 12, showSizeChanger: true, pageSizeOptions: ['12', '24', '50'] }}
    />
  );
}
