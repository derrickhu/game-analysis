import {
  BankOutlined,
  CopyOutlined,
  DeleteOutlined,
  EditOutlined,
  ExportOutlined,
  PlusOutlined,
} from '@ant-design/icons';
import { Button, Card, Col, Descriptions, Popconfirm, Row, Space, Table, Tag, Typography, message } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useNavigate } from 'react-router-dom';
import type { StudioCompanyEntityRecord } from '../../../shared/accounts-vault';
import { evaluateChannelSessionHealth } from '../../../shared/channel-session-health';
import {
  PUBLISHER_PLATFORM_META,
  type WxChannelsAccountRecord,
} from '../../../shared/publishing';

const { Text } = Typography;

function copyText(label: string, val: string) {
  if (!val) return;
  void navigator.clipboard?.writeText(val);
  message.success(`已复制 ${label}：${val}`);
}

export function VaultCompaniesTab({
  companies,
  busyId,
  onCreate,
  onEdit,
  onDelete,
}: {
  companies: StudioCompanyEntityRecord[];
  busyId: string | null;
  onCreate: () => void;
  onEdit: (c: StudioCompanyEntityRecord) => void;
  onDelete: (c: StudioCompanyEntityRecord) => void;
}) {
  return (
    <Card
      size="small"
      title={`🏢 企业主体与营业执照档案（${companies.length}）`}
      extra={
        <Button size="small" type="primary" icon={<PlusOutlined />} onClick={onCreate}>
          新增公司主体
        </Button>
      }
    >
      <Row gutter={[14, 14]}>
        {companies.map((c) => (
          <Col xs={24} key={c.id}>
            <Card
              size="small"
              type="inner"
              title={
                <Space wrap>
                  <BankOutlined />
                  <Text strong>{c.company_name}</Text>
                  {c.is_primary && <Tag color="gold">主运营主体</Tag>}
                  <Tag color="blue">{c.unified_social_credit_code}</Tag>
                  <Button
                    size="small"
                    type="link"
                    icon={<CopyOutlined />}
                    onClick={() => copyText('统一社会信用代码', c.unified_social_credit_code)}
                  >
                    复制信用代码
                  </Button>
                </Space>
              }
              extra={
                <Space>
                  <Button size="small" icon={<EditOutlined />} onClick={() => onEdit(c)}>
                    编辑档案
                  </Button>
                  {!c.is_primary && (
                    <Popconfirm title={`移除主体「${c.company_name}」？`} onConfirm={() => onDelete(c)}>
                      <Button size="small" danger icon={<DeleteOutlined />} loading={busyId === `co_${c.id}`} />
                    </Popconfirm>
                  )}
                </Space>
              }
            >
              <Descriptions size="small" column={{ xs: 1, sm: 2, lg: 3 }} bordered>
                <Descriptions.Item label="法定代表人">
                  {c.legal_rep_name || '—'} {c.legal_rep_id_masked && <Text type="secondary">({c.legal_rep_id_masked})</Text>}
                </Descriptions.Item>
                <Descriptions.Item label="成立日期 / 期限">
                  {c.established_date || '—'} · {c.business_term}
                </Descriptions.Item>
                <Descriptions.Item label="业务对接人">
                  {c.contact_name || '—'} · {c.contact_phone} · {c.contact_email}
                </Descriptions.Item>
                <Descriptions.Item label="注册地址" span={2}>
                  {c.registered_address || '—'}
                </Descriptions.Item>
                <Descriptions.Item label="对公基本户">
                  {c.bank_name || '—'}
                  {c.bank_branch_code && <Text type="secondary"> (联行号 {c.bank_branch_code})</Text>}
                  {c.bank_account_masked && <div><Text code>{c.bank_account_masked}</Text></div>}
                </Descriptions.Item>
                <Descriptions.Item label="巨量工作台组织 ID">
                  <Space size={4}>
                    <Text code>{c.ocean_org_id || '—'}</Text>
                    {c.ocean_org_id && (
                      <Button size="small" type="link" style={{ padding: 0 }} icon={<CopyOutlined />} onClick={() => copyText('巨量组织ID', c.ocean_org_id)} />
                    )}
                  </Space>
                </Descriptions.Item>
                <Descriptions.Item label="巨量星图 / 抖音开放平台">
                  星图 <Text code>{c.ocean_xingtu_id || '—'}</Text> · 抖音开放 <Text code>{c.douyin_open_account || '—'}</Text>
                </Descriptions.Item>
                <Descriptions.Item label="微信开放平台 AppID">
                  <Text code>{c.wechat_open_appid || '—'}</Text>
                </Descriptions.Item>
                {c.notes && (
                  <Descriptions.Item label="主体说明与关联资产" span={3}>
                    {c.notes}
                  </Descriptions.Item>
                )}
              </Descriptions>
            </Card>
          </Col>
        ))}
      </Row>
    </Card>
  );
}

export function VaultSocialAccountsTab({ accounts }: { accounts: WxChannelsAccountRecord[] }) {
  const navigate = useNavigate();

  const columns: ColumnsType<WxChannelsAccountRecord> = [
    {
      title: '社媒平台',
      dataIndex: 'platform',
      width: 130,
      render: (p: WxChannelsAccountRecord['platform']) => (
        <Tag color="blue">{PUBLISHER_PLATFORM_META[p]?.label || p}</Tag>
      ),
    },
    {
      title: '官方账号昵称',
      key: 'nick',
      width: 200,
      render: (_, r) => (
        <Space direction="vertical" size={0}>
          <Text strong>{r.nickname || r.account_key}</Text>
          <Text type="secondary" style={{ fontSize: 11 }}>
            {r.account_key}
          </Text>
        </Space>
      ),
    },
    {
      title: '粉丝 / 作品',
      key: 'stats',
      width: 130,
      render: (_, r) => (
        <Text style={{ fontSize: 12 }}>
          <b>{r.fans_count}</b> 粉 · <b>{r.feeds_count}</b> 作品
        </Text>
      ),
    },
    {
      title: '登录态与 Cookie 健康度',
      key: 'health',
      render: (_, r) => {
        const health =
          r.session_health ||
          evaluateChannelSessionHealth({
            platform: r.platform,
            session_alive: r.session_alive,
            cookie_ttl_summary: r.cookie_ttl_summary,
            last_login_at: r.last_login_at,
            last_synced_at: r.last_synced_at,
            last_error: r.last_error,
          });
        const color =
          health.status === 'healthy' ? 'success' : health.status === 'expiring_soon' ? 'warning' : 'error';
        return (
          <Space direction="vertical" size={2}>
            <Tag color={color} style={{ margin: 0 }}>
              {health.countdown_text}
            </Tag>
            <Text type="secondary" style={{ fontSize: 11 }}>
              {health.renew_advice}
            </Text>
          </Space>
        );
      },
    },
    {
      title: '续期操作',
      key: 'ops',
      width: 130,
      render: () => (
        <Button size="small" icon={<ExportOutlined />} onClick={() => navigate('/publishing')}>
          去扫码续期
        </Button>
      ),
    },
  ];

  return (
    <Card size="small" title={`📱 五平台官方账号矩阵会话健康度（${accounts.length}）`}>
      <Table
        rowKey={(r) => `${r.platform}_${r.account_key}`}
        columns={columns}
        dataSource={accounts}
        size="small"
        pagination={false}
      />
    </Card>
  );
}
