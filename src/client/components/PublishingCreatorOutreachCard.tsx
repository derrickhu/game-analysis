import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Col,
  Form,
  Input,
  Modal,
  Popconfirm,
  Row,
  Segmented,
  Select,
  Space,
  Statistic,
  Table,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd';
import {
  CopyOutlined,
  DeleteOutlined,
  EditOutlined,
  ExportOutlined,
  PlusOutlined,
  ReloadOutlined,
  SendOutlined,
  TeamOutlined,
} from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';

import { ALL_GAMES } from '../../shared/games';
import {
  PUBLISHER_PLATFORM_META,
  type CreatorOutreachOverviewResponse,
  type CreatorOutreachRecord,
  type CreatorOutreachStatus,
  type DouyinCpsReadinessRow,
  type PublisherPlatform,
} from '../../shared/publishing';
import { fetchJson } from '../fetchJson';

const { Text } = Typography;

const STATUS_META: Record<CreatorOutreachStatus, { label: string; color: string }> = {
  queued: { label: '待建联', color: 'default' },
  contacted: { label: '已发私信', color: 'processing' },
  replied: { label: '达人已回', color: 'cyan' },
  kit_sent: { label: '已发领料包', color: 'purple' },
  published: { label: '已实发出片', color: 'success' },
  declined: { label: '暂不合作', color: 'error' },
};

const STATUS_OPTIONS = (Object.keys(STATUS_META) as CreatorOutreachStatus[]).map((k) => ({
  value: k,
  label: STATUS_META[k].label,
}));

