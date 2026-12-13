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

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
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

      {/* M8.2 Top 6 高单产现金牛官方 CPS 任务一键建单卡 + 自助认领雷达 */}
      <Card
        size="small"
        title={
          <Space wrap size={8}>
            <span>🎯 Top 6 高单产现金牛官方 CPS / 发行人任务一键建单卡</span>
            <Tag color="gold" style={{ margin: 0 }}>按 14d 百新产值排序 · 0 押金纯分成</Tag>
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
      >
        <Row gutter={[8, 8]}>
          {[
            {
              key: 'songjiang',
              name: '营救宋江',
              revTag: '百新 ¥32+ (#1 印钞机)',
              pct: '45%-55% 短视频 / 35% 服务商',
              taskTitle: '【45%-55%高变现王牌】水墨汉字×麻将听牌塔防《营救宋江》附30fps无水印母带与B站60s参考',
            },
            {
              key: 'dresssort',
              name: '一裙又一裙',
              revTag: '百新 ¥22+ (#2 女性高单产)',
              pct: '45%-55% 纯CPS',
              taskTitle: '【45%-55%强迫症治愈爆款】高定衣帽间整理换装《一裙又一裙》小红书/视频号女性向高转化',
            },
            {
              key: 'petTower',
              name: '灵宠消消塔',
              revTag: '百新 ¥19+ (#3 转珠平替)',
              pct: '45%-55% 微信+抖音双端',
              taskTitle: '【45%-55%经典转珠平替】7×6自由转珠国风灵宠爬塔《灵宠消消塔》老转珠党高完播高留存',
            },
            {
              key: 'huahua',
              name: '花花妙屋',
              revTag: '百新 ¥18+ (#4 治愈花房)',
              pct: '45%-55% 微信+抖音双端',
              taskTitle: '【45%-55%治愈模拟高单产】手绘阳光玻璃花房《花花妙屋》附30fps实机+小红书4图参考',
            },
            {
              key: 'biehuang',
              name: '宋江别慌张',
              revTag: '百新 ¥15+ (全司最大盘)',
              pct: '50%-60% 冲榜高佣',
              taskTitle: '【50%-60%冲榜高佣】Q萌手办水浒二合清屏《宋江别慌张》附10套防查重脚本+真福利口令',
            },
            {
              key: 'blackrosa',
              name: '墨字防线',
              revTag: '百新 ¥13+ (高eCPM割草)',
              pct: '45%-55% 纯CPS',
              taskTitle: '【45%-55%高eCPM割草】汉字当炮弹守城《墨字防线》附30fps清屏母带与60s机制拆解',
            },
          ].map((item) => (
            <Col xs={24} md={12} xl={8} key={item.key}>
              <div
                style={{
                  padding: '8px 10px',
                  borderRadius: 8,
                  background: 'rgba(15, 23, 42, 0.72)',
                  border: '1px solid rgba(148, 163, 184, 0.22)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                  <Space size={6}>
                    <Text strong style={{ color: '#f8fafc' }}>《{item.name}》</Text>
                    <Tag color="green" style={{ margin: 0, fontSize: 11 }}>{item.revTag}</Tag>
                  </Space>
                  <Button
                    size="small"
                    type="link"
                    icon={<CopyOutlined />}
                    style={{ padding: 0, height: 'auto' }}
                    onClick={() => {
                      const brief = [
                        `【任务标题】${item.taskTitle}`,
                        `【建议分成】${item.pct}（0 押金纯按有效活跃后付）`,
                        `【免登录达人领料站（30fps无水印母带+防查重脚本）】https://www.luckygua.cn/game-analysis/creator-kit/${item.key}`,
                      ].join('\n');
                      navigator.clipboard?.writeText(brief);
                      message.success(`已复制《${item.name}》官方 CPS 任务配置，可直接贴进微信/抖音任务后台！`);
                    }}
                  >
                    复制任务包
                  </Button>
                </div>
                <Text type="secondary" style={{ fontSize: 11 }}>{item.pct}</Text>
              </div>
            </Col>
          ))}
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
    </Space>
  );
}
