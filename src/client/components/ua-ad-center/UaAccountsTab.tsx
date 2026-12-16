import { Alert, Button, Card, Col, Empty, Row, Space, Tag, Tooltip, Typography } from 'antd';
import {
  ArrowRightOutlined,
  KeyOutlined,
  LinkOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
} from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import {
  UA_PLATFORM_META,
  type UaAccountRecord,
  type UaChannelOnboardingSpec,
  type UaPlatform,
} from '../../../shared/ua-ad-center';
import { fmtCny } from './format';

const { Text } = Typography;

interface Props {
  accounts: UaAccountRecord[];
  onboardingSpecs: UaChannelOnboardingSpec[];
  onCopyChecklist: () => void;
  onAddAccount: (presetPlatform?: UaPlatform) => void;
  onEditAccount: (acc: UaAccountRecord) => void;
  onDeleteAccount: (id: number) => void;
  onSyncAccountLive: (acc: UaAccountRecord) => void;
  onStartOauth: (platform: UaPlatform, accountId?: number) => void;
}

export function UaAccountsTab({
  accounts,
  onboardingSpecs,
  onCopyChecklist,
  onAddAccount,
  onEditAccount,
  onDeleteAccount,
  onSyncAccountLive,
  onStartOauth,
}: Props) {
  const navigate = useNavigate();
  void onboardingSpecs;
  void onCopyChecklist;
  void onAddAccount;
  void onEditAccount;
  void onDeleteAccount;

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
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
                            {acc.status === 'token_expired'
                              ? 'Token 过期'
                              : acc.credentials_configured
                                ? 'API 已接通'
                                : acc.auth_mode === 'csv_import'
                                  ? 'CSV 过渡态'
                                  : '待授权'}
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
                        现金余 <b>{fmtCny(acc.cash_balance_cny)}</b> ｜ 微信 180 天激励广告金余{' '}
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
