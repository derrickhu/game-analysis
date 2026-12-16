import {
  BranchesOutlined,
  CheckCircleOutlined,
  ExportOutlined,
  RocketOutlined,
  SendOutlined,
  TeamOutlined,
} from '@ant-design/icons';
import {
  Alert,
  Button,
  Card,
  Col,
  Descriptions,
  Divider,
  Drawer,
  Form,
  Input,
  Modal,
  Row,
  Select,
  Space,
  Switch,
  Tag,
  Typography,
  type FormInstance,
} from 'antd';
import { ALL_GAMES } from '../../../shared/games';
import {
  CREATIVE_ASSET_ROLE_META,
  CREATIVE_NEXT_ACTION_META,
  type CreativeHubAssetItem,
} from '../../../shared/creative-hub';
import {
  PUBLISHER_PLATFORM_META,
  PUBLISHER_PLATFORM_ORDER,
  type CreatorOutreachRecord,
  type CreativeStatus,
} from '../../../shared/publishing';

const { Paragraph, Text } = Typography;

function isVideoUrl(url: string): boolean {
  return /\.(mp4|webm|mov)(\?.*)?$/i.test(url);
}

interface Props {
  detailAsset: CreativeHubAssetItem | null;
  assetsByKey: Map<string, CreativeHubAssetItem>;
  onCloseDetail: () => void;
  onSelectDetail: (asset: CreativeHubAssetItem) => void;
  onUpdateStatus: (asset: CreativeHubAssetItem, status: CreativeStatus) => void;
  onToggleCreatorKit: (asset: CreativeHubAssetItem, checked: boolean) => void;
  onDispatchOfficial: (asset: CreativeHubAssetItem) => void;
  onDispatchUa: (asset: CreativeHubAssetItem) => void;
  onOpenEvolve: (asset: CreativeHubAssetItem) => void;
  onOpenBindCreators: (asset: CreativeHubAssetItem) => void;
  upsertModalOpen: boolean;
  editingAsset: CreativeHubAssetItem | null;
  upsertForm: FormInstance;
  onCloseUpsert: () => void;
  onSubmitUpsert: () => Promise<void>;
  evolveParent: CreativeHubAssetItem | null;
  evolveForm: FormInstance;
  onCloseEvolve: () => void;
  onSubmitEvolve: () => Promise<void>;
  bindCreatorsAsset: CreativeHubAssetItem | null;
  outreachCreators: CreatorOutreachRecord[];
  loadingCreators: boolean;
  bindForm: FormInstance;
  onCloseBindCreators: () => void;
  onSubmitBindCreators: () => Promise<void>;
}

