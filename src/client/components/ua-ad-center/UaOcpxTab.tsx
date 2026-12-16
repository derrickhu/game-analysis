import { Button, Card, Col, Row, Space, Statistic, Table, Tag, Typography } from 'antd';
import { SyncOutlined, ThunderboltOutlined } from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import { ALL_GAMES } from '../../../shared/games';
import type { OcpxPaybackDraft } from '../../../shared/publishing';
import {
  UA_PLATFORM_META,
  type UaPostbackHealthSummary,
  type UaPostbackRecord,
} from '../../../shared/ua-ad-center';
import { fmtCny, fmtPct } from './format';

const { Text } = Typography;

interface Props {
  health: UaPostbackHealthSummary | undefined;
  recentPostbacks: UaPostbackRecord[];
  ocpxDrafts: OcpxPaybackDraft[];
  drainingQueue: boolean;
  onDrainQueue: () => void;
  onOpenTestPostbackModal: () => void;
}

export function UaOcpxTab({
  health,
  recentPostbacks,
  ocpxDrafts,
  drainingQueue,
  onDrainQueue,
  onOpenTestPostbackModal,
}: Props) {
  const postbackCols: ColumnsType<UaPostbackRecord> = [
    {
      title: '时间',
      dataIndex: 'created_at',
      width: 145,
      render: (ts: number) => new Date(ts).toLocaleString('zh-CN', { hour12: false }),
    },
    {
      title: '渠道 / 游戏',
      key: 'pg',
      width: 170,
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
      width: 130,
      render: (e: string, r) => (
        <Tag color="geekblue">
          {e}
          {r.event_value_cny > 0 ? ` ¥${r.event_value_cny.toFixed(2)}` : ''}
        </Tag>
      ),
    },
    {
      title: 'Click ID / gdt_vid',
      key: 'cid',
      width: 180,
      ellipsis: true,
      render: (_, r) => (
        <Text code style={{ fontSize: 11 }}>
          {r.gdt_vid || r.click_id || '—'}
        </Text>
      ),
    },
    {
      title: '状态 / 重试',
      dataIndex: 'status',
      width: 120,
      render: (st: string, r) => (
        <Space size={4}>
          <Tag color={st === 'sent' ? 'success' : st === 'dry_run' ? 'processing' : 'error'}>
            {st === 'sent' ? '已实发' : st === 'dry_run' ? 'Dry-Run 验签' : '失败'}
          </Tag>
          {r.retry_count > 0 && <Tag style={{ margin: 0 }}>×{r.retry_count}</Tag>}
        </Space>
      ),
    },
    {
      title: '平台回执',
      dataIndex: 'response_snippet',
      ellipsis: true,
      render: (v: string) => (
        <Text type="secondary" style={{ fontSize: 12 }}>
          {v || '—'}
        </Text>
      ),
    },
  ];

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Card
        size="small"
        title="📡 服务端 oCPX 转化回传中枢（已接入每 30 分钟自动消费归因队列 + 失败指数退避重试）"
        extra={
          <Space>
            <Button size="small" icon={<SyncOutlined />} loading={drainingQueue} onClick={onDrainQueue}>
              立即消费真实队列并重试
            </Button>
            <Button size="small" type="primary" icon={<ThunderboltOutlined />} onClick={onOpenTestPostbackModal}>
              回传自检 (Dry-Run)
            </Button>
          </Space>
        }
      >
        <Row gutter={[12, 12]} style={{ marginBottom: 14 }}>
          <Col xs={12} md={6}>
            <Statistic title="近 24h 回传总次" value={health?.total_24h ?? 0} />
          </Col>
          <Col xs={12} md={6}>
            <Statistic
              title="实发成功 / Dry-Run"
              value={`${health?.sent_24h ?? 0} / ${health?.dry_run_24h ?? 0}`}
            />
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
              title="回传成功率（红线 ≥ 80%）"
              value={fmtPct(health?.success_rate)}
              valueStyle={{ color: '#10b981' }}
            />
          </Col>
        </Row>
        <Table<UaPostbackRecord>
          size="small"
          rowKey="id"
          columns={postbackCols}
          dataSource={recentPostbacks}
          pagination={{ pageSize: 8 }}
          locale={{ emptyText: '暂无回传记录：系统每 30 分钟自动消费真实归因队列，也可点右上角立即验证签名协议' }}
        />
      </Card>

      {ocpxDrafts.length > 0 && (
        <Card size="small" title="全司游戏 oCPX 三绿门禁与含 180 天激励回本 CPI 红线">
          <Table<OcpxPaybackDraft>
            size="small"
            rowKey="game_key"
            dataSource={ocpxDrafts}
            pagination={false}
            columns={[
              { title: '游戏', dataIndex: 'display_name', width: 130 },
              {
                title: '三绿门禁',
                key: 'g',
                width: 110,
                render: (_, r) => (
                  <Tag color={r.ready_for_live ? 'success' : 'error'}>
                    {r.passed_gate_count}/{r.total_gate_count} 绿
                  </Tag>
                ),
              },
              { title: 'D1 次留', dataIndex: 'd1_retention_rate', align: 'right', render: fmtPct },
              { title: '估算 D7 LTV(现金)', dataIndex: 'est_d7_ltv_cash_cny', align: 'right', render: fmtCny },
              {
                title: '含180天激励回本 CPI',
                dataIndex: 'breakeven_cpi_incentive_cny',
                align: 'right',
                render: (v: number | null) => (v !== null ? `≤ ¥${v.toFixed(2)}` : '—'),
              },
              {
                title: '卡点与止损建议',
                key: 'b',
                render: (_, r) => (
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    {r.blocking_reasons[0] || r.stop_loss_48h_rule}
                  </Text>
                ),
              },
            ]}
          />
        </Card>
      )}
    </Space>
  );
}
