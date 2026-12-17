import { Alert, Button, Card, Col, Empty, Popconfirm, Row, Space, Tag, Tooltip, Typography } from 'antd';
import {
  ArrowRightOutlined,
  DeleteOutlined,
  IdcardOutlined,
  KeyOutlined,
  LinkOutlined,
  QrcodeOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
} from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import {
  UA_PLATFORM_META,
  type UaAccountRecord,
  type UaOperatorSessionRecord,
  type UaPlatform,
} from '../../../shared/ua-ad-center';
import { fmtCny } from './format';

const { Text } = Typography;

interface Props {
  accounts: UaAccountRecord[];
  operators: UaOperatorSessionRecord[];
  onSyncAccountLive: (acc: UaAccountRecord) => void;
  onStartOauth: (platform: UaPlatform, accountId?: number) => void;
  onOpenOperatorModal: (preset?: UaOperatorSessionRecord) => void;
  onDeleteOperator: (id: number) => void;
}

const ROLE_LABEL: Record<string, string> = {
  media_buyer: '投放投手',
  owner: '负责人',
  ops: '发行运营',
};

export function UaAccountsTab({
  accounts,
  operators,
  onSyncAccountLive,
  onStartOauth,
  onOpenOperatorModal,
  onDeleteOperator,
}: Props) {
  const navigate = useNavigate();
  const validOpsCount = operators.filter((o) => o.is_valid).length;

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Card
        size="small"
        title={
          <Space>
            <IdcardOutlined style={{ color: '#38bdf8' }} />
            <span>腾讯广告投手信息与 15 天实名认证托管（GameOS 闭环建组 / 调预算 / AI 自动优化通行证）</span>
            <Tag color={validOpsCount > 0 ? 'success' : 'warning'} style={{ margin: 0 }}>
              {validOpsCount > 0 ? `已实名 ${validOpsCount} 位投手` : '待投手微信扫码'}
            </Tag>
          </Space>
        }
        extra={
          <Button type="primary" size="small" icon={<QrcodeOutlined />} onClick={() => onOpenOperatorModal()}>
            登记投手 / 生成扫码链接
          </Button>
        }
      >
        {operators.length === 0 ? (
          <Alert
            type="warning"
            showIcon
            message="腾讯广告 API 创建广告组与动态创意要求附带投手实名令牌（user_token，扫一次码管 15 天）"
            description="点击右上角「登记投手 / 生成扫码链接」录入投手信息并把官方链接发给投手微信扫一次码，即可在 GameOS 100% 闭环传片、建组、挂创意并自动跑 AI 数据优化，无需再切回 ad.qq.com。"
          />
        ) : (
          <Row gutter={[12, 12]}>
            {operators.map((op) => {
              const expiringSoon = op.is_valid && op.days_remaining !== null && op.days_remaining <= 3;
              const statusColor = !op.is_valid ? 'warning' : expiringSoon ? 'gold' : 'success';
              const statusText = !op.is_valid
                ? op.user_status === 1
                  ? '腾讯侧未完成实名'
                  : op.token_configured
                    ? '令牌已过期 · 需重扫'
                    : '已登记 · 待微信扫码'
                : expiringSoon
                  ? `即将到期 · 剩 ${op.days_remaining} 天`
                  : `实名有效 · 剩 ${op.days_remaining ?? 15} 天`;

              return (
                <Col xs={24} md={12} key={op.id}>
                  <Card size="small" style={{ borderColor: op.is_valid ? 'rgba(16,185,129,0.35)' : 'rgba(245,158,11,0.35)' }}>
                    <Space direction="vertical" size={6} style={{ width: '100%' }}>
                      <Row justify="space-between" align="middle">
                        <Space wrap>
                          <Text strong>{op.operator_name}</Text>
                          <Tag color="geekblue" style={{ margin: 0, fontSize: 11 }}>
                            {ROLE_LABEL[op.operator_role] || op.operator_role}
                          </Tag>
                          <Tag color={statusColor} style={{ margin: 0, fontSize: 11 }}>
                            {statusText}
                          </Tag>
                        </Space>
                        <Space size={4}>
                          <Button
                            size="small"
                            type="link"
                            icon={<QrcodeOutlined />}
                            onClick={() => onOpenOperatorModal(op)}
                          >
                            {op.is_valid ? '续期重扫' : '发扫码链接'}
                          </Button>
                          <Popconfirm
                            title={`确认移除投手「${op.operator_name}」的实名托管会话？`}
                            onConfirm={() => onDeleteOperator(op.id)}
                          >
                            <Button size="small" type="text" danger icon={<DeleteOutlined />} />
                          </Popconfirm>
                        </Space>
                      </Row>
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        微信：{op.operator_wechat || '未填'} · 手机：{op.operator_phone || '未填'} · 令牌：
                        <code>{op.user_token_masked || '未获取'}</code>
                      </Text>
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        管辖腾讯户：
                        {op.bound_advertiser_ids.length > 0 ? op.bound_advertiser_ids.join(' / ') : '全量腾讯广告户（通配）'}
                        {op.expire_time_ms
                          ? ` · 到期：${new Date(op.expire_time_ms).toLocaleString('zh-CN', { hour12: false })}`
                          : ''}
                      </Text>
                      {op.notes && (
                        <Text type="secondary" style={{ fontSize: 11 }}>
                          备注：{op.notes}
                        </Text>
                      )}
                    </Space>
                  </Card>
                </Col>
              );
            })}
          </Row>
        )}
      </Card>

      <Alert
        type="info"
        showIcon
        icon={<SafetyCertificateOutlined />}
        message="投放账户、开放平台 App Secret、OAuth Token、5 平台官号与企业资质已全部收口至全站「账号与密钥中心」"
        description="投放中心仅保留当前投放账户的余额与授权连通态速览（支持一键刷新余额 / 重走 OAuth），不再在投放台重复配置密钥。新增/编辑账户、托管 API 密钥、管理主体银行与社媒续期请统一前往顶栏「账号与密钥」操作。"
        action={
          <Button type="primary" icon={<KeyOutlined />} onClick={() => navigate('/accounts')}>
            前往账号与密钥中心 <ArrowRightOutlined />
          </Button>
        }
      />

      <Card
        size="small"
        title="投放账户实时连通态与余额速览（AES-256-GCM 加密 · 每 6h 自动验活续期）"
        extra={
          <Button size="small" type="primary" ghost icon={<KeyOutlined />} onClick={() => navigate('/accounts')}>
            去密钥中心新增 / 编辑账户
          </Button>
        }
      >
        {accounts.length === 0 ? (
          <Empty description="尚未绑定任何广告投放账户，请前往顶栏「账号与密钥」完成统一配置与 OAuth 授权" />
        ) : (
          <Row gutter={[12, 12]}>
            {accounts.map((acc) => {
              const pm = UA_PLATFORM_META[acc.platform];
              const supportsOauth = acc.platform === 'tencent_ads' || acc.platform === 'ocean_engine';
              return (
                <Col xs={24} md={12} key={acc.id}>
                  <Card size="small" style={{ borderColor: 'rgba(148,163,184,0.22)' }}>
                    <Space direction="vertical" size={6} style={{ width: '100%' }}>
                      <Row justify="space-between" align="middle">
                        <Space wrap>
                          <Tag color={pm?.color} style={{ margin: 0 }}>
                            {pm?.shortLabel}
                          </Tag>
                          <Text strong>{acc.account_name}</Text>
                          <Tag
                            color={
                              acc.status === 'connected'
                                ? 'success'
                                : acc.status === 'token_expired'
                                  ? 'error'
                                  : 'warning'
                            }
                            style={{ margin: 0 }}
                          >
                            {acc.status === 'connected'
                              ? 'API 实测已连通'
                              : acc.status === 'token_expired'
                                ? 'Token 过期'
                                : acc.auth_mode === 'csv_import'
                                  ? '仅 CSV 台账'
                                  : '待授权验活'}
                          </Tag>
                        </Space>
                        <Space size={4}>
                          {supportsOauth && (
                            <Tooltip title="快速发起官方 OAuth2 授权 / 续期">
                              <Button
                                size="small"
                                type="text"
                                icon={<LinkOutlined />}
                                onClick={() => onStartOauth(acc.platform, acc.id)}
                              />
                            </Tooltip>
                          )}
                          <Tooltip title="立即同步账户现金/赠款/激励金余额并校验 Token">
                            <Button
                              size="small"
                              type="text"
                              icon={<ReloadOutlined />}
                              onClick={() => onSyncAccountLive(acc)}
                            />
                          </Tooltip>
                        </Space>
                      </Row>
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        广告主 ID：{acc.advertiser_id || '未填'} · 账户日总硬顶：<b>¥{acc.daily_budget_cap_cny}</b> ·
                        超速自动熔断：{acc.auto_emergency_pause ? '✅ 开启' : '仅告警'}
                      </Text>
                      <Text style={{ fontSize: 12 }}>
                        现金余 <b>{fmtCny(acc.cash_balance_cny)}</b> ｜ 赠款/微信激励广告金余{' '}
                        <b style={{ color: '#10b981' }}>{fmtCny(acc.incentive_credit_cny)}</b>
                      </Text>
                    </Space>
                  </Card>
                </Col>
              );
            })}
          </Row>
        )}
      </Card>
    </Space>
  );
}
