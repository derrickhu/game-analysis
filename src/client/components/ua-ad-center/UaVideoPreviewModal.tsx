import { Button, Modal, Space, Tag, Typography } from 'antd';
import { PlayCircleOutlined } from '@ant-design/icons';
import { ALL_GAMES } from '../../../shared/games';
import type { UaCreativeRaceVerdict, UaRemoteReviewBadge } from '../../../shared/ua-ad-center';
import { GameIcon } from '../GameIcon';
import { fmtCny, fmtPct } from './format';
import type { UaVideoPreviewState } from './videoPlaylist';

export {
  buildCampaignVideoPlaylist,
  type UaVideoPreviewPlaylistItem,
  type UaVideoPreviewState,
} from './videoPlaylist';

const { Text } = Typography;

const VERDICT_LABEL: Record<UaCreativeRaceVerdict, { label: string; color: string }> = {
  winner: { label: '🏆 赢家基因', color: 'success' },
  loser: { label: '✂️ 止损淘汰', color: 'error' },
  fatigue: { label: '🎬 素材衰退', color: 'warning' },
  learning: { label: '⏳ 样本采集中', color: 'processing' },
};

const REVIEW_COLOR: Record<UaRemoteReviewBadge, string> = {
  pending: 'processing',
  approved: 'success',
  rejected: 'error',
  paused: 'default',
  ended: 'default',
  unknown: 'default',
};

interface Props {
  preview: UaVideoPreviewState | null;
  onSelectIndex: (index: number) => void;
  onClose: () => void;
}

export function UaVideoPreviewModal({ preview, onSelectIndex, onClose }: Props) {
  const items = preview?.items || [];
  const safeIdx = items.length > 0 ? Math.max(0, Math.min(preview?.activeIndex ?? 0, items.length - 1)) : 0;
  const active = items[safeIdx] || null;
  const gameName =
    active?.display_name ||
    (active ? ALL_GAMES.find((g) => g.gameKey === active.game_key)?.displayName || active.game_key : '');

  return (
    <Modal
      open={Boolean(active)}
      onCancel={onClose}
      footer={null}
      centered
      destroyOnClose
      width={520}
      title={
        active ? (
          <Space size={8} wrap>
            <GameIcon gameKey={active.game_key} name={gameName} className="pub-game-icon" />
            <span>{preview?.contextTitle || `${gameName} · 投放视频在线预览`}</span>
            {active.variantLabel && <Tag color="blue" style={{ margin: 0 }}>{active.variantLabel}</Tag>}
            {active.version_tag && <Tag color="purple" style={{ margin: 0 }}>{active.version_tag}</Tag>}
          </Space>
        ) : null
      }
    >
      {active && (
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          {items.length > 1 && (
            <Space size={6} wrap>
              {items.map((it, idx) => (
                <Button
                  key={it.key}
                  size="small"
                  type={idx === safeIdx ? 'primary' : 'default'}
                  icon={<PlayCircleOutlined />}
                  onClick={() => onSelectIndex(idx)}
                >
                  {it.variantLabel || `视频 ${idx + 1}`}
                  {it.review_label ? ` · ${it.review_label}` : ''}
                </Button>
              ))}
            </Space>
          )}

          <div
            style={{
              background: '#05070d',
              borderRadius: 10,
              overflow: 'hidden',
              border: '1px solid rgba(148,163,184,0.2)',
              display: 'flex',
              justifyContent: 'center',
              alignItems: 'center',
            }}
          >
            <video
              key={active.preview_url}
              src={active.preview_url}
              poster={active.cover_url || undefined}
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
          </div>

          <Space direction="vertical" size={6} style={{ width: '100%' }}>
            <Text strong style={{ fontSize: 13 }}>
              {active.title}
            </Text>
            <Space size={6} wrap>
              <Tag color="purple" style={{ margin: 0, fontSize: 11 }}>
                素材库索引：{active.creative_id}
              </Tag>
              {active.remote_creative_id && (
                <Tag style={{ margin: 0, fontSize: 11 }}>创意 ID {active.remote_creative_id}</Tag>
              )}
              {active.review_badge && active.review_label && (
                <Tag color={REVIEW_COLOR[active.review_badge]} style={{ margin: 0, fontSize: 11 }}>
                  {active.review_label}
                </Tag>
              )}
              {typeof active.organic_plays === 'number' && active.organic_plays > 0 && (
                <Tag color="geekblue" style={{ margin: 0, fontSize: 11 }}>
                  官号自然流 {active.organic_plays.toLocaleString()} 播
                  {active.organic_engagement_rate != null ? ` · 互动 ${fmtPct(active.organic_engagement_rate)}` : ''}
                </Tag>
              )}
              {active.ai_verdict && (
                <Tag color={VERDICT_LABEL[active.ai_verdict].color} style={{ margin: 0, fontSize: 11 }}>
                  {VERDICT_LABEL[active.ai_verdict].label}
                </Tag>
              )}
            </Space>
            {typeof active.impressions === 'number' && (
              <Text type="secondary" style={{ fontSize: 12 }}>
                买量实测：{active.impressions.toLocaleString()} 曝 / {(active.clicks || 0).toLocaleString()} 点
                （CTR {fmtPct(active.ctr ?? null)}） · 实耗 {fmtCny(active.spend_cny ?? 0)} · 转化{' '}
                {active.conversions ?? 0}
                {active.cpa_cny != null ? `（CPA ¥${active.cpa_cny.toFixed(2)}）` : ''}
              </Text>
            )}
            {active.ai_suggestion && (
              <Text type="secondary" style={{ fontSize: 12 }}>
                AI 建议：{active.ai_suggestion}
              </Text>
            )}
          </Space>
        </Space>
      )}
    </Modal>
  );
}