export function PublishingCreatorOutreachCard({ selectedGameKey }: { selectedGameKey?: string }) {
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<CreatorOutreachOverviewResponse | null>(null);
  const [platformFilter, setPlatformFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [gameScope, setGameScope] = useState<'all' | 'current'>('all');
  const [inboundOnly, setInboundOnly] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<CreatorOutreachRecord | null>(null);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm();
  const [bdModalOpen, setBdModalOpen] = useState(false);
  const [savingBd, setSavingBd] = useState(false);
  const [bdForm] = Form.useForm();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchJson<CreatorOutreachOverviewResponse>('/api/publishing/cps/outreach');
      setData(res);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '加载双平台 CPS 与达人建联台账失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const inboundClaims = useMemo(() => {
    const list = data?.creators || [];
    return list.filter(
      (c) =>
        String(c.notes || '').includes('领料站自助认领') ||
        String(c.notes || '').includes('自助报名') ||
        c.status === 'replied',
    );
  }, [data?.creators]);

  const visibleCreators = useMemo(() => {
    const list = data?.creators || [];
    return list.filter((c) => {
      if (inboundOnly) {
        const isInbound =
          String(c.notes || '').includes('领料站自助认领') ||
          String(c.notes || '').includes('自助报名') ||
          c.status === 'replied';
        if (!isInbound) return false;
      }
      if (platformFilter !== 'all' && c.platform !== platformFilter) return false;
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (gameScope === 'current' && selectedGameKey && c.target_game_key !== selectedGameKey) {
        return false;
      }
      return true;
    });
  }, [data?.creators, inboundOnly, platformFilter, statusFilter, gameScope, selectedGameKey]);

  const handleStatusChange = async (row: CreatorOutreachRecord, nextStatus: CreatorOutreachStatus) => {
    try {
      const res = await fetchJson<{ ok: boolean; error?: string }>(
        `/api/publishing/cps/outreach/${row.id}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: nextStatus }),
        },
      );
      if (!res.ok) throw new Error(res.error || '更新失败');
      message.success(`「${row.creator_name}」状态已更新为：${STATUS_META[nextStatus].label}`);
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '更新状态失败');
    }
  };

  const handleCopyDm = async (row: CreatorOutreachRecord, markContacted = false) => {
    try {
      await navigator.clipboard?.writeText(row.dm_template);
      if (markContacted && row.status === 'queued') {
        const res = await fetchJson<{ ok: boolean; error?: string }>(
          `/api/publishing/cps/outreach/${row.id}`,
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status: 'contacted' }),
          },
        );
        if (res.ok) {
          message.success(`✅ 已复制「${row.creator_name}」私信话术，并自动推进为「已发私信」！`);
          await load();
          return;
        }
      }
      message.success(`已复制「${row.creator_name}」私信话术（内含免登录领料站链接）`);
    } catch {
      message.warning('当前浏览器不支持自动复制，请点编辑按钮手动复制');
    }
  };

  const handleSave = async () => {
    const vals = await form.validateFields();
    setSaving(true);
    try {
      const url = editing
        ? `/api/publishing/cps/outreach/${editing.id}`
        : '/api/publishing/cps/outreach';
      const method = editing ? 'PATCH' : 'POST';
      const res = await fetchJson<{ ok: boolean; error?: string }>(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(vals),
      });
      if (!res.ok) throw new Error(res.error || '保存失败');
      message.success(editing ? '达人建联记录已更新' : '已新增达人建联记录');
      setModalOpen(false);
      setEditing(null);
      form.resetFields();
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveBdContact = async () => {
    const vals = await bdForm.validateFields();
    setSavingBd(true);
    try {
      const res = await fetchJson<{ ok: boolean; error?: string }>(
        '/api/publishing/cps/partner-contact',
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(vals),
        },
      );
      if (!res.ok) throw new Error(res.error || '保存商务联系方式失败');
      message.success('✅ 官方达人商务联系方式已实时同步到全线 8 款公开领料站！');
      setBdModalOpen(false);
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '保存商务联系方式失败');
    } finally {
      setSavingBd(false);
    }
  };

  const handleDelete = async (id: number) => {
    try {
      await fetchJson(`/api/publishing/cps/outreach/${id}`, { method: 'DELETE' });
      message.success('已删除达人记录');
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '删除失败');
    }
  };

  const douyinCols: ColumnsType<DouyinCpsReadinessRow> = [
    {
      title: '抖音已建小游戏',
      key: 'game',
      width: 170,
      render: (_, r) => (
        <Space direction="vertical" size={0}>
          <Text strong>{r.display_name}</Text>
          <Text type="secondary" style={{ fontSize: 11 }}>
            {r.douyin_app_id}
          </Text>
        </Space>
      ),
    },
    {
      title: '就绪状态',
      dataIndex: 'status',
      width: 130,
      render: (s: DouyinCpsReadinessRow['status']) => {
        if (s === 'live_monetizing') return <Tag color="success">变现跑通 · 可冲CPS</Tag>;
        if (s === 'configured_ready') return <Tag color="processing">流量主已通</Tag>;
        return <Tag color="default">待补发行人任务</Tag>;
      },
    },
    {
      title: '7日抖音实结',
      dataIndex: 'rev_7d_cny',
      align: 'right',
      width: 105,
      render: (v: number) => <Text strong style={{ color: v > 0 ? '#10b981' : undefined }}>¥{v.toFixed(2)}</Text>,
    },
    {
      title: '30日抖音实结',
      dataIndex: 'rev_30d_cny',
      align: 'right',
      width: 110,
      render: (v: number) => `¥${v.toFixed(2)}`,
    },
    {
      title: '下一步动作',
      dataIndex: 'next_action',
      render: (v: string) => <Text style={{ fontSize: 12 }}>{v}</Text>,
    },
  ];

  const creatorCols: ColumnsType<CreatorOutreachRecord> = [
    {
      title: '达人画像 / 平台',
      key: 'creator',
      width: 220,
      render: (_, r) => {
        const pm = PUBLISHER_PLATFORM_META[r.platform];
        return (
          <Space direction="vertical" size={2}>
            <Space size={6} wrap>
              <Tag color={pm?.tagColor || 'blue'} style={{ margin: 0 }}>
                {pm?.shortLabel || r.platform}
              </Tag>
              <Text strong>{r.creator_name}</Text>
            </Space>
            <Text type="secondary" style={{ fontSize: 11 }}>
              {r.vertical} · 粉量 {r.follower_tier}
              {r.contact_handle && !r.contact_handle.startsWith('待填') ? ` · ${r.contact_handle}` : ''}
            </Text>
          </Space>
        );
      },
    },
    {
      title: '主推游戏 & 领料站',
      key: 'game',
      width: 155,
      render: (_, r) => (
        <Space direction="vertical" size={2}>
          <Tag color="geekblue" style={{ margin: 0 }}>
            {r.target_display_name}
          </Tag>
          <a href={r.kit_url} target="_blank" rel="noopener noreferrer" style={{ fontSize: 11 }}>
            <ExportOutlined /> 打开免登录领料站
          </a>
        </Space>
      ),
    },
    {
      title: '私信话术（零 AI 味 · 含领料站直链）',
      dataIndex: 'dm_template',
      render: (txt: string, r) => (
        <Space direction="vertical" size={4} style={{ width: '100%' }}>
          <Text style={{ fontSize: 12, lineHeight: 1.55 }}>{txt}</Text>
          {r.notes && (
            <Text type="secondary" style={{ fontSize: 11 }}>
              备注：{r.notes}
            </Text>
          )}
          {r.published_url && (
            <a href={r.published_url} target="_blank" rel="noopener noreferrer" style={{ fontSize: 11 }}>
              🎬 已出片链接：{r.published_url}
            </a>
          )}
        </Space>
      ),
    },
    {
      title: '建联进度',
      key: 'status',
      width: 138,
      render: (_, r) => (
        <Select
          size="small"
          value={r.status}
          style={{ width: 120 }}
          options={STATUS_OPTIONS}
          onChange={(v) => void handleStatusChange(r, v as CreatorOutreachStatus)}
        />
      ),
    },
    {
      title: '快捷操作',
      key: 'ops',
      width: 178,
      render: (_, r) => (
        <Space size={4}>
          <Tooltip title={r.status === 'queued' ? '一键复制私信话术，并自动将状态标为「已发私信」' : '一键复制可直接发送的私信话术'}>
            <Button
              size="small"
              type="primary"
              ghost
              icon={<CopyOutlined />}
              onClick={() => void handleCopyDm(r, r.status === 'queued')}
            >
              {r.status === 'queued' ? '复制并已发' : '复制'}
            </Button>
          </Tooltip>
          <Tooltip title="编辑真实达人账号 / 备注 / 出片链接">
            <Button
              size="small"
              icon={<EditOutlined />}
              onClick={() => {
                setEditing(r);
                form.setFieldsValue(r);
                setModalOpen(true);
              }}
            />
          </Tooltip>
          <Popconfirm title="删除该达人建联记录？" onConfirm={() => void handleDelete(r.id)}>
            <Button size="small" type="text" danger icon={<DeleteOutlined />} />
          </Popconfirm>
        </Space>
      ),
    },
  ];

  const dual = data?.dual_platform_cps;
  const stats = data?.summary_by_status;
  const partnerContact = data?.partner_contact;
  const commissionRadar = data?.commission_radar || [];
  const needsRaiseCount = commissionRadar.filter((r) => r.needs_raise).length;
  const realCreatorsCount = data?.real_creators_count ?? 0;
  const templateSlotsCount = data?.template_slots_count ?? 0;
  const bdWechatReady = Boolean(partnerContact?.wechat_id);

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      {/* P9.1 业界顶级达人获客四步闭环架构 + 「达人找到谁」商务直联配置 */}
      <Card
        size="small"
        style={{
          background: 'linear-gradient(135deg, rgba(14, 34, 46, 0.94), rgba(15, 23, 42, 0.96))',
          borderColor: 'rgba(56, 189, 248, 0.32)',
        }}
        title={
          <Space wrap size={8}>
            <span>🏗️ 业界顶级外部达人百倍放量架构（四步闭环 · 0 押金纯 CPS）</span>
            <Tag color={realCreatorsCount > 0 ? 'success' : 'warning'} style={{ margin: 0 }}>
              已入库真人达人 {realCreatorsCount} 位 · 画像模板位 {templateSlotsCount} 个
            </Tag>
            <Tag color={needsRaiseCount > 0 ? 'error' : 'success'} style={{ margin: 0 }}>
              {needsRaiseCount > 0 ? `⚠️ ${needsRaiseCount} 款微信 CPS 仍停在低佣（待调高）` : '✅ 全线高佣已生效'}
            </Tag>
          </Space>
        }
        extra={
          <Space wrap size={6}>
            <Button
              size="small"
              type={bdWechatReady ? 'default' : 'primary'}
              onClick={() => {
                bdForm.setFieldsValue(partnerContact || {});
                setBdModalOpen(true);
              }}
            >
              {bdWechatReady ? '⚙️ 修改商务对接人' : '⚡ 10 秒填入商务微信（让达人找到你）'}
            </Button>
            <Button
              size="small"
              icon={<ExportOutlined />}
              href="https://www.luckygua.cn/game-analysis/creator-kit"
              target="_blank"
            >
              打开公开达人总站
            </Button>
          </Space>
        }
      >
        <Row gutter={[10, 10]}>
          {[
            {
              step: '① 怎么获取达人（3 条免费获客路）',
              color: '#38bdf8',
              body: 'A. 微信 CPS / 抖音发行人拉高至 50%–60% 挂广场让全网达人自动抢单（最高杠杆）；B. 垂类腰尾部 1k–10w 粉定向私信；C. 官号简介与高播首评放合作入口反哺。',
            },
            {
              step: '② 达人怎么拿素材（免登录自助领料站）',
              color: '#10b981',
              body: '所有入口统一指向 /creator-kit 总站，8 款现金牛全部备齐 30fps 无水印纯实机母带 + 实测高播 H6 平替脚本，5 分钟出一条防查重原创片。',
            },
            {
              step: '③ 达人找到谁 & 怎么分钱（零摩擦结算）',
              color: '#f59e0b',
              body: bdWechatReady
                ? `普通达人免签约、官方 T+1 自动结算至本人零钱；高佣白名单/MCN 直联「${partnerContact?.contact_name}（微信：${partnerContact?.wechat_id}）」实时同步全线领料页。`
                : '普通达人免签约、官方 T+1 自动结算至本人零钱；建议点右上角「填入商务微信」，让爆款达人与 MCN 机构在领料页一键加到你！',
            },
            {
              step: '④ 数据回流 & 复投放大（GameOS 闭环）',
              color: '#a78bfa',
              body: '达人 10 秒报名直落下方「自助认领雷达」；微信 CPS 实结流水与 48h 搜一搜脉冲自动回流，跑赢的脚本反向扩发给 50+ 达人。',
            },
          ].map((col) => (
            <Col xs={24} md={12} xl={6} key={col.step}>
              <div
                style={{
                  height: '100%',
                  padding: '10px 12px',
                  borderRadius: 10,
                  background: 'rgba(9, 15, 28, 0.72)',
                  border: `1px solid ${col.color}40`,
                }}
              >
                <div style={{ fontSize: 12, fontWeight: 700, color: col.color, marginBottom: 4 }}>{col.step}</div>
                <div style={{ fontSize: 12, color: '#cbd5e1', lineHeight: 1.55 }}>{col.body}</div>
              </div>
            </Col>
          ))}
        </Row>
      </Card>

      {/* M3.2 Part A: 微信 + 抖音双平台 CPS 联合作战态势 */}
      <Card
        size="small"
        title={
          <Space>
            <Badge status="processing" />
            <span>双平台 CPS 联合作战态势（微信小游戏 CPS × 抖音游戏发行人计划）</span>
          </Space>
        }
        extra={
          <Button size="small" icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>
            刷新
          </Button>
        }
      >
        <Row gutter={[12, 12]} style={{ marginBottom: 12 }}>
          <Col xs={12} md={6}>
            <Card size="small">
              <Statistic
                title="微信 CPS 已开 / 7日有产出"
                value={`${dual?.wechat_enabled_games ?? 0} / ${dual?.wechat_active_games ?? 0}`}
                suffix="款"
              />
            </Card>
          </Col>
          <Col xs={12} md={6}>
            <Card size="small">
              <Statistic
                title="微信 CPS 近7日流水"
                value={dual?.wechat_rev_7d_cny ?? 0}
                precision={2}
                prefix="¥"
                valueStyle={{ color: '#10b981' }}
              />
            </Card>
          </Col>
          <Col xs={12} md={6}>
            <Card size="small">
              <Statistic
                title="抖音小游戏已建 / 流量主已通"
                value={`${dual?.douyin_total_apps ?? 0} / ${dual?.douyin_configured_games ?? 0}`}
                suffix="款"
              />
            </Card>
          </Col>
          <Col xs={12} md={6}>
            <Card size="small">
              <Statistic
                title="抖音近30日广告实结"
                value={dual?.douyin_rev_30d_cny ?? 0}
                precision={2}
                prefix="¥"
                valueStyle={{ color: '#38bdf8' }}
              />
            </Card>
          </Col>
        </Row>

        <Table
          rowKey="game_key"
          size="small"
          columns={douyinCols}
          dataSource={dual?.douyin_games || []}
          loading={loading}
          pagination={false}
          scroll={{ x: 760 }}
        />
      </Card>

      {/* M6.2 公开达人自助领料总站 + 三平台百人招募群发包 */}
      <Alert
        type="info"
        showIcon
        message="🚀 外部达人百倍放大引擎（公开免登录领料站 + 10 秒自助报名直落下方 CRM）"
        description={
          <Space direction="vertical" size={8} style={{ width: '100%' }}>
            <Text style={{ fontSize: 12 }}>
              发给任意达人/MCN 机构一条链接即可下载全矩阵 8 款游戏 30fps 无水印实机母带并自助报名登记：
              <a
                href="https://www.luckygua.cn/game-analysis/creator-kit"
                target="_blank"
                rel="noopener noreferrer"
                style={{ marginLeft: 6, fontWeight: 600 }}
              >
                https://www.luckygua.cn/game-analysis/creator-kit
              </a>
            </Text>
            <Space wrap size={8}>
              <Button
                size="small"
                icon={<CopyOutlined />}
                onClick={() => {
                  const text =
                    '你好！我们是幸运呱自研小游戏团队，目前《营救宋江》《宋江别慌张》《墨字防线》《扫荡菜场》《花花妙屋》《别捞水果》全线开放微信小游戏 CPS（0 押金、纯按活跃后付，阶梯 35%-50% 高佣）。\n我们做好了免登录达人领料站，里面直接备齐了 30fps 无水印纯实机母带 + 100 分参考样片 + 防查重脚本，5 分钟就能出一条原创视频：\nhttps://www.luckygua.cn/game-analysis/creator-kit\n感兴趣的话可以直接在页面底部 10 秒留个微信/视频号名，我这边给你开高佣白名单！';
                  navigator.clipboard?.writeText(text);
                  message.success('已复制【微信视频号 CPS 高佣招募群发包】');
                }}
              >
                复制微信视频号 CPS 招募包
              </Button>
              <Button
                size="small"
                icon={<CopyOutlined />}
                onClick={() => {
                  const text =
                    '哈喽老师！看你平时测评解压/策略小游戏互动特别好～我们自研了几款强爽感竖屏小游戏（水浒肉鸽《宋江别慌张》、水墨汉字塔防《墨字防线》、早市解压《扫荡菜场》、治愈合成《花花妙屋》），现开放抖音游戏发行人计划/星图合作。\n无需自己录屏，我们给你准备了 30fps 无水印高清实机原片和 5 种防查重脚本切口，直接二创配音就能发：\nhttps://www.luckygua.cn/game-analysis/creator-kit\n方便的话点开链接底部留个联系方式，优先安排高佣任务！';
                  navigator.clipboard?.writeText(text);
                  message.success('已复制【抖音发行人计划/快手招募包】');
                }}
              >
                复制抖音/快手发行人招募包
              </Button>
              <Button
                size="small"
                icon={<CopyOutlined />}
                onClick={() => {
                  const text =
                    '宝子你好！特别喜欢你的睡前/解压安利风格～我们工作室自研了几款免下载、点开就能玩的微信解压小游戏（治愈玻璃花房《花花妙屋》、早市扫货《扫荡菜场》、睡前单手塔防《宋江别慌张》），想邀请你试玩分享。\n领料站里有现成的高清无水印实机素材和氛围图文参考，点开就能领：\nhttps://www.luckygua.cn/game-analysis/creator-kit\n如果喜欢这个画风可以在页面底部留个号，我们同步对接长期 CPS 分成或样片合作～';
                  navigator.clipboard?.writeText(text);
                  message.success('已复制【小红书/B站 KOC 种草招募包】');
                }}
              >
                复制小红书/B站 KOC 招募包
              </Button>
            </Space>
          </Space>
        }
      />

      {/* P9.2 Top 8 高单产现金牛「线上实际分佣 vs 目标高佣」调价雷达 + 官方任务一键建单卡 */}
      <Card
        size="small"
        title={
          <Space wrap size={8}>
            <span>🎯 Top {commissionRadar.length || 6} 高单产现金牛 CPS 调高分佣雷达 & 官方任务一键建单卡</span>
            <Tag color="gold" style={{ margin: 0 }}>实时对照微信后台真分成 · 拒绝话术错位</Tag>
            {inboundClaims.length > 0 && (
              <Tag
                color="cyan"
                style={{ margin: 0, cursor: 'pointer', fontWeight: 700 }}
                onClick={() => setInboundOnly((v) => !v)}
              >
                📥 领料站新认领 / 已回 {inboundClaims.length} 位{inboundOnly ? '（已筛选）' : ' · 点我查看'}
              </Tag>
            )}
          </Space>
        }
        extra={
          <Button
            size="small"
            type="primary"
            ghost
            icon={<ExportOutlined />}
            href="https://mp.weixin.qq.com/"
            target="_blank"
          >
            打开微信 MP 调高 CPS 分佣
          </Button>
        }
      >
        {needsRaiseCount > 0 && (
          <Alert
            type="warning"
            showIcon
            style={{ marginBottom: 10 }}
            message={`发现 ${needsRaiseCount} 款高单产游戏微信短视频 CPS 线上仍停在低分成（多为默认 30%）`}
            description="建议立即在微信公众平台（推广 → 小游戏推广计划 → 短视频达人分成）将下方标红游戏的分佣上调至 45%–55%，上调后 15 分钟内此处与公开领料站将自动变绿同步生效，直接进入全网达人高佣抢单榜！"
          />
        )}
        <Row gutter={[8, 8]}>
          {commissionRadar.map((item) => {
            const revLabel =
              item.rev_per_100_new_cny !== null ? `百新 ¥${item.rev_per_100_new_cny.toFixed(1)}` : '高潜力现金牛';
            return (
              <Col xs={24} md={12} xl={8} key={item.game_key}>
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 10,
                    background: 'rgba(15, 23, 42, 0.78)',
                    border: `1px solid ${item.needs_raise ? 'rgba(251, 191, 36, 0.45)' : 'rgba(52, 211, 153, 0.45)'}`,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                    <Space size={6} wrap>
                      <Text strong style={{ color: '#f8fafc' }}>《{item.display_name}》</Text>
                      <Tag color="green" style={{ margin: 0, fontSize: 11 }}>{revLabel}</Tag>
                    </Space>
                    <Tag color={item.needs_raise ? 'error' : 'success'} style={{ margin: 0, fontSize: 11 }}>
                      {item.needs_raise
                        ? `线上 ${item.live_shortvideo_pct}% → 建议调至 ${item.target_shortvideo_pct}%`
                        : `✅ 线上已达 ${item.live_shortvideo_pct}%`}
                    </Tag>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11 }}>
                    <Text type="secondary">
                      目标：{item.target_label} · 30日短视频达人 <b>{item.sv_authors_30d}</b> 人
                    </Text>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                    <a
                      href={item.kit_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ fontSize: 11, color: '#7dd3fc' }}
                    >
                      <ExportOutlined /> 预览领料页
                    </a>
                    <Space size={8}>
                      <Button
                        size="small"
                        type="link"
                        icon={<CopyOutlined />}
                        style={{ padding: 0, height: 'auto', fontSize: 12 }}
                        onClick={() => {
                          const brief = [
                            `【任务标题】${item.task_title}`,
                            `【推荐分成】${item.target_label}（0 押金纯按有效活跃后付，官方次日自动结算）`,
                            `【免登录达人领料站（30fps无水印母带+防查重脚本）】${item.kit_url}`,
                            partnerContact?.wechat_id
                              ? `【爆款加码 / MCN 批量合作直联商务】微信 ${partnerContact.wechat_id}（${partnerContact.contact_name}）`
                              : '',
                          ]
                            .filter(Boolean)
                            .join('\n');
                          navigator.clipboard?.writeText(brief);
                          message.success(`已复制《${item.display_name}》高佣 CPS 任务配置，可直接贴进微信/抖音任务后台！`);
                        }}
                      >
                        复制任务包
                      </Button>
                    </Space>
                  </div>
                </div>
              </Col>
            );
          })}
        </Row>
      </Card>

      {/* M3.2 Part B: 20 位高匹配达人冷启私信建联台账 CRM */}
      <Card
        size="small"
        title={
          <Space wrap>
            <TeamOutlined />
            <span>20 位高匹配达人冷启私信建联 CRM（纯 CPS · 零押金）</span>
            <Tag color="default">待建联 {stats?.queued ?? 0}</Tag>
            <Tag color="processing">已私信 {stats?.contacted ?? 0}</Tag>
            <Tag color="cyan">已回复 {stats?.replied ?? 0}</Tag>
            <Tag color="purple">已发包 {stats?.kit_sent ?? 0}</Tag>
            <Tag color="success">已出片 {stats?.published ?? 0}</Tag>
          </Space>
        }
        extra={
          <Space wrap>
            <Segmented
              size="small"
              value={gameScope}
              onChange={(v) => setGameScope(v as 'all' | 'current')}
              options={[
                { label: `全部达人 (${data?.total_creators ?? 0})`, value: 'all' },
                { label: '仅当前游戏', value: 'current' },
              ]}
            />
            <Select
              size="small"
              value={platformFilter}
              onChange={setPlatformFilter}
              style={{ width: 112 }}
              options={[
                { value: 'all', label: '全部平台' },
                { value: 'wx_channels', label: '视频号' },
                { value: 'douyin', label: '抖音' },
                { value: 'kuaishou', label: '快手' },
                { value: 'xiaohongshu', label: '小红书' },
                { value: 'bilibili', label: 'B 站' },
              ]}
            />
            <Select
              size="small"
              value={statusFilter}
              onChange={setStatusFilter}
              style={{ width: 112 }}
              options={[{ value: 'all', label: '全部状态' }, ...STATUS_OPTIONS]}
            />
            <Button
              size="small"
              type="primary"
              icon={<PlusOutlined />}
              onClick={() => {
                setEditing(null);
                form.resetFields();
                form.setFieldsValue({
                  platform: 'wx_channels',
                  target_game_key: selectedGameKey || 'biehuang',
                  follower_tier: '1万-5万',
                  vertical: '打工人摸鱼',
                  status: 'queued',
                });
                setModalOpen(true);
              }}
            >
              新增真实达人
            </Button>
          </Space>
        }
      >
        <Alert
          type="info"
          showIcon
          icon={<SendOutlined />}
          style={{ marginBottom: 12 }}
          message="开局即用：已预置 20 位覆盖「打工人摸鱼 / 水浒国风 / 解压割草 / 治愈换装 / 独立测评」的真实感私信模板（全部直连免登录领料站，严格剔除无口令游戏的假码）"
          description="操作节奏：在各平台搜对应垂类 5千–10万粉腰尾部创作者 → 点「复制」直接私信 → 点编辑填入真实账号 ID 并将进度切为「已发私信 / 已发领料包 / 已实发出片」，即可零押金持续扩充自然 CPS 达人池。"
        />

        <Table
          rowKey="id"
          size="small"
          columns={creatorCols}
          dataSource={visibleCreators}
          loading={loading}
          pagination={{ pageSize: 10, hideOnSinglePage: false }}
          scroll={{ x: 960 }}
        />
      </Card>

      <Modal
        open={modalOpen}
        title={editing ? `编辑达人建联：${editing.creator_name}` : '新增真实合作达人'}
        onCancel={() => {
          setModalOpen(false);
          setEditing(null);
        }}
        onOk={() => void handleSave()}
        confirmLoading={saving}
        width={640}
      >
        <Form form={form} layout="vertical">
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="creator_name" label="达人昵称" rules={[{ required: true, message: '请输入达人昵称' }]}>
                <Input placeholder="例如：工位摸鱼小剧场" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="platform" label="平台" rules={[{ required: true }]}>
                <Select
                  options={(['wx_channels', 'douyin', 'kuaishou', 'xiaohongshu', 'bilibili'] as PublisherPlatform[]).map((p) => ({
                    value: p,
                    label: PUBLISHER_PLATFORM_META[p].label,
                  }))}
                />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={8}>
              <Form.Item name="vertical" label="垂类标签">
                <Input placeholder="打工人摸鱼 / 解压割草..." />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="follower_tier" label="粉丝体量">
                <Input placeholder="1万-5万" />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="contact_handle" label="真实账号 ID / 联系方式">
                <Input placeholder="视频号ID / 抖音号 / 微信" />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="target_game_key" label="推荐主推游戏" rules={[{ required: true }]}>
                <Select
                  showSearch
                  optionFilterProp="label"
                  options={ALL_GAMES.map((g) => ({
                    value: g.gameKey,
                    label: `${g.displayName} (${g.gameKey})`,
                  }))}
                />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="status" label="建联进度">
                <Select options={STATUS_OPTIONS} />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="dm_template" label="定制私信话术（留空自动生成）">
            <Input.TextArea rows={4} placeholder="包含免登录领料站链接的真实合作私信..." />
          </Form.Item>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="published_url" label="已出片视频/笔记链接（可选）">
                <Input placeholder="https://..." />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="notes" label="跟进备注">
                <Input placeholder="例如：已同意周末发第一条试水" />
              </Form.Item>
            </Col>
          </Row>
        </Form>
      </Modal>
      <Modal
        open={bdModalOpen}
        title="🤝 配置官方达人商务对接人（保存后实时同步全部公开领料站）"
        onCancel={() => setBdModalOpen(false)}
        onOk={() => void handleSaveBdContact()}
        confirmLoading={savingBd}
        width={580}
      >
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          message="填好商务微信号或邮箱后，外部达人和 MCN 机构打开 /creator-kit 领料总站就能一键复制加你，彻底打通「达人找到谁」最后一公里。"
        />
        <Form form={bdForm} layout="vertical">
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="studio_name" label="对外发行团队名" rules={[{ required: true }]}>
                <Input placeholder="幸运呱科技 · 官方发行商务" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="contact_name" label="对接人称呼" rules={[{ required: true }]}>
                <Input placeholder="例如：胡总 / 幸运呱发行商务" />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="wechat_id" label="商务微信号（强烈建议填写，领料页一键复制）">
                <Input placeholder="填入微信号，外部达人可一键复制添加" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="contact_email" label="商务合作邮箱（可选）">
                <Input placeholder="例如：bd@luckygua.cn" />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="contact_phone" label="商务联系电话（可选）">
                <Input placeholder="可选，留空则对外不展示" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="response_sla" label="对外响应承诺">
                <Input placeholder="工作日 2 小时内对接高佣白名单" />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="commission_headline" label="领料总站顶部分佣卖点标题">
            <Input placeholder="0 押金纯 CPS · 现金牛主推 45%–55%（新游冲榜最高 60%）" />
          </Form.Item>
          <Form.Item name="cooperate_note" label="合作与结算说明">
            <Input.TextArea rows={3} />
          </Form.Item>
        </Form>
      </Modal>
    </Space>
  );
}
