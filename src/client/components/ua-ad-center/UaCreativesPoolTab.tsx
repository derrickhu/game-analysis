import { Button, Card, Space, Table, Tag, Tooltip, Typography } from 'antd';
import { FireOutlined, PlayCircleOutlined, RocketOutlined } from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import { UA_PLATFORM_META, type UaPromotableCreativeItem } from '../../../shared/ua-ad-center';
import { GameIcon } from '../GameIcon';
import { fmtPct } from './format';
import type { UaVideoPreviewState } from './UaVideoPreviewModal';

const { Text } = Typography;

interface Props {
  loading: boolean;
  items: UaPromotableCreativeItem[];
  onPromote: (item: UaPromotableCreativeItem) => void;
  onPreviewVideos?: (preview: UaVideoPreviewState) => void;
}

export function UaCreativesPoolTab({ loading, items, onPromote, onPreviewVideos }: Props) {
  const creativeCols: ColumnsType<UaPromotableCreativeItem> = [
    {
      title: '自然流素材 / 基因',
      key: 'creative',
      width: 290,
      render: (_, r) => (
        <Space direction="vertical" size={3}>
          <Space size={6}>
            <GameIcon gameKey={r.game_key} name={r.display_name} className="pub-game-icon" />
            <Text strong>{r.title}</Text>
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
                  const sameGame = items.filter((x) => x.game_key === r.game_key && Boolean(x.preview_url));
                  const playlist = sameGame.map((x, idx) => ({
                    key: x.creative_id,
                    variantLabel: `#${idx + 1}`,
                    creative_id: x.creative_id,
                    game_key: x.game_key,
                    display_name: x.display_name,
                    title: x.title,
                    preview_url: x.preview_url,
                    cover_url: x.cover_url,
                    hook_type: x.hook_type,
                    organic_plays: x.organic_plays,
                    organic_engagement_rate: x.organic_engagement_rate,
                  }));
                  const activeIndex = Math.max(
                    0,
                    playlist.findIndex((it) => it.creative_id === r.creative_id),
                  );
                  onPreviewVideos({
                    items: playlist,
                    activeIndex,
                    contextTitle: `${r.display_name} · 素材库成片在线预览`,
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
      title: '晋升评分 & 推荐依据',
      key: 'score',
      width: 250,
      render: (_, r) => (
        <Space direction="vertical" size={2}>
          <Space size={6}>
            <Tag
              color={r.promotion_score >= 75 ? 'volcano' : r.promotion_score >= 60 ? 'gold' : 'blue'}
              style={{ margin: 0 }}
            >
              <FireOutlined /> {r.promotion_score} 分
            </Tag>
            <Tag color={UA_PLATFORM_META[r.recommended_platform]?.color} style={{ margin: 0, fontSize: 11 }}>
              推荐投：{UA_PLATFORM_META[r.recommended_platform]?.shortLabel}
            </Tag>
          </Space>
          <Text type="secondary" style={{ fontSize: 11 }}>
            {r.promotion_reason}
          </Text>
        </Space>
      ),
    },
    {
      title: '自然流实测',
      key: 'org',
      width: 140,
      align: 'right',
      render: (_, r) => (
        <Space direction="vertical" size={0}>
          <Text strong>{r.organic_plays.toLocaleString()} 播</Text>
          <Text type="secondary" style={{ fontSize: 11 }}>
            互动 {r.organic_engagements}（{fmtPct(r.organic_engagement_rate)}）
          </Text>
        </Space>
      ),
    },
    {
      title: '操作',
      key: 'act',
      width: 165,
      render: (_, r) =>
        r.already_in_ua ? (
          <Tag color="success">✅ 已入投放测款池</Tag>
        ) : (
          <Button size="small" type="primary" icon={<RocketOutlined />} onClick={() => onPromote(r)}>
            一键建测款草稿
          </Button>
        ),
    },
  ];

  return (
    <Card
      size="small"
      title="🔥 内容管线 → 买量素材晋升池（自然流跑赢基因一键进测款池）"
      extra={
        <Text type="secondary" style={{ fontSize: 12 }}>
          按真实自然流播放/互动、素材母库可投标记及当前已打通广告户余额智能推荐渠道；点「一键建测款草稿」仅建 PAUSED 草稿，绝不自动扣费
        </Text>
      }
    >
      <Table<UaPromotableCreativeItem>
        size="small"
        rowKey={(r) => `${r.game_key}:${r.creative_id}`}
        loading={loading}
        columns={creativeCols}
        dataSource={items}
        scroll={{ x: 880 }}
        pagination={{ pageSize: 12 }}
      />
    </Card>
  );
}
