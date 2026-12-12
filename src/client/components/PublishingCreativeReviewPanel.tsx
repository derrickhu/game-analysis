import { useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Col,
  Empty,
  Popconfirm,
  Row,
  Segmented,
  Space,
  Tag,
  Typography,
  message,
} from 'antd';
import {
  CheckCircleOutlined,
  CopyOutlined,
  DeleteOutlined,
  ExportOutlined,
  PlayCircleOutlined,
  RocketOutlined,
  RollbackOutlined,
  StopOutlined,
} from '@ant-design/icons';

import { CHANNEL_GROUP_META, type PromoCreativeRecord } from '../../shared/publishing';
import { fetchJson } from '../fetchJson';

const { Paragraph, Text } = Typography;

const COS_REVIEW_BASE = 'https://726f-rosa-env-d7grf78r5dbd37323-1414200063.tcb.qcloud.la/publishing/review';

const STATUS_BADGE: Record<PromoCreativeRecord['status'], { label: string; color: string }> = {
  winning: { label: '已批准可发 (Winning)', color: 'green' },
  fresh: { label: '待审阅 / 测试期', color: 'blue' },
  fatiguing: { label: '退回优化 / 衰减', color: 'orange' },
  retired: { label: '已淘汰归档', color: 'default' },
};

const STATUS_RANK: Record<PromoCreativeRecord['status'], number> = {
  winning: 0,
  fresh: 1,
  fatiguing: 2,
  retired: 3,
};

function isVideoUrl(url: string): boolean {
  return /\.(mp4|webm|mov)(\?.*)?$/i.test(url);
}

interface Props {
  gameKey: string;
  creatives: PromoCreativeRecord[];
  onUpdated: () => Promise<void>;
}

