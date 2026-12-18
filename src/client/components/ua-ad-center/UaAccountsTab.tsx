import { Alert, Button, Card, Col, Empty, Row, Space, Tag, Tooltip, Typography } from 'antd';
import {
  ArrowRightOutlined,
  IdcardOutlined,
  KeyOutlined,
  LinkOutlined,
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
import type { OceanReadinessClientReport } from './useUaAdCenter';

const { Text } = Typography;

interface Props {
  accounts: UaAccountRecord[];
  operators: UaOperatorSessionRecord[];
  oceanReadiness?: Record<number, OceanReadinessClientReport>;
  checkingOceanId?: number | null;
  onSyncAccountLive: (acc: UaAccountRecord) => void;
  onStartOauth: (platform: UaPlatform, accountId?: number) => void;
  onCheckOceanReadiness?: (accountId: number) => void;
}

const ROLE_LABEL: Record<string, string> = {
  media_buyer: '投放投手',
  owner: '发行负责人',
  ops: '买量运营',
};

export function UaAccountsTab({
  accounts,
  operators,
  oceanReadiness,
  checkingOceanId,
  onSyncAccountLive,
  onStartOauth,
  onCheckOceanReadiness,
}: Props) {
  const navigate = useNavigate();
  const validOpsCount = operators.filter((o) => o.is_valid).length;

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Alert
        type="info"
        showIcon
        icon={<SafetyCertificateOutlined />}
        message="投放账户、实名投放投手、开放平台 AppSecret、5 平台官号与企业资质已全部统一收口至「账号与密钥中心」"
        description="投放中心仅展示当前投放账户余额与实名投手授权状态速览，不再在投放台重复录入或维护人员与密钥；登记投手、微信扫码续期、增改账户请统一点击右侧前往「账号与密钥中心」。"
        action={
          <Space>
            <Button type="primary" icon={<IdcardOutlined />} onClick={() => navigate('/accounts?tab=operators')}>
              管理投手 / 扫码 <ArrowRightOutlined />
            </Button>
            <Button icon={<KeyOutlined />} onClick={() => navigate('/accounts')}>
              管理账户与密钥
            </Button>
          </Space>
        }
      />

      <Card
        size="small"
        title={
          <Space>
            <IdcardOutlined style={{ color: '#38bdf8' }} />
            <span>腾讯广告 15 天实名投手速览（闭环建组 / 挂创意通行证）</span>
            <Tag color={validOpsCount > 0 ? 'success' : 'warning'} style={{ margin: 0 }}>
              {validOpsCount > 0 ? `已实名 ${validOpsCount} 位投手` : '待去账号中心扫码'}
            </Tag>
          </Space>
        }
        extra={
          <Button size="small" type="primary" ghost icon={<IdcardOutlined />} onClick={() => navigate('/accounts?tab=operators')}>
            前往账号中心管理 / 扫码 <ArrowRightOutlined />
          </Button>
        }
      >
        {operators.length === 0 ? (
          <Alert
            type="warning"
            showIcon
            message="当前尚未登记实名投手（扫一次微信码管 15 天）"
            description="点击右上角前往「账号与密钥中心 → 投放投手」登记投手并转发官方扫码链接，扫码完成后即可在本页一键推腾讯建组、挂视频并跑 AI 数据优化。"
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
                    <Space direction="vertical" size={4} style={{ width: '100%' }}>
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
                        <Button
                          size="small"
                          type="link"
                          onClick={() => navigate('/accounts?tab=operators')}
                        >
                          {op.is_valid ? '去续期' : '去扫码'} →
                        </Button>
                      </Row>
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        管辖腾讯户：
                        {op.bound_advertiser_ids.length > 0 ? op.bound_advertiser_ids.join(' / ') : '全量腾讯广告户（通配）'}
                        {op.expire_time_ms
                          ? ` · 到期：${new Date(op.expire_time_ms).toLocaleString('zh-CN', { hour12: false })}`
                          : ''}
                      </Text>
                    </Space>
                  </Card>
                </Col>
              );
            })}
          </Row>
        )}
      </Card>

      <Card
        size="small"
        title="投放账户实时连通态与余额速览（AES-256-GCM 加密 · 每 6h 自动验活续期）"
        extra={
          <Button size="small" type="primary" ghost icon={<KeyOutlined />} onClick={() => navigate('/accounts')}>
            去账号中心新增 / 编辑账户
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
              const oeRep = acc.platform === 'ocean_engine' ? oceanReadiness?.[acc.id] : undefined;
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
                          {acc.platform === 'ocean_engine' && onCheckOceanReadiness && (
                            <Button
                              size="small"
                              type="link"
                              loading={checkingOceanId === acc.id}
                              onClick={() => onCheckOceanReadiness(acc.id)}
                            >
                              就绪体检
                            </Button>
                          )}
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
                      {oeRep && (
                        <Space size={4} wrap>
                          <Tag color={oeRep.ready_to_push ? 'success' : 'warning'} style={{ margin: 0, fontSize: 11 }}>
                            主体：{oeRep.advertiser_status}
                          </Tag>
                          {oeRep.micro_games.map((mg) => (
                            <Tag key={mg.instance_id} color="cyan" style={{ margin: 0, fontSize: 11 }}>
                              抖音小游戏：{mg.name}
                            </Tag>
                          ))}
                        </Space>
                      )}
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
