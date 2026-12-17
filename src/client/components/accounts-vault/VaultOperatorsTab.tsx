import {
  ArrowRightOutlined,
  DeleteOutlined,
  IdcardOutlined,
  KeyOutlined,
  QrcodeOutlined,
  RocketOutlined,
} from '@ant-design/icons';
import { Alert, Button, Card, Empty, Popconfirm, Space, Table, Tag, Tooltip, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useNavigate } from 'react-router-dom';
import type { UaAccountRecord, UaOperatorSessionRecord } from '../../../shared/ua-ad-center';

const { Text } = Typography;

const ROLE_LABEL: Record<string, string> = {
  media_buyer: '投放投手',
  owner: '发行负责人',
  ops: '买量运营',
};

interface Props {
  operators: UaOperatorSessionRecord[];
  tencentAccounts: UaAccountRecord[];
  loading: boolean;
  busyId: string | null;
  onOpenModal: (preset?: UaOperatorSessionRecord) => void;
  onDelete: (op: UaOperatorSessionRecord) => void;
}

export function VaultOperatorsTab({
  operators,
  tencentAccounts,
  loading,
  busyId,
  onOpenModal,
  onDelete,
}: Props) {
  const navigate = useNavigate();
  const validCount = operators.filter((o) => o.is_valid).length;
  const advNameMap = new Map(tencentAccounts.map((a) => [a.advertiser_id, a.account_name]));

  const columns: ColumnsType<UaOperatorSessionRecord> = [
    {
      title: '投手姓名 / 角色',
      key: 'name',
      width: 220,
      render: (_, r) => (
        <Space direction="vertical" size={2}>
          <Space size={6} wrap>
            <Text strong>{r.operator_name}</Text>
            <Tag color="geekblue" style={{ margin: 0, fontSize: 11 }}>
              {ROLE_LABEL[r.operator_role] || r.operator_role}
            </Tag>
          </Space>
          {r.notes && (
            <Text type="secondary" style={{ fontSize: 11 }}>
              {r.notes}
            </Text>
          )}
        </Space>
      ),
    },
    {
      title: '15 天实名状态 / 有效期',
      key: 'status',
      width: 210,
      render: (_, r) => {
        const expiringSoon = r.is_valid && r.days_remaining !== null && r.days_remaining <= 3;
        const statusColor = !r.is_valid ? 'warning' : expiringSoon ? 'gold' : 'success';
        const statusText = !r.is_valid
          ? r.user_status === 1
            ? '腾讯侧未完成实名'
            : r.token_configured
              ? '令牌已过期 · 需重扫'
              : '已登记 · 待微信扫码'
          : expiringSoon
            ? `即将到期 · 剩 ${r.days_remaining} 天`
            : `实名有效 · 剩 ${r.days_remaining ?? 15} 天`;
        return (
          <Space direction="vertical" size={2}>
            <Tag color={statusColor} style={{ margin: 0 }}>
              {statusText}
            </Tag>
            <Text type="secondary" style={{ fontSize: 11 }}>
              {r.expire_time_ms ? `到期：${dayjs(r.expire_time_ms).format('YYYY-MM-DD HH:mm')}` : '扫码回跳后自动记录 15 天有效期'}
            </Text>
          </Space>
        );
      },
    },
    {
      title: '联系信息（续期通知）',
      key: 'contact',
      width: 180,
      render: (_, r) => (
        <Space direction="vertical" size={1}>
          <Text style={{ fontSize: 12 }}>微信：{r.operator_wechat || '未填'}</Text>
          <Text type="secondary" style={{ fontSize: 11 }}>
            手机：{r.operator_phone || '未填'}
          </Text>
        </Space>
      ),
    },
    {
      title: '管辖腾讯广告户',
      key: 'advs',
      width: 240,
      render: (_, r) => {
        if (!r.bound_advertiser_ids || r.bound_advertiser_ids.length === 0) {
          return <Tag color="cyan">全量腾讯广告户（通配）</Tag>;
        }
        return (
          <Space size={4} wrap>
            {r.bound_advertiser_ids.map((id) => (
              <Tag key={id} style={{ margin: 0, fontSize: 11 }}>
                {advNameMap.get(id) ? `${advNameMap.get(id)} (${id})` : id}
              </Tag>
            ))}
          </Space>
        );
      },
    },
    {
      title: 'AES-256-GCM 令牌摘要',
      key: 'token',
      width: 170,
      render: (_, r) =>
        r.user_token_masked ? (
          <Tag icon={<KeyOutlined />} color="purple" style={{ margin: 0, fontSize: 11 }}>
            {r.user_token_masked}
          </Tag>
        ) : (
          <Text type="secondary" style={{ fontSize: 12 }}>
            待微信扫码获取
          </Text>
        ),
    },
    {
      title: '操作',
      key: 'actions',
      width: 175,
      fixed: 'right',
      render: (_, r) => (
        <Space size={4}>
          <Tooltip title={r.is_valid ? '更新投手信息或生成续期重扫链接（扫码前保留原有效令牌）' : '编辑信息并生成腾讯官方微信扫码链接'}>
            <Button
              size="small"
              type={r.is_valid ? 'default' : 'primary'}
              icon={<QrcodeOutlined />}
              onClick={() => onOpenModal(r)}
            >
              {r.is_valid ? '续期重扫' : '发扫码链接'}
            </Button>
          </Tooltip>
          <Popconfirm
            title={`确认移除投手「${r.operator_name}」的实名托管会话？`}
            description="移除后该投手需重新微信扫码，才能再次通过 API 建组。"
            onConfirm={() => onDelete(r)}
          >
            <Button
              size="small"
              danger
              type="text"
              loading={busyId === `op_${r.id}`}
              icon={<DeleteOutlined />}
            />
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <Space direction="vertical" size={14} style={{ width: '100%' }}>
      <Alert
        type={validCount > 0 ? 'success' : 'warning'}
        showIcon
        icon={<IdcardOutlined />}
        message={
          validCount > 0
            ? `已托管 ${validCount} 位有效腾讯实名投手 · AI 投放中心已解锁闭环传片建组与动态创意赛马`
            : '腾讯广告 API 建组/建创意强制要求附带投手 15 天实名令牌（user_token）'
        }
        description="在此统一登记投放投手信息并生成腾讯官方微信扫码链接（扫一次管 15 天，令牌全程 AES-256-GCM 加密托管）。扫码成功后，AI 投放中心自动复用该实名身份完成传片、建广告组、挂动态创意与 AI 数据优化，无需在投放中心重复配置。"
        action={
          validCount > 0 ? (
            <Button
              size="small"
              type="primary"
              ghost
              icon={<RocketOutlined />}
              onClick={() => navigate('/publishing')}
            >
              前往 AI 投放中心建组 <ArrowRightOutlined />
            </Button>
          ) : (
            <Button size="small" type="primary" icon={<QrcodeOutlined />} onClick={() => onOpenModal()}>
              立即登记投手并扫码
            </Button>
          )
        }
      />

      <Card
        size="small"
        title={
          <Space>
            <IdcardOutlined style={{ color: '#38bdf8' }} />
            <span>投放投手档案与 15 天实名授权托管（全站统一收口）</span>
            <Tag color={validCount > 0 ? 'success' : 'warning'}>
              有效 {validCount} / {operators.length}
            </Tag>
          </Space>
        }
        extra={
          <Button type="primary" size="small" icon={<QrcodeOutlined />} onClick={() => onOpenModal()}>
            登记投手 / 生成扫码链接
          </Button>
        }
      >
        <Table<UaOperatorSessionRecord>
          rowKey="id"
          size="small"
          loading={loading}
          columns={columns}
          dataSource={operators}
          scroll={{ x: 1080 }}
          pagination={{ pageSize: 10, hideOnSinglePage: true }}
          locale={{
            emptyText: (
              <Empty
                description="尚未登记投放投手，点击右上角「登记投手 / 生成扫码链接」录入信息并转发给投手微信扫码"
              >
                <Button type="primary" icon={<QrcodeOutlined />} onClick={() => onOpenModal()}>
                  登记首位腾讯投手
                </Button>
              </Empty>
            ),
          }}
        />
      </Card>
    </Space>
  );
}
