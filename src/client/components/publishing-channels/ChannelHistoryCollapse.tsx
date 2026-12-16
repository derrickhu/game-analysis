/**
 * Layer 3：可折叠底部明细（已发作品播放回流 + 原始底层任务日志）。
 */
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Col,
  Collapse,
  DatePicker,
  Drawer,
  Empty,
  Form,
  Input,
  Modal,
  Popconfirm,
  Row,
  Segmented,
  Select,
  Space,
  Spin,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import {
  CheckCircleOutlined,
  ClockCircleOutlined,
  CopyOutlined,
  DeleteOutlined,
  ExclamationCircleOutlined,
  ExportOutlined,
  EyeOutlined,
  LinkOutlined,
  PictureOutlined,
  PlayCircleOutlined,
  PlusOutlined,
  QrcodeOutlined,
  ReloadOutlined,
  RocketOutlined,
  RollbackOutlined,
  SaveOutlined,
  StopOutlined,
  SyncOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import {
  evaluateChannelSessionHealth,
  type ChannelSessionHealth,
} from '../../../shared/channel-session-health';
import { ALL_GAMES } from '../../../shared/games';
import {
  COPY_ANGLE_OPTIONS,
  lintPublishingCopy,
  type CopyAngle,
} from '../../../shared/publishing-copy-lint';
import { evaluateContentUaSuitability } from '../../../shared/publishing-executive-summary';
import {
  PUBLISHER_PLATFORM_META,
  PUBLISHER_PLATFORM_ORDER,
  type PublisherPlatform,
  type WxChannelsJobStatus,
  type WxChannelsPublishMode,
} from '../../../shared/publishing';
import {
  JOB_STATUS_META,
  PLATFORM_TITLE_LIMIT,
  TIER_BADGE,
  fmtMetricCount,
  fmtMetricPct,
} from './helpers';
import type { PublishingChannelsController } from './usePublishingChannels';


const { Text, Paragraph } = Typography;

export function ChannelHistoryCollapse({ ctx }: { ctx: PublishingChannelsController }) {
  const {
    overview,
    loading,
    busyKey,
    setActiveModalJobId,
    allRecentPosts,
    handleDeleteJob,
    postCols,
  } = ctx;

  return (
    <>
      {/* Layer 3: 可折叠底部明细（已发作品播放回流 + 原始任务日志，不干扰主工作台） */}
      <Collapse
        items={[
          {
            key: 'recent_posts',
            label: `📈 各传播渠道已发作品实时回流（共 ${allRecentPosts.length} 条 · 每 10 分钟自动更新）`,
            children:
              allRecentPosts.length > 0 ? (
                <Table
                  rowKey={(r) => `${r.platform}_${r.feed_id || r.title}_${r.create_time}`}
                  columns={postCols}
                  dataSource={allRecentPosts}
                  pagination={{ pageSize: 8 }}
                  size="small"
                  scroll={{ x: 880 }}
                />
              ) : (
                <Empty description="暂无已发作品回流数据（绑定账号并发布后每 10 分钟自动拉取）" />
              ),
          },
          {
            key: 'raw_jobs',
            label: `📋 全部底层执行任务日志（共 ${overview?.jobs?.length ?? 0} 条 · 含扫码/同步/失败排查）`,
            children: (
              <Table
                rowKey="id"
                size="small"
                pagination={{ pageSize: 10 }}
                dataSource={overview?.jobs || []}
                columns={[
                  { title: '单号', dataIndex: 'id', width: 70, render: (id: number) => `#${id}` },
                  {
                    title: '平台',
                    dataIndex: 'platform',
                    width: 100,
                    render: (p: PublisherPlatform) => {
                      const m = PUBLISHER_PLATFORM_META[p || 'wx_channels'];
                      return <Tag color={m.tagColor}>{m.shortLabel}</Tag>;
                    },
                  },
                  { title: '类型', dataIndex: 'action', width: 105 },
                  {
                    title: '状态',
                    dataIndex: 'status',
                    width: 110,
                    render: (st: WxChannelsJobStatus) => {
                      const m = JOB_STATUS_META[st] || JOB_STATUS_META.pending_review;
                      return <Tag color={m.color}>{m.label}</Tag>;
                    },
                  },
                  { title: '说明 / 报错', dataIndex: 'step_text', ellipsis: true },
                  {
                    title: '更新时间',
                    dataIndex: 'updated_at',
                    width: 130,
                    render: (ts: number) => dayjs(ts).format('MM-DD HH:mm'),
                  },
                  {
                    title: '操作',
                    width: 150,
                    render: (_, r) => {
                      const isActive = r.status === 'running' || r.status === 'awaiting_scan';
                      return (
                        <Space size={4}>
                          <Button size="small" type="link" onClick={() => setActiveModalJobId(r.id)}>
                            查看实况
                          </Button>
                          {isActive ? (
                            <Tooltip title="执行中/待扫码任务请先中止后再删除">
                              <Button size="small" type="link" danger disabled icon={<DeleteOutlined />} />
                            </Tooltip>
                          ) : (
                            <Popconfirm
                              title={`删除任务 #${r.id}？`}
                              okText="删除"
                              cancelText="取消"
                              okButtonProps={{ danger: true }}
                              onConfirm={() => void handleDeleteJob(r)}
                            >
                              <Button
                                size="small"
                                type="link"
                                danger
                                icon={<DeleteOutlined />}
                                loading={busyKey === `delete_job_${r.id}`}
                              >
                                删除
                              </Button>
                            </Popconfirm>
                          )}
                        </Space>
                      );
                    },
                  },
                ]}
              />
            ),
          },
        ]}
      />
    </>
  );
}