export function PublishingCreativeReviewPanel({ gameKey, creatives, onUpdated }: Props) {
  const [filterStatus, setFilterStatus] = useState<'all' | 'with_preview' | PromoCreativeRecord['status']>('with_preview');
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const reviewHubUrl = `${COS_REVIEW_BASE}/${encodeURIComponent(gameKey)}/index.html`;

  const previewCount = useMemo(
    () => creatives.filter((c) => Boolean(c.preview_url && c.preview_url.trim())).length,
    [creatives],
  );

  const visibleItems = useMemo(() => {
    const filtered = creatives.filter((c) => {
      if (filterStatus === 'with_preview') return Boolean(c.preview_url && c.preview_url.trim());
      if (filterStatus === 'all') return true;
      return c.status === filterStatus;
    });
    return [...filtered].sort((a, b) => {
      const aHas = a.preview_url ? 0 : 1;
      const bHas = b.preview_url ? 0 : 1;
      if (aHas !== bHas) return aHas - bHas;
      const sr = (STATUS_RANK[a.status] ?? 9) - (STATUS_RANK[b.status] ?? 9);
      if (sr !== 0) return sr;
      return (b.updated_at || 0) - (a.updated_at || 0);
    });
  }, [creatives, filterStatus]);

  const handleSetStatus = async (item: PromoCreativeRecord, status: PromoCreativeRecord['status']) => {
    setUpdatingId(item.creative_id);
    try {
      const res = await fetchJson<{ ok: boolean; error?: string }>('/api/publishing/creatives', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          game_key: item.game_key || gameKey,
          creative_id: item.creative_id,
          channel_group: item.channel_group,
          format: item.format,
          hook_type: item.hook_type,
          visual_style: item.visual_style,
          core_mechanic_tag: item.core_mechanic_tag,
          title: item.title,
          preview_url: item.preview_url,
          asset_source_path: item.asset_source_path,
          script_summary: item.script_summary,
          status,
        }),
      });
      if (!res.ok) throw new Error(res.error || '更新审阅状态失败');
      message.success(`已将「${item.creative_id}」标记为：${STATUS_BADGE[status].label}`);
      await onUpdated();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '状态更新失败');
    } finally {
      setUpdatingId(null);
    }
  };

  const handleDeleteCreativePiece = async (item: PromoCreativeRecord) => {
    setUpdatingId(item.creative_id);
    try {
      const params = new URLSearchParams({
        game_key: item.game_key || gameKey,
        creative_id: item.creative_id,
      });
      const res = await fetchJson<{
        ok: boolean;
        deleted_jobs?: number;
        error?: string;
      }>(`/api/publishing/channels/pieces?${params.toString()}`, { method: 'DELETE' });
      if (!res.ok) throw new Error(res.error || '删除内容失败');
      message.success(
        `已彻底删除「${item.title || item.creative_id}」${res.deleted_jobs ? `（同时清理 ${res.deleted_jobs} 条关联发片任务）` : ''}`,
      );
      await onUpdated();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '删除内容失败');
    } finally {
      setUpdatingId(null);
    }
  };

  const handleCopy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      message.success('已复制高清直链，可直接发到微信审阅');
    } catch {
      message.info(url);
    }
  };

  const handleEnqueueToChannels = async (item: PromoCreativeRecord) => {
    if (!item.preview_url) return;
    setUpdatingId(item.creative_id);
    try {
      const res = await fetchJson<{ ok: boolean; error?: string }>('/api/publishing/channels/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          game_key: item.game_key || gameKey,
          creative_id: item.creative_id,
          action: 'publish_video',
          publish_mode: 'draft',
          video_url: item.preview_url,
          short_title: (item.title || item.creative_id).slice(0, 16),
          description: item.script_summary || item.title || '',
          tags: ['微信小游戏', '解压小游戏'],
        }),
      });
      if (!res.ok) throw new Error(res.error || '入队失败');
      message.success('已送入「🚀 视频号自动发行」待审核队列，切到第一个页签即可一键自动发片');
    } catch (err) {
      message.error(err instanceof Error ? err.message : '送入视频号队列失败');
    } finally {
      setUpdatingId(null);
    }
  };

  return (
    <Space direction="vertical" size={14} style={{ width: '100%' }}>
      <Alert
        type="info"
        showIcon
        icon={<PlayCircleOutlined />}
        message={
          <Space wrap>
            <Text strong>AI 原生素材在线审阅台（Boss 1-Click 拍板）</Text>
            <Tag color="gold">Cinema Forge v3.0 · 1080p + 声优配音 + -14 LUFS</Tag>
          </Space>
        }
        description={
          <Space direction="vertical" size={8} style={{ width: '100%' }}>
            <Text type="secondary">
              AI 产出的所有成片视频与图集已自动分发至 CloudBase COS 高清 CDN，可直接在本页播放审阅并一键批准/退回；手机端或发群审阅可点右侧打开免登录全屏审阅大厅。
            </Text>
            <Space wrap>
              <Button type="primary" size="small" icon={<ExportOutlined />} href={reviewHubUrl} target="_blank">
                打开独立高清审阅大厅（含 Before/After 对比 + 一键复制文案）
              </Button>
              <Button size="small" icon={<CopyOutlined />} onClick={() => void handleCopy(reviewHubUrl)}>
                复制审阅大厅链接
              </Button>
            </Space>
          </Space>
        }
      />

      <Row justify="space-between" align="middle" gutter={[12, 12]}>
        <Col>
          <Segmented
            value={filterStatus}
            onChange={(v) => setFilterStatus(v as typeof filterStatus)}
            options={[
              { label: `可在线播放 (${previewCount})`, value: 'with_preview' },
              { label: `已批准可发 (${creatives.filter((c) => c.status === 'winning').length})`, value: 'winning' },
              { label: `待审阅 (${creatives.filter((c) => c.status === 'fresh').length})`, value: 'fresh' },
              { label: `已淘汰 (${creatives.filter((c) => c.status === 'retired').length})`, value: 'retired' },
              { label: `全部 (${creatives.length})`, value: 'all' },
            ]}
          />
        </Col>
        <Col>
          <Text type="secondary" style={{ fontSize: 12 }}>
            提示：点「批准可发」将素材置为 Winning 赢家基因，自动优先排入每日发号箱
          </Text>
        </Col>
      </Row>

      {visibleItems.length === 0 ? (
        <Empty description="当前筛选条件下暂无已上传 CDN 直链的素材" />
      ) : (
        <Row gutter={[16, 16]}>
          {visibleItems.map((item) => {
            const st = STATUS_BADGE[item.status] || STATUS_BADGE.fresh;
            const chMeta = CHANNEL_GROUP_META[item.channel_group];
            const hasUrl = Boolean(item.preview_url && item.preview_url.trim());
            const video = hasUrl && isVideoUrl(item.preview_url);
            const busy = updatingId === item.creative_id;

            return (
              <Col xs={24} lg={12} key={item.creative_id}>
                <Card
                  size="small"
                  style={{
                    height: '100%',
                    borderColor: item.status === 'winning' ? '#86efac' : undefined,
                  }}
                  title={
                    <Space wrap size={6}>
                      <Tag color={st.color} style={{ margin: 0 }}>
                        {st.label}
                      </Tag>
                      <Text strong ellipsis style={{ maxWidth: 340 }}>
                        {item.title || item.creative_id}
                      </Text>
                    </Space>
                  }
                  extra={
                    <Text code style={{ fontSize: 11 }}>
                      {item.creative_id}
                    </Text>
                  }
                >
                  <Space direction="vertical" size={10} style={{ width: '100%' }}>
                    <Space size={6} wrap>
                      {chMeta && <Tag color={chMeta.color}>{chMeta.shortLabel}</Tag>}
                      <Tag>{item.format}</Tag>
                      {item.hook_type && <Tag color="purple">钩子：{item.hook_type}</Tag>}
                      {item.visual_style && <Tag color="geekblue">{item.visual_style}</Tag>}
                    </Space>

                    {hasUrl ? (
                      <div
                        style={{
                          width: '100%',
                          background: '#0b0c10',
                          borderRadius: 12,
                          overflow: 'hidden',
                          display: 'flex',
                          justifyContent: 'center',
                          alignItems: 'center',
                          minHeight: 240,
                          maxHeight: 420,
                        }}
                      >
                        {video ? (
                          <video
                            controls
                            playsInline
                            preload="metadata"
                            src={item.preview_url}
                            style={{ width: '100%', maxHeight: 420, objectFit: 'contain' }}
                          />
                        ) : (
                          <a href={item.preview_url} target="_blank" rel="noopener noreferrer" style={{ display: 'block' }}>
                            <img
                              src={item.preview_url}
                              alt={item.title || item.creative_id}
                              style={{ maxWidth: '100%', maxHeight: 420, objectFit: 'contain', display: 'block' }}
                            />
                          </a>
                        )}
                      </div>
                    ) : (
                      <div
                        style={{
                          padding: '28px 16px',
                          background: 'rgba(15, 23, 42, 0.72)',
                          border: '1px dashed rgba(148, 163, 184, 0.3)',
                          borderRadius: 10,
                          textAlign: 'center',
                          color: '#94a3b8',
                          fontSize: 12,
                        }}
                      >
                        暂无 CDN 预览直链（本地路径：{item.asset_source_path || '未登记'}）
                      </div>
                    )}

                    {item.script_summary && (
                      <Paragraph type="secondary" style={{ marginBottom: 0, fontSize: 12 }} ellipsis={{ rows: 2, expandable: true }}>
                        {item.script_summary}
                      </Paragraph>
                    )}

                    <Row justify="space-between" align="middle" gutter={[8, 8]}>
                      <Col>
                        <Space size={6} wrap>
                          {hasUrl && (
                            <>
                              <Button
                                size="small"
                                type="link"
                                icon={<ExportOutlined />}
                                href={item.preview_url}
                                target="_blank"
                                style={{ padding: '0 4px' }}
                              >
                                直链打开
                              </Button>
                              <Button
                                size="small"
                                type="link"
                                icon={<CopyOutlined />}
                                onClick={() => void handleCopy(item.preview_url)}
                                style={{ padding: '0 4px' }}
                              >
                                复制直链
                              </Button>
                            </>
                          )}
                        </Space>
                      </Col>
                      <Col>
                        <Space size={6} wrap>
                          {video && (
                            <Button
                              size="small"
                              type="dashed"
                              icon={<RocketOutlined />}
                              loading={busy}
                              onClick={() => void handleEnqueueToChannels(item)}
                            >
                              送入视频号队列
                            </Button>
                          )}
                          <Button
                            size="small"
                            type={item.status === 'winning' ? 'primary' : 'default'}
                            icon={<CheckCircleOutlined />}
                            loading={busy}
                            onClick={() => void handleSetStatus(item, 'winning')}
                          >
                            批准可发
                          </Button>
                          <Button
                            size="small"
                            icon={<RollbackOutlined />}
                            loading={busy}
                            onClick={() => void handleSetStatus(item, 'fatiguing')}
                          >
                            退回优化
                          </Button>
                          <Button
                            size="small"
                            icon={<StopOutlined />}
                            loading={busy}
                            onClick={() => void handleSetStatus(item, 'retired')}
                          >
                            淘汰
                          </Button>
                          <Popconfirm
                            title={`确认彻底删除「${item.title || item.creative_id}」？`}
                            description="审核不通过可直接删除：将同时从素材库与五平台发片矩阵中移除（不影响已发布到第三方平台的作品）。"
                            okText="确认删除"
                            cancelText="取消"
                            okButtonProps={{ danger: true }}
                            onConfirm={() => void handleDeleteCreativePiece(item)}
                          >
                            <Button
                              size="small"
                              danger
                              icon={<DeleteOutlined />}
                              loading={busy}
                            >
                              删除
                            </Button>
                          </Popconfirm>
                        </Space>
                      </Col>
                    </Row>
                  </Space>
                </Card>
              </Col>
            );
          })}
        </Row>
      )}
    </Space>
  );
}