export function CreativeAssetModals({
  detailAsset,
  assetsByKey,
  onCloseDetail,
  onSelectDetail,
  onUpdateStatus,
  onToggleCreatorKit,
  onDispatchOfficial,
  onDispatchUa,
  onOpenEvolve,
  onOpenBindCreators,
  upsertModalOpen,
  editingAsset,
  upsertForm,
  onCloseUpsert,
  onSubmitUpsert,
  evolveParent,
  evolveForm,
  onCloseEvolve,
  onSubmitEvolve,
  bindCreatorsAsset,
  outreachCreators,
  loadingCreators,
  bindForm,
  onCloseBindCreators,
  onSubmitBindCreators,
}: Props) {
  const parentObj = detailAsset?.parent_creative_id
    ? assetsByKey.get(`${detailAsset.game_key}::${detailAsset.parent_creative_id}`)
    : undefined;

  return (
    <>
      {/* 360° 素材血统与三轨实绩抽屉 */}
      <Drawer
        open={Boolean(detailAsset)}
        onClose={onCloseDetail}
        width={680}
        title={
          detailAsset ? (
            <Space wrap>
              <span>🧱 {detailAsset.title || detailAsset.creative_id}</span>
              <Tag color={CREATIVE_ASSET_ROLE_META[detailAsset.asset_role].color}>
                {CREATIVE_ASSET_ROLE_META[detailAsset.asset_role].label}
              </Tag>
              <Tag color="geekblue">{detailAsset.version_tag}</Tag>
            </Space>
          ) : (
            '素材 360° 档案'
          )
        }
      >
        {detailAsset && (
          <Space direction="vertical" size={14} style={{ width: '100%' }}>
            <Alert
              type="info"
              showIcon
              message={`资产综合分 ${detailAsset.asset_score}/100 · 三轨覆盖 ${detailAsset.coverage_tracks}/3 · 建议：${CREATIVE_NEXT_ACTION_META[detailAsset.next_action].label}`}
              description={detailAsset.next_action_reason}
            />

            {/* 预览区 */}
            {detailAsset.preview_url && (
              <div
                style={{
                  borderRadius: 10,
                  overflow: 'hidden',
                  background: '#020617',
                  border: '1px solid rgba(148, 163, 184, 0.2)',
                  textAlign: 'center',
                }}
              >
                {isVideoUrl(detailAsset.preview_url) ? (
                  <video
                    src={detailAsset.preview_url}
                    poster={detailAsset.cover_url || undefined}
                    controls
                    preload="metadata"
                    style={{ maxHeight: 340, maxWidth: '100%', display: 'block', margin: '0 auto' }}
                  />
                ) : (
                  <img
                    src={detailAsset.preview_url}
                    alt={detailAsset.title}
                    style={{ maxHeight: 320, maxWidth: '100%', objectFit: 'contain' }}
                  />
                )}
              </div>
            )}

            {/* 一键跨三轨调度 + 演化 */}
            <Space wrap>
              <Button
                type="primary"
                icon={<SendOutlined />}
                disabled={!detailAsset.preview_url}
                onClick={() => onDispatchOfficial(detailAsset)}
              >
                一键铺官号 5 端
              </Button>
              <Button
                icon={<TeamOutlined />}
                onClick={() => onOpenBindCreators(detailAsset)}
              >
                推给达人 & 领料站
              </Button>
              <Button
                icon={<RocketOutlined />}
                onClick={() => onDispatchUa(detailAsset)}
              >
                送入 AI 投放草稿
              </Button>
              <Button
                type="primary"
                ghost
                icon={<BranchesOutlined />}
                onClick={() => onOpenEvolve(detailAsset)}
              >
                派生 V+1 演化变体
              </Button>
              {detailAsset.status !== 'winning' && (
                <Button
                  icon={<CheckCircleOutlined />}
                  onClick={() => onUpdateStatus(detailAsset, 'winning')}
                >
                  标为赢家基因
                </Button>
              )}
            </Space>

            {/* 血统谱系链 */}
            <Card size="small" title="🧬 血统演化谱系（Parent → Current → Children）">
              <Space direction="vertical" size={8} style={{ width: '100%' }}>
                <div>
                  <Text type="secondary">上一代母片：</Text>
                  {detailAsset.parent_creative_id ? (
                    parentObj ? (
                      <Button
                        type="link"
                        size="small"
                        onClick={() => onSelectDetail(parentObj)}
                      >
                        {parentObj.title} ({parentObj.creative_id} · {parentObj.version_tag})
                      </Button>
                    ) : (
                      <Tag color="purple">{detailAsset.parent_creative_id}</Tag>
                    )
                  ) : (
                    <Text type="secondary">初代原始母片（无上游父素材）</Text>
                  )}
                </div>
                {detailAsset.evolution_note && (
                  <Paragraph style={{ margin: 0, fontSize: 12 }}>
                    <Text type="secondary">演化改动说明：</Text>
                    {detailAsset.evolution_note}
                  </Paragraph>
                )}
                <div>
                  <Text type="secondary">下游已派生子变体：</Text>
                  {detailAsset.children_creative_ids.length > 0 ? (
                    <Space size={6} wrap style={{ marginTop: 4 }}>
                      {detailAsset.children_creative_ids.map((cid) => {
                        const child = assetsByKey.get(`${detailAsset.game_key}::${cid}`);
                        return (
                          <Tag
                            key={cid}
                            color="geekblue"
                            style={{ cursor: child ? 'pointer' : 'default' }}
                            onClick={() => child && onSelectDetail(child)}
                          >
                            ↳ {child ? `${child.version_tag} · ${child.title}` : cid}
                          </Tag>
                        );
                      })}
                    </Space>
                  ) : (
                    <Text type="secondary">暂无子变体（可点击「派生 V+1 演化变体」换前 3 秒钩子继续赛马）</Text>
                  )}
                </div>
              </Space>
            </Card>

            {/* 三轨实绩对照卡 */}
            <Row gutter={[10, 10]}>
              <Col span={8}>
                <Card size="small" title="🎬 轨① 官号矩阵">
                  <Space size={4} wrap style={{ marginBottom: 6 }}>
                    {PUBLISHER_PLATFORM_ORDER.map((p) => (
                      <Tag
                        key={p}
                        color={detailAsset.official.published_platforms.includes(p) ? 'success' : 'default'}
                        style={{ margin: 0, fontSize: 10 }}
                      >
                        {PUBLISHER_PLATFORM_META[p].shortLabel.slice(0, 2)}
                      </Tag>
                    ))}
                  </Space>
                  <div style={{ fontSize: 12 }}>
                    总播 <b>{detailAsset.official.total_plays.toLocaleString()}</b>
                  </div>
                  <div style={{ fontSize: 11, color: '#94a3b8' }}>
                    赞 {detailAsset.official.total_likes} · 评 {detailAsset.official.total_comments} · 转 {detailAsset.official.total_shares}
                  </div>
                </Card>
              </Col>
              <Col span={8}>
                <Card size="small" title="🤝 轨② 达人/CPS">
                  <Space align="center" style={{ marginBottom: 6 }}>
                    <Switch
                      size="small"
                      checked={detailAsset.creator.in_creator_kit}
                      onChange={(c) => onToggleCreatorKit(detailAsset, c)}
                    />
                    <Text style={{ fontSize: 11 }}>
                      {detailAsset.creator.in_creator_kit ? '领料站已上架' : '未上架'}
                    </Text>
                  </Space>
                  <div style={{ fontSize: 12 }}>
                    绑定达人 <b>{detailAsset.creator.linked_creators_count}</b> 位
                  </div>
                  <Button
                    type="link"
                    size="small"
                    icon={<ExportOutlined />}
                    href={`https://www.luckygua.cn/game-analysis/creator-kit/${encodeURIComponent(detailAsset.game_key)}`}
                    target="_blank"
                    style={{ padding: 0, fontSize: 11 }}
                  >
                    查看公开领料站
                  </Button>
                </Card>
              </Col>
              <Col span={8}>
                <Card size="small" title="🎯 轨③ AI 投放">
                  <div style={{ fontSize: 12 }}>
                    关联计划 <b>{detailAsset.ua.campaign_count}</b>（在投 {detailAsset.ua.active_campaign_count}）
                  </div>
                  <div style={{ fontSize: 12 }}>
                    消耗 <b>¥{detailAsset.ua.total_spend_cny.toFixed(2)}</b>
                  </div>
                  <div style={{ fontSize: 11, color: '#94a3b8' }}>
                    D1 ROAS {detailAsset.ua.roas_d1 !== null ? `${(detailAsset.ua.roas_d1 * 100).toFixed(1)}%` : '—'}
                  </div>
                </Card>
              </Col>
            </Row>

            {detailAsset.creator.linked_creators.length > 0 && (
              <Card size="small" title={`已关联达人 (${detailAsset.creator.linked_creators.length})`}>
                <Space size={6} wrap>
                  {detailAsset.creator.linked_creators.map((c) => (
                    <Tag key={c.id} color="gold">
                      {c.creator_name} · {PUBLISHER_PLATFORM_META[c.platform]?.shortLabel || c.platform} ({c.status})
                    </Tag>
                  ))}
                </Space>
              </Card>
            )}

            {detailAsset.ua.campaign_names.length > 0 && (
              <Card size="small" title={`已绑定 AI 投放计划 (${detailAsset.ua.campaign_names.length})`}>
                <Space size={6} wrap>
                  {detailAsset.ua.campaign_names.map((name, i) => (
                    <Tag key={`${name}_${i}`} color="blue">
                      {name}
                    </Tag>
                  ))}
                </Space>
              </Card>
            )}

            <Divider style={{ margin: '6px 0' }} />
            <Descriptions size="small" column={2} bordered>
              <Descriptions.Item label="Creative ID">{detailAsset.creative_id}</Descriptions.Item>
              <Descriptions.Item label="游戏">{detailAsset.display_name}</Descriptions.Item>
              <Descriptions.Item label="钩子类型">{detailAsset.hook_type || '—'}</Descriptions.Item>
              <Descriptions.Item label="视觉风格">{detailAsset.visual_style || '—'}</Descriptions.Item>
              <Descriptions.Item label="核心卖点">{detailAsset.core_mechanic_tag || '—'}</Descriptions.Item>
              <Descriptions.Item label="无水印干净素材">{detailAsset.watermark_free ? '是' : '否'}</Descriptions.Item>
              <Descriptions.Item label="脚本文案" span={2}>
                {detailAsset.script_summary || '—'}
              </Descriptions.Item>
            </Descriptions>
          </Space>
        )}
      </Drawer>

      {/* 新建 / 编辑母库素材弹窗 */}
      <Modal
        open={upsertModalOpen}
        title={editingAsset ? `编辑母库素材 · ${editingAsset.creative_id}` : '🧱 入库新基础素材（统一驱动官号/达人/投放）'}
        onCancel={onCloseUpsert}
        onOk={() => void onSubmitUpsert()}
        width={640}
        destroyOnClose
      >
        <Form form={upsertForm} layout="vertical" size="small">
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="game_key" label="所属游戏" rules={[{ required: true }]}>
                <Select
                  showSearch
                  optionFilterProp="label"
                  disabled={Boolean(editingAsset)}
                  options={ALL_GAMES.map((g) => ({ value: g.gameKey, label: `${g.displayName} (${g.gameKey})` }))}
                />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="creative_id" label="唯一 Creative ID（全三轨主键）" rules={[{ required: true }]}>
                <Input disabled={Boolean(editingAsset)} placeholder="如 petTower_v11_01_boss_hook" />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={14}>
              <Form.Item name="title" label="素材标题" rules={[{ required: true }]}>
                <Input placeholder="一眼看懂核心钩子与玩法的标题" />
              </Form.Item>
            </Col>
            <Col span={5}>
              <Form.Item name="asset_role" label="资产分层">
                <Select
                  options={Object.entries(CREATIVE_ASSET_ROLE_META).map(([k, v]) => ({
                    value: k,
                    label: v.shortLabel,
                  }))}
                />
              </Form.Item>
            </Col>
            <Col span={5}>
              <Form.Item name="version_tag" label="版本标签">
                <Input placeholder="V11 / RAW" />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={8}>
              <Form.Item name="format" label="介质格式">
                <Select
                  options={[
                    { value: 'video_9x16', label: '竖屏视频 9:16' },
                    { value: 'video_16x9', label: '横屏视频 16:9' },
                    { value: 'image_card', label: '图文/卡片' },
                    { value: 'playable', label: '可玩广告' },
                    { value: 'kol_script', label: '达人脚本' },
                  ]}
                />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="hook_type" label="前 3 秒钩子基因">
                <Input placeholder="如 boss_comedy / gameplay_replace" />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="parent_creative_id" label="上游母片 ID（血统）">
                <Input placeholder="可选，记录演化自哪支母片" />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="preview_url" label="成片 / 图片 COS 直链 URL">
            <Input placeholder="https://...mp4 或 .jpg" />
          </Form.Item>
          <Form.Item name="cover_url" label="封面图直链（可选）">
            <Input placeholder="https://...jpg" />
          </Form.Item>
          <Form.Item name="script_summary" label="脚本摘要 / 核心卖点">
            <Input.TextArea rows={2} placeholder="描述前 3 秒钩子、中段实机爽点与结尾行动引导" />
          </Form.Item>
          <Form.Item name="evolution_note" label="演化改动备注（可选）">
            <Input placeholder="如：保留 V10 实机清屏，前 3 秒改为老板查岗反转" />
          </Form.Item>
          <Row gutter={12}>
            <Col span={6}>
              <Form.Item name="watermark_free" label="无水印干净素材" valuePropName="checked">
                <Switch />
              </Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item name="distribute_official" label="允许官号分发" valuePropName="checked">
                <Switch />
              </Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item name="distribute_creator_kit" label="上架达人领料站" valuePropName="checked">
                <Switch />
              </Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item name="distribute_paid_ua" label="入 AI 投放备选池" valuePropName="checked">
                <Switch />
              </Form.Item>
            </Col>
          </Row>
        </Form>
      </Modal>

      {/* 🧬 一键派生下一代演化变体弹窗 */}
      <Modal
        open={Boolean(evolveParent)}
        title={evolveParent ? `🧬 从「${evolveParent.creative_id}」派生下一代演化变体` : '派生演化变体'}
        onCancel={onCloseEvolve}
        onOk={() => void onSubmitEvolve()}
        okText="生成子变体并建立血统"
        width={580}
        destroyOnClose
      >
        {evolveParent && (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Alert
              type="info"
              showIcon
              message={`母片：${evolveParent.title}（${evolveParent.version_tag} · 官号 ${evolveParent.official.total_plays.toLocaleString()} 播）`}
              description="系统将自动升级版本号（如 V10→V11）、绑定 parent_creative_id 血统并继承核心卖点，方便新旧版本同台赛马。"
            />
            <Form form={evolveForm} layout="vertical" size="small">
              <Form.Item name="title" label="新一代变体标题" rules={[{ required: true }]}>
                <Input />
              </Form.Item>
              <Row gutter={12}>
                <Col span={12}>
                  <Form.Item name="hook_type" label="新前 3 秒钩子类型" rules={[{ required: true }]}>
                    <Input placeholder="如 fail_reversal / boss_comedy / challenge_1pct" />
                  </Form.Item>
                </Col>
                <Col span={12}>
                  <Form.Item name="new_creative_id" label="自定义子 ID（留空自动生成）">
                    <Input placeholder="留空自动按 V+1 规则生成" />
                  </Form.Item>
                </Col>
              </Row>
              <Form.Item name="evolution_note" label="本轮演化改了什么（记入血统档案）" rules={[{ required: true }]}>
                <Input.TextArea rows={2} />
              </Form.Item>
              <Form.Item name="preview_url" label="新成片直链（默认先继承母片，出新片后可替换）">
                <Input />
              </Form.Item>
              <Row gutter={12}>
                <Col span={8}>
                  <Form.Item name="distribute_official" label="铺官号测试" valuePropName="checked">
                    <Switch />
                  </Form.Item>
                </Col>
                <Col span={8}>
                  <Form.Item name="distribute_creator_kit" label="同步达人领料站" valuePropName="checked">
                    <Switch />
                  </Form.Item>
                </Col>
                <Col span={8}>
                  <Form.Item name="distribute_paid_ua" label="进入 AI 投放池" valuePropName="checked">
                    <Switch />
                  </Form.Item>
                </Col>
              </Row>
            </Form>
          </Space>
        )}
      </Modal>

      {/* 🤝 绑定达人建联弹窗 */}
      <Modal
        open={Boolean(bindCreatorsAsset)}
        title={bindCreatorsAsset ? `🤝 将「${bindCreatorsAsset.title}」推送给达人` : '推送给达人'}
        onCancel={onCloseBindCreators}
        onOk={() => void onSubmitBindCreators()}
        okText="确认绑定"
        width={540}
        destroyOnClose
      >
        {bindCreatorsAsset && (
          <Form form={bindForm} layout="vertical" size="small">
            <Form.Item
              name="creator_ids"
              label="选择要定向推荐该素材的达人 / MCN"
              rules={[{ required: true, message: '请至少选择 1 位达人' }]}
            >
              <Select
                mode="multiple"
                loading={loadingCreators}
                showSearch
                optionFilterProp="label"
                placeholder="搜索达人昵称或平台"
                options={outreachCreators.map((c) => ({
                  value: c.id,
                  label: `${c.creator_name} · ${PUBLISHER_PLATFORM_META[c.platform]?.shortLabel || c.platform} (${c.follower_tier || `${c.follower_count}粉`} · 目标:${c.target_display_name})`,
                }))}
              />
            </Form.Item>
            <Form.Item
              name="also_open_creator_kit"
              label="同时在公开达人领料站上架该素材（方便达人点链接直接下载）"
              valuePropName="checked"
            >
              <Switch />
            </Form.Item>
          </Form>
        )}
      </Modal>
    </>
  );
}
