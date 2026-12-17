import { Button, Card, Col, Row, Space, Statistic, Table, Tag, Tooltip, Typography } from 'antd';
import { SyncOutlined } from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import { ALL_GAMES } from '../../../shared/games';
import {
  UA_PLATFORM_META,
  type UaPostbackHealthSummary,
  type UaPostbackRecord,
} from '../../../shared/ua-ad-center';
import { fmtPct, formatAuditTime } from './format';

const { Text } = Typography;

interface Props {
  health: UaPostbackHealthSummary | undefined;
  recentPostbacks: UaPostbackRecord[];
  drainingQueue: boolean;
  onDrainQueue: () => void;
}

export function UaOcpxTab({
  health,
  recentPostbacks,
  drainingQueue,
  onDrainQueue,
}: Props) {
  const postbackCols: ColumnsType<UaPostbackRecord> = [
    {
      title: '时间',
      dataIndex: 'created_at',
      width: 160,
      render: (ts: number) => (
        <Text style={{ fontSize: 12, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
          {formatAuditTime(ts)}
        </Text>
      ),
    },
    {
      title: '渠道 / 游戏',
      key: 'pg',
      width: 175,
      render: (_, r) => (
        <Space size={4}>
          <Tag color={UA_PLATFORM_META[r.platform]?.color} style={{ margin: 0 }}>
            {UA_PLATFORM_META[r.platform]?.shortLabel}
          </Tag>
          <Text>{ALL_GAMES.find((g) => g.gameKey === r.game_key)?.displayName || r.game_key}</Text>
        </Space>
      ),
    },
    {
      title: '价值事件',
      dataIndex: 'event_type',
      width: 140,
      render: (e: string, r) => (
        <Tag
          color="geekblue"
          style={{ margin: 0, maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', display: 'inline-block' }}
        >
          {e}
          {r.event_value_cny > 0 ? ` ¥${r.event_value_cny.toFixed(2)}` : ''}
        </Tag>
      ),
    },
    {
      title: 'Click ID / gdt_vid',
      key: 'cid',
      width: 190,
      render: (_, r) => {
        const val = r.gdt_vid || r.click_id || '—';
        return (
          <Tooltip title={val}>
            <Text
              code
              style={{
                fontSize: 11,
                maxWidth: 170,
                display: 'inline-block',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                verticalAlign: 'middle',
              }}
            >
              {val}
            </Text>
          </Tooltip>
        );
      },
    },
    {
      title: '状态 / 重试',
      dataIndex: 'status',
      width: 120,
      render: (st: string, r) => (
        <Space size={4}>
          <Tag color={st === 'sent' ? 'success' : 'error'} style={{ margin: 0 }}>
            {st === 'sent' ? '已实发' : '失败'}
          </Tag>
          {r.retry_count > 0 && <Tag style={{ margin: 0 }}>×{r.retry_count}</Tag>}
        </Space>
      ),
    },
    {
      title: '平台回执',
      dataIndex: 'response_snippet',
      render: (v: string) => (
        <Text type="secondary" style={{ fontSize: 12, whiteSpace: 'normal', wordBreak: 'break-word' }}>
          {v || '—'}
        </Text>
      ),
    },
  ];

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Card
        size="small"
        title="📡 服务端真实 oCPX 转化回传中枢（每 30 分钟自动消费真实归因队列 + 失败指数退避重试）"
        extra={
          <Button size="small" type="primary" icon={<SyncOutlined />} loading={drainingQueue} onClick={onDrainQueue}>
            立即消费真实队列并重试
          </Button>
        }
      >
        <Row gutter={[12, 12]} style={{ marginBottom: 14 }}>
          <Col xs={12} md={6}>
            <Statistic title="近 24h 真实回传总次" value={health?.total_24h ?? 0} />
          </Col>
          <Col xs={12} md={6}>
            <Statistic title="实发成功次数" value={health?.sent_24h ?? 0} />
          </Col>
          <Col xs={12} md={6}>
            <Statistic
              title="回传失败数"
              value={health?.failed_24h ?? 0}
              valueStyle={{ color: (health?.failed_24h || 0) > 0 ? '#ef4444' : '#10b981' }}
            />
          </Col>
          <Col xs={12} md={6}>
            <Statistic
              title="实发成功率（红线 ≥ 80%）"
              value={health?.success_rate !== null && health?.success_rate !== undefined ? fmtPct(health.success_rate) : '暂无实发'}
              valueStyle={{ color: health?.success_rate !== null && health?.success_rate !== undefined && health.success_rate < 0.8 ? '#ef4444' : '#10b981' }}
            />
          </Col>
        </Row>
        <Table<UaPostbackRecord>
          size="small"
          rowKey="id"
          columns={postbackCols}
          dataSource={recentPostbacks}
          scroll={{ x: 920 }}
          pagination={{ pageSize: 8 }}
          locale={{ emptyText: '暂无真实买量转化回传记录（仅统计带有真实 gdt_vid / click_id 的玩家转化事件）' }}
        />
      </Card>
    </Space>
  );
}
