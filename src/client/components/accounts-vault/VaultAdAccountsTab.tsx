import {
  DeleteOutlined,
  EditOutlined,
  KeyOutlined,
  LinkOutlined,
  PlusOutlined,
  SyncOutlined,
} from '@ant-design/icons';
import { Button, Card, Popconfirm, Space, Table, Tag, Tooltip, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { UA_PLATFORM_META, type UaAccountRecord, type UaPlatform } from '../../../shared/ua-ad-center';

const { Text } = Typography;

const STATUS_META: Record<UaAccountRecord['status'], { label: string; color: string }> = {
  connected: { label: 'API 已连通', color: 'success' },
  token_expired: { label: 'Token 已过期', color: 'warning' },
  pending_auth: { label: '待授权/验活', color: 'processing' },
  paused: { label: '已暂停', color: 'default' },
};

interface Props {
  accounts: UaAccountRecord[];
  loading: boolean;
  busyId: string | null;
  onCreate: () => void;
  onEdit: (acc: UaAccountRecord) => void;
  onSync: (acc: UaAccountRecord) => void;
  onOauth: (platform: UaPlatform, accountId?: number) => void;
  onDelete: (acc: UaAccountRecord) => void;
}

export function VaultAdAccountsTab({
  accounts,
  loading,
  busyId,
  onCreate,
  onEdit,
  onSync,
  onOauth,
  onDelete,
}: Props) {
  const columns: ColumnsType<UaAccountRecord> = [
    {
      title: '投放平台与账户',
      key: 'account',
      width: 260,
      render: (_, r) => {
        const pm = UA_PLATFORM_META[r.platform];
        return (
          <Space direction="vertical" size={2}>
            <Space size={6}>
              <Tag color={pm?.color || 'blue'} style={{ margin: 0 }}>
                {pm?.shortLabel || r.platform}
              </Tag>
              <Text strong>{r.account_name}</Text>
            </Space>
            <Text type="secondary" code style={{ fontSize: 11 }}>
              Advertiser ID: {r.advertiser_id || '待填写'}
            </Text>
          </Space>
        );
      },
    },
    {
      title: '连接状态',
      dataIndex: 'status',
      width: 115,
      render: (st: UaAccountRecord['status']) => {
        const m = STATUS_META[st] || { label: st, color: 'default' };
        return <Tag color={m.color}>{m.label}</Tag>;
      },
    },
    {
      title: '实时余额 / 日预算硬顶',
      key: 'balance',
      width: 195,
      render: (_, r) => (
        <Space direction="vertical" size={1}>
          <Text style={{ fontSize: 12 }}>
            现金 <b style={{ color: '#10b981' }}>¥{r.cash_balance_cny.toFixed(2)}</b>
            {r.incentive_credit_cny > 0 && (
              <span style={{ marginLeft: 6, color: '#f59e0b' }}>赠金 ¥{r.incentive_credit_cny.toFixed(2)}</span>
            )}
          </Text>
          <Text type="secondary" style={{ fontSize: 11 }}>
            账户日预算硬顶：¥{r.daily_budget_cap_cny}/天
          </Text>
        </Space>
      ),
    },
    {
      title: 'AES-256-GCM 加密凭证摘要（绝不透传明文）',
      key: 'creds',
      width: 260,
      render: (_, r) => {
        const masked = r.credentials_masked || {};
        const entries = Object.entries(masked).filter(([, v]) => Boolean(v));
        if (entries.length === 0) {
          return <Text type="secondary">尚未配置 API 凭证</Text>;
        }
        return (
          <Space size={4} wrap>
            {entries.map(([k, v]) => {
              const displayVal =
                k === 'token_expires_at' && /^\d+$/.test(String(v))
                  ? dayjs(Number(v)).format('MM-DD HH:mm')
                  : String(v);
              return (
                <Tag key={k} icon={<KeyOutlined />} style={{ margin: 0, fontSize: 10 }}>
                  {k}: {displayVal}
                </Tag>
              );
            })}
          </Space>
        );
      },
    },
    {
      title: '上次验活',
      dataIndex: 'last_synced_at',
      width: 115,
      render: (ts: number | null) =>
        ts ? <Text style={{ fontSize: 11 }}>{dayjs(ts).format('MM-DD HH:mm')}</Text> : <Text type="secondary">—</Text>,
    },
    {
      title: '操作',
      key: 'ops',
      width: 245,
      render: (_, r) => {
        const canOauth = r.platform === 'ocean_engine' || r.platform === 'tencent_ads';
        return (
          <Space size={4} wrap>
            <Button
              size="small"
              icon={<SyncOutlined />}
              loading={busyId === `ad_${r.id}`}
              onClick={() => onSync(r)}
            >
              验活
            </Button>
            {canOauth && (
              <Tooltip title="打开官方 OAuth2 授权页，授权后自动换取新 Token 并加密写入">
                <Button
                  size="small"
                  type="primary"
                  ghost
                  icon={<LinkOutlined />}
                  loading={busyId === `oauth_${r.id}`}
                  onClick={() => onOauth(r.platform, r.id)}
                >
                  OAuth 授权
                </Button>
              </Tooltip>
            )}
            <Button size="small" icon={<EditOutlined />} onClick={() => onEdit(r)} />
            <Popconfirm title={`确认移除投放账户「${r.account_name}」？`} onConfirm={() => onDelete(r)}>
              <Button size="small" danger icon={<DeleteOutlined />} />
            </Popconfirm>
          </Space>
        );
      },
    },
  ];

  return (
    <Card
      size="small"
      title={`🎯 全平台广告投放账户（${accounts.length}）`}
      extra={
        <Space wrap>
          <Button size="small" icon={<LinkOutlined />} onClick={() => onOauth('ocean_engine')}>
            新建巨量 OAuth 授权
          </Button>
          <Button size="small" icon={<LinkOutlined />} onClick={() => onOauth('tencent_ads')}>
            新建腾讯 OAuth 授权
          </Button>
          <Button size="small" type="primary" icon={<PlusOutlined />} onClick={onCreate}>
            手动新增账户
          </Button>
        </Space>
      }
    >
      <Table
        rowKey="id"
        columns={columns}
        dataSource={accounts}
        loading={loading}
        size="small"
        scroll={{ x: 1180 }}
        pagination={{ pageSize: 10, hideOnSinglePage: true }}
      />
    </Card>
  );
}
