import {
  CloudServerOutlined,
  DeleteOutlined,
  EditOutlined,
  LockOutlined,
  PlusOutlined,
  StopOutlined,
  CheckCircleOutlined,
} from '@ant-design/icons';
import { Button, Card, Popconfirm, Segmented, Space, Table, Tag, Tooltip, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import {
  VAULT_CATEGORY_META,
  type VaultCredentialCategory,
  type VaultCredentialRecord,
  type VaultCredentialStatus,
} from '../../../shared/accounts-vault';

const { Text } = Typography;

interface Props {
  credentials: VaultCredentialRecord[];
  loading: boolean;
  busyId: string | null;
  catFilter: 'all' | VaultCredentialCategory;
  onChangeCatFilter: (c: 'all' | VaultCredentialCategory) => void;
  onCreate: () => void;
  onEdit: (cred: VaultCredentialRecord) => void;
  onToggleStatus: (cred: VaultCredentialRecord, next: VaultCredentialStatus) => void;
  onDelete: (cred: VaultCredentialRecord) => void;
}

export function VaultCredentialsTab({
  credentials,
  loading,
  busyId,
  catFilter,
  onChangeCatFilter,
  onCreate,
  onEdit,
  onToggleStatus,
  onDelete,
}: Props) {
  const filtered =
    catFilter === 'all' ? credentials : credentials.filter((c) => c.category === catFilter);

  const columns: ColumnsType<VaultCredentialRecord> = [
    {
      title: '密钥名称与来源',
      key: 'name',
      width: 260,
      render: (_, r) => {
        const cm = VAULT_CATEGORY_META[r.category];
        return (
          <Space direction="vertical" size={2}>
            <Space size={6} wrap>
              <Tag color={cm.color} style={{ margin: 0, fontSize: 10 }}>
                {cm.label}
              </Tag>
              {r.source === 'env_runtime' ? (
                <Tag icon={<CloudServerOutlined />} color="geekblue" style={{ margin: 0, fontSize: 10 }}>
                  云端 Env 托管
                </Tag>
              ) : (
                <Tag icon={<LockOutlined />} color="green" style={{ margin: 0, fontSize: 10 }}>
                  DB 加密库
                </Tag>
              )}
            </Space>
            <Text strong style={{ fontSize: 13 }}>
              {r.display_name}
            </Text>
            <Text type="secondary" style={{ fontSize: 11 }}>
              主体：{r.owner_entity || '深圳幸运呱科技有限公司'} · {r.provider_key}
            </Text>
          </Space>
        );
      },
    },
    {
      title: '公开标识 / 回调地址',
      key: 'pub',
      width: 250,
      render: (_, r) => (
        <Space direction="vertical" size={2}>
          <Text code style={{ fontSize: 11 }}>
            {r.public_identifier || '—'}
          </Text>
          {r.callback_url && (
            <Text type="secondary" ellipsis={{ tooltip: r.callback_url }} style={{ fontSize: 11, maxWidth: 230 }}>
              回调: {r.callback_url}
            </Text>
          )}
        </Space>
      ),
    },
    {
      title: '脱敏密钥字段（严禁透传明文）',
      key: 'secrets',
      width: 240,
      render: (_, r) => {
        const entries = Object.entries(r.secret_fields_masked || {});
        if (entries.length === 0) return <Text type="secondary">无密钥字段</Text>;
        return (
          <Space size={4} wrap>
            {entries.map(([k, v]) => (
              <Tag key={k} color="default" style={{ margin: 0, fontSize: 10 }}>
                {k}: {v}
              </Tag>
            ))}
          </Space>
        );
      },
    },
    {
      title: '权限范围 / 备注',
      key: 'scope',
      width: 220,
      render: (_, r) => (
        <Space direction="vertical" size={2}>
          <Text style={{ fontSize: 11 }}>{r.scopes_summary || '—'}</Text>
          {r.notes && (
            <Text type="secondary" style={{ fontSize: 11 }}>
              {r.notes}
            </Text>
          )}
        </Space>
      ),
    },
    {
      title: '状态与轮换',
      key: 'status',
      width: 120,
      render: (_, r) => (
        <Space direction="vertical" size={2}>
          <Tag color={r.status === 'active' ? 'success' : r.status === 'disabled' ? 'default' : 'warning'} style={{ margin: 0 }}>
            {r.status === 'active' ? '生效中' : r.status === 'disabled' ? '已停用' : '临期'}
          </Tag>
          {r.last_rotated_at && (
            <Text type="secondary" style={{ fontSize: 10 }}>
              轮换 {dayjs(r.last_rotated_at).format('MM-DD')}
            </Text>
          )}
        </Space>
      ),
    },
    {
      title: '操作',
      key: 'ops',
      width: 150,
      render: (_, r) =>
        r.source === 'env_runtime' ? (
          <Tooltip title="由 CloudRun 加密环境变量注入，确保线上核心密钥只读安全隔离">
            <Tag color="default" style={{ margin: 0 }}>
              云端只读托管
            </Tag>
          </Tooltip>
        ) : (
          <Space size={4}>
            <Tooltip title="编辑或轮换加密密钥">
              <Button size="small" icon={<EditOutlined />} onClick={() => onEdit(r)} />
            </Tooltip>
            <Button
              size="small"
              icon={r.status === 'disabled' ? <CheckCircleOutlined /> : <StopOutlined />}
              loading={busyId === r.id}
              onClick={() => onToggleStatus(r, r.status === 'disabled' ? 'active' : 'disabled')}
            />
            <Popconfirm title={`永久删除密钥「${r.display_name}」？`} onConfirm={() => onDelete(r)}>
              <Button size="small" danger icon={<DeleteOutlined />} loading={busyId === r.id} />
            </Popconfirm>
          </Space>
        ),
    },
  ];

  return (
    <Card
      size="small"
      title={`🔐 全工作室 API 密钥与开放平台托管库（${filtered.length}）`}
      extra={
        <Space wrap>
          <Segmented
            size="small"
            value={catFilter}
            onChange={(v) => onChangeCatFilter(v as 'all' | VaultCredentialCategory)}
            options={[
              { label: '全部', value: 'all' },
              { label: '投放平台', value: 'ad_platform' },
              { label: '小游戏开放', value: 'minigame_open' },
              { label: '流量主', value: 'publisher_api' },
              { label: 'AI/云基建', value: 'ai_media' },
            ]}
          />
          <Button size="small" type="primary" icon={<PlusOutlined />} onClick={onCreate}>
            登记加密密钥
          </Button>
        </Space>
      }
    >
      <Table
        rowKey="id"
        columns={columns}
        dataSource={filtered}
        loading={loading}
        size="small"
        scroll={{ x: 1220 }}
        pagination={{ pageSize: 12, hideOnSinglePage: true }}
      />
    </Card>
  );
}
