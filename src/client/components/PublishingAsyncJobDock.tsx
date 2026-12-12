import { Alert, Button, Card, Space, Spin, Switch, Tag, Tooltip, Typography } from 'antd';
import {
  BellOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  CloseCircleOutlined,
  EyeOutlined,
  QrcodeOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';

import {
  PUBLISHER_PLATFORM_META,
  type PublisherPlatform,
  type WxChannelsPublishJobRecord,
} from '../../shared/publishing';
import { isActivePublishStatus } from '../../shared/publishing-async-state';

const { Text } = Typography;

const PLATFORM_ACCENT: Record<PublisherPlatform, string> = {
  wx_channels: '#22c55e',
  douyin: '#a855f7',
  kuaishou: '#ff4906',
  xiaohongshu: '#fb7185',
  bilibili: '#38bdf8',
};

interface Props {
  jobs: WxChannelsPublishJobRecord[];
  recentResults: WxChannelsPublishJobRecord[];
  autoPopOnVerify: boolean;
  onToggleAutoPop: (checked: boolean) => void;
  onOpenJobModal: (jobId: number) => void;
  onClearRecent: () => void;
}

/**
 * 后台异步并行发片控制台（Async Job Dock）：
 * - 零阻塞展示所有正在并行执行 / 排队中 / 等待人工确认（扫码或短信）的平台车道；
 * - 任意平台触发扫码或短信验证时，置顶高亮聚合「待人工确认队列」供一键逐个确认，不阻塞其他平台继续跑；
 * - 汇总本会话已完成的成功/失败回执入口。
 */
export function PublishingAsyncJobDock({
  jobs,
  recentResults,
  autoPopOnVerify,
  onToggleAutoPop,
  onOpenJobModal,
  onClearRecent,
}: Props) {
  const activeJobs = jobs.filter((j) => isActivePublishStatus(j.status));
  const awaitingJobs = activeJobs.filter((j) => j.status === 'awaiting_scan');
  const runningJobs = activeJobs.filter((j) => j.status === 'running');
  const queuedJobs = activeJobs.filter((j) => j.status === 'queued');

  if (activeJobs.length === 0 && recentResults.length === 0) {
    return null;
  }

  return (
    <Space direction="vertical" size={10} style={{ width: '100%' }}>
      {awaitingJobs.length > 0 && (
        <Alert
          type="warning"
          showIcon
          icon={<BellOutlined />}
          style={{
            background: 'linear-gradient(135deg, rgba(120, 53, 15, 0.36), rgba(88, 28, 135, 0.28))',
            borderColor: 'rgba(251, 191, 36, 0.65)',
          }}
          message={
            <Space wrap size={8}>
              <Text strong style={{ color: '#fef08a' }}>
                🔔 有 {awaitingJobs.length} 个后台任务等待人工确认（扫码 / 短信验证），其余平台仍在并行发布中
              </Text>
            </Space>
          }
          description={
            <Space wrap size={8} style={{ marginTop: 6 }}>
              {awaitingJobs.map((job) => {
                const plat = (job.platform || 'wx_channels') as PublisherPlatform;
                const meta = PUBLISHER_PLATFORM_META[plat] || PUBLISHER_PLATFORM_META.wx_channels;
                const isSms =
                  Boolean(job.scan_hint?.includes('[SMS]')) ||
                  /短信验证|获取验证码/.test(`${job.step_text || ''} ${job.scan_hint || ''}`);
                return (
                  <Button
                    key={job.id}
                    size="small"
                    type="primary"
                    icon={<QrcodeOutlined />}
                    onClick={() => onOpenJobModal(job.id)}
                  >
                    {meta.shortLabel} #{job.id} · {isSms ? '输短信验证码' : '扫码确认'}
                  </Button>
                );
              })}
            </Space>
          }
        />
      )}

      <Card
        size="small"
        style={{
          background: 'linear-gradient(145deg, rgba(15, 23, 42, 0.92), rgba(20, 30, 54, 0.90))',
          borderColor:
            awaitingJobs.length > 0
              ? 'rgba(251, 191, 36, 0.45)'
              : activeJobs.length > 0
                ? 'rgba(56, 189, 248, 0.45)'
                : 'rgba(52, 211, 153, 0.35)',
        }}
      >
        <Space direction="vertical" size={10} style={{ width: '100%' }}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 8,
            }}
          >
            <Space wrap size={8}>
              <Tag color={activeJobs.length > 0 ? 'processing' : 'success'} icon={<ThunderboltOutlined />} style={{ margin: 0 }}>
                {activeJobs.length > 0 ? '异步并行发片中' : '后台队列已清空'}
              </Tag>
              {runningJobs.length > 0 && (
                <Text style={{ fontSize: 12, color: '#38bdf8' }}>
                  ⚡ {runningJobs.length} 条平台车道并行上传
                </Text>
              )}
              {queuedJobs.length > 0 && (
                <Text style={{ fontSize: 12, color: '#94a3b8' }}>
                  ⏳ {queuedJobs.length} 条排队待发
                </Text>
              )}
              {awaitingJobs.length > 0 && (
                <Text strong style={{ fontSize: 12, color: '#fbbf24' }}>
                  📱 {awaitingJobs.length} 条待人工确认
                </Text>
              )}
            </Space>

            <Space size={10} wrap>
              <Tooltip title="开启后：空闲时若后台任务弹出扫码/短信确认将自动弹窗；若你正在抽屉里编辑其他平台文案则不会打断，仅顶部与右上角提醒">
                <Space size={6}>
                  <Text style={{ fontSize: 12, color: '#cbd5e1' }}>待确认自动弹窗</Text>
                  <Switch size="small" checked={autoPopOnVerify} onChange={onToggleAutoPop} />
                </Space>
              </Tooltip>
              {recentResults.length > 0 && (
                <Button size="small" type="link" onClick={onClearRecent} style={{ padding: 0 }}>
                  清空已完成提示
                </Button>
              )}
            </Space>
          </div>

          {activeJobs.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {activeJobs.map((job) => {
                const plat = (job.platform || 'wx_channels') as PublisherPlatform;
                const meta = PUBLISHER_PLATFORM_META[plat] || PUBLISHER_PLATFORM_META.wx_channels;
                const accent = PLATFORM_ACCENT[plat] || '#38bdf8';
                const isVerify = job.status === 'awaiting_scan';
                const isQueued = job.status === 'queued';
                return (
                  <button
                    key={job.id}
                    type="button"
                    onClick={() => onOpenJobModal(job.id)}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 8,
                      padding: '6px 10px',
                      borderRadius: 10,
                      cursor: 'pointer',
                      background: isVerify
                        ? 'rgba(245, 158, 11, 0.18)'
                        : isQueued
                          ? 'rgba(100, 116, 139, 0.16)'
                          : 'rgba(56, 189, 248, 0.14)',
                      border: `1px solid ${
                        isVerify
                          ? 'rgba(251, 191, 36, 0.65)'
                          : isQueued
                            ? 'rgba(148, 163, 184, 0.35)'
                            : 'rgba(56, 189, 248, 0.45)'
                      }`,
                      color: '#f8fafc',
                      maxWidth: 340,
                      textAlign: 'left',
                    }}
                  >
                    {isVerify ? (
                      <QrcodeOutlined style={{ color: '#fbbf24', fontSize: 14 }} />
                    ) : isQueued ? (
                      <ClockCircleOutlined style={{ color: '#94a3b8', fontSize: 13 }} />
                    ) : (
                      <Spin size="small" />
                    )}
                    <span style={{ fontSize: 12, fontWeight: 700, color: accent, flexShrink: 0 }}>
                      {meta.shortLabel} #{job.id}
                    </span>
                    <span
                      style={{
                        fontSize: 12,
                        color: isVerify ? '#fef08a' : '#cbd5e1',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {job.step_text || (isQueued ? '排队等待车道…' : '正在后台执行…')}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {recentResults.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {recentResults.map((job) => {
                const plat = (job.platform || 'wx_channels') as PublisherPlatform;
                const meta = PUBLISHER_PLATFORM_META[plat] || PUBLISHER_PLATFORM_META.wx_channels;
                const ok = job.status === 'succeeded';
                return (
                  <Tag
                    key={`done_${job.id}_${job.updated_at}`}
                    color={ok ? 'success' : 'error'}
                    icon={ok ? <CheckCircleOutlined /> : <CloseCircleOutlined />}
                    style={{
                      margin: 0,
                      padding: '3px 8px',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                    }}
                    onClick={() => onOpenJobModal(job.id)}
                  >
                    <span>
                      {meta.shortLabel} #{job.id} {ok ? '已发表' : '失败'}
                      {job.short_title ? ` · ${job.short_title.slice(0, 14)}` : ''}
                    </span>
                    <EyeOutlined />
                  </Tag>
                );
              })}
            </div>
          )}
        </Space>
      </Card>
    </Space>
  );
}
