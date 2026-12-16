/**
 * 右侧单平台审核/编辑抽屉（实时回流表现 + 媒体预览 + 顶级发行文案工坊与反AI味体检）。
 */
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Col,
  Collapse,
  DatePicker,
  Drawer,
  Empty,
  Form,
  Input,
  Modal,
  Popconfirm,
  Row,
  Segmented,
  Select,
  Space,
  Spin,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import {
  CheckCircleOutlined,
  ClockCircleOutlined,
  CopyOutlined,
  DeleteOutlined,
  ExclamationCircleOutlined,
  ExportOutlined,
  EyeOutlined,
  LinkOutlined,
  PictureOutlined,
  PlayCircleOutlined,
  PlusOutlined,
  QrcodeOutlined,
  ReloadOutlined,
  RocketOutlined,
  RollbackOutlined,
  SaveOutlined,
  StopOutlined,
  SyncOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import {
  evaluateChannelSessionHealth,
  type ChannelSessionHealth,
} from '../../../shared/channel-session-health';
import { ALL_GAMES } from '../../../shared/games';
import {
  COPY_ANGLE_OPTIONS,
  lintPublishingCopy,
  type CopyAngle,
} from '../../../shared/publishing-copy-lint';
import { evaluateContentUaSuitability } from '../../../shared/publishing-executive-summary';
import {
  PUBLISHER_PLATFORM_META,
  PUBLISHER_PLATFORM_ORDER,
  type PublisherPlatform,
  type WxChannelsJobStatus,
  type WxChannelsPublishMode,
} from '../../../shared/publishing';
import {
  JOB_STATUS_META,
  PLATFORM_TITLE_LIMIT,
  TIER_BADGE,
  fmtMetricCount,
  fmtMetricPct,
} from './helpers';
import type { PublishingChannelsController } from './usePublishingChannels';


const { Text, Paragraph } = Typography;

export function ChannelReviewDrawer({ ctx }: { ctx: PublishingChannelsController }) {
  const {
    overview,
    loading,
    busyKey,
    editsById,
    setDrawerJobId,
    copyAngle,
    setCopyAngle,
    copyRationaleById,
    rewritingJobId,
    savingDraftJobId,
    setActiveModalJobId,
    drawerJob,
    drawerJobPerf,
    handleTriggerAccountAction,
    handleAiRewriteJob,
    handleSaveDraft,
    handleReviewJob,
    handleDeleteJob,
    handleRepublishMissingJob,
    updateEdit,
    copyText,
  } = ctx;

  return (
    <>
      {/* 右侧单平台清爽审核/编辑抽屉（点击任意平台格子弹出） */}
      <Drawer
        open={drawerJob !== null}
        onClose={() => setDrawerJobId(null)}
        width={580}
        title={
          drawerJob && (
            <Space wrap>
              <Tag color={PUBLISHER_PLATFORM_META[(drawerJob.platform || 'wx_channels') as PublisherPlatform]?.tagColor}>
                {PUBLISHER_PLATFORM_META[(drawerJob.platform || 'wx_channels') as PublisherPlatform]?.label}
              </Tag>
              <span>发片单 #{drawerJob.id}</span>
              <Tag color={(JOB_STATUS_META[drawerJob.status] || JOB_STATUS_META.pending_review).color}>
                {(JOB_STATUS_META[drawerJob.status] || JOB_STATUS_META.pending_review).label}
              </Tag>
            </Space>
          )
        }
      >
        {drawerJob && (() => {
          const plat = (drawerJob.platform || 'wx_channels') as PublisherPlatform;
          const edit = editsById[drawerJob.id];
          const isEditable = ['pending_review', 'failed', 'rejected', 'cancelled'].includes(drawerJob.status);
          const busy = busyKey === `review_${drawerJob.id}`;
          const titleCfg = PLATFORM_TITLE_LIMIT[plat];
          const curTitle = edit?.short_title ?? drawerJob.short_title;
          const curDesc = edit?.description ?? drawerJob.description;
          const curTags = (edit?.tagsText ?? drawerJob.tags.join(' '))
            .split(/[\s,，#]+/)
            .map((s) => s.trim())
            .filter(Boolean);
          const curPinned = edit?.pinned_comment ?? drawerJob.pinned_comment ?? '';
          const liveLint = lintPublishingCopy(plat, {
            short_title: curTitle,
            description: curDesc,
            tags: curTags,
            pinned_comment: curPinned,
          });
          const lintColor =
            liveLint.grade === 'S'
              ? '#34d399'
              : liveLint.grade === 'A'
                ? '#38bdf8'
                : liveLint.grade === 'B'
                  ? '#fbbf24'
                  : '#f87171';

          return (
            <Space direction="vertical" size={14} style={{ width: '100%' }}>
              {drawerJob.step_text && (
                <Alert
                  type={
                    drawerJob.status === 'succeeded'
                      ? 'success'
                      : drawerJob.status === 'failed'
                        ? 'error'
                        : 'info'
                  }
                  showIcon
                  message={drawerJob.step_text}
                  description={drawerJob.error_message || undefined}
                />
              )}

              {/* 📊 本篇在当前平台的实时回流表现面板 */}
              {(drawerJob.status === 'succeeded' || drawerJobPerf?.has_metrics) && (
                <div
                  style={{
                    padding: '12px 14px',
                    borderRadius: 12,
                    background: 'linear-gradient(150deg, rgba(16, 26, 50, 0.96), rgba(10, 16, 32, 0.98))',
                    border: `1px solid ${
                      drawerJobPerf?.visibility_warning
                        ? 'rgba(251, 191, 36, 0.55)'
                        : 'rgba(56, 189, 248, 0.34)'
                    }`,
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      marginBottom: 10,
                      flexWrap: 'wrap',
                      gap: 6,
                    }}
                  >
                    <span style={{ fontSize: 13, fontWeight: 800, color: '#f8fafc' }}>
                      📊 本篇在【{PUBLISHER_PLATFORM_META[plat].label}】实时表现
                    </span>
                    <Space size={6}>
                      {drawerJobPerf?.has_metrics && (
                        <Tag color="cyan" style={{ margin: 0, fontSize: 11 }}>
                          {drawerJobPerf.matched_post?.status_label || '已发布'}
                        </Tag>
                      )}
                      <Button
                        size="small"
                        icon={<SyncOutlined />}
                        disabled={!overview?.runner_online}
                        onClick={() => void handleTriggerAccountAction(plat, 'sync_account')}
                      >
                        立即刷新
                      </Button>
                    </Space>
                  </div>

                  {drawerJobPerf?.missing_on_platform ? (
                    <Alert
                      type="error"
                      showIcon
                      style={{ marginBottom: 10 }}
                      message={`⚠️ ${PUBLISHER_PLATFORM_META[plat].shortLabel}后台作品库未查到此视频`}
                      description={`任务 #${drawerJob.id} 虽曾记录为完成，但随后多次同步${PUBLISHER_PLATFORM_META[plat].label}官方作品列表均未发现该视频（疑似提交时登录失效/被风控拦截或已被删除）。可直接点击右侧按钮一键重发。`}
                      action={
                        <Button
                          size="small"
                          type="primary"
                          danger
                          icon={<RocketOutlined />}
                          loading={busyKey === `republish_${drawerJob.id}`}
                          disabled={!overview?.runner_online}
                          onClick={() => void handleRepublishMissingJob(drawerJob)}
                        >
                          一键重发
                        </Button>
                      }
                    />
                  ) : drawerJobPerf?.visibility_warning ? (
                    <Alert
                      type="warning"
                      showIcon
                      style={{ marginBottom: 10 }}
                      message={`可见性受限：${drawerJobPerf.visibility_warning}`}
                      description={`该作品在${PUBLISHER_PLATFORM_META[plat].shortLabel}侧处于受限/私密状态，不会进入公域推荐流，请前往官方创作者后台检查权限或修改重发。`}
                    />
                  ) : null}

                  {drawerJobPerf?.has_metrics ? (
                    <>
                      <Row gutter={[8, 8]}>
                        {[
                          { label: plat === 'xiaohongshu' ? '阅读' : '播放', value: drawerJobPerf.plays, color: '#f8fafc' },
                          { label: '点赞', value: drawerJobPerf.likes, color: '#fb7185' },
                          { label: '评论', value: drawerJobPerf.comments, color: '#38bdf8' },
                          { label: '收藏', value: drawerJobPerf.favs, color: '#fbbf24' },
                          { label: '转发', value: drawerJobPerf.shares, color: '#34d399' },
                        ].map((item) => (
                          <Col flex="1 0 18%" key={item.label}>
                            <div
                              style={{
                                padding: '8px 6px',
                                borderRadius: 8,
                                background: 'rgba(15, 23, 42, 0.8)',
                                border: '1px solid rgba(148, 163, 184, 0.14)',
                                textAlign: 'center',
                              }}
                            >
                              <div style={{ fontSize: 10, color: '#94a3b8' }}>{item.label}</div>
                              <div style={{ fontSize: 16, fontWeight: 800, color: item.color, marginTop: 2 }}>
                                {fmtMetricCount(item.value)}
                              </div>
                            </div>
                          </Col>
                        ))}
                      </Row>

                      <div
                        style={{
                          marginTop: 10,
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          flexWrap: 'wrap',
                          gap: 8,
                          fontSize: 12,
                          color: '#cbd5e1',
                        }}
                      >
                        <Space wrap size={12}>
                          <span>
                            综合互动率 <strong style={{ color: '#38bdf8' }}>{fmtMetricPct(drawerJobPerf.engagement_rate)}</strong>
                          </span>
                          <span>
                            传播率(藏+转) <strong style={{ color: '#a855f7' }}>{fmtMetricPct(drawerJobPerf.viral_rate)}</strong>
                          </span>
                          <span>
                            口令进游{' '}
                            <strong style={{ color: drawerJobPerf.attributed_users > 0 ? '#34d399' : '#94a3b8' }}>
                              {drawerJobPerf.attributed_users > 0 ? `+${drawerJobPerf.attributed_users} 人` : '0 人'}
                            </strong>
                          </span>
                        </Space>
                        {drawerJobPerf.matched_post?.create_time ? (
                          <span style={{ fontSize: 11, color: '#64748b' }}>
                            发布于 {dayjs(drawerJobPerf.matched_post.create_time).format('MM-DD HH:mm')}
                          </span>
                        ) : null}
                      </div>
                    </>
                  ) : (
                    <Text style={{ fontSize: 12, color: '#94a3b8' }}>
                      ⏳ 本篇刚完成发布，后台执行器每 10 分钟自动从{PUBLISHER_PLATFORM_META[plat].label}回流单篇播放与互动数据；也可以点右上角「立即刷新」马上拉取。
                    </Text>
                  )}
                </div>
              )}

              {/* 媒体预览 */}
              {drawerJob.media_type === 'images' && (drawerJob.image_urls?.length || 0) > 0 ? (
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(4, 1fr)',
                    gap: 8,
                    background: '#050814',
                    padding: 8,
                    borderRadius: 10,
                  }}
                >
                  {drawerJob.image_urls.slice(0, 4).map((u, idx) => (
                    <a key={idx} href={u} target="_blank" rel="noreferrer">
                      <img
                        src={u}
                        alt={`图${idx + 1}`}
                        style={{ width: '100%', aspectRatio: '3 / 4', objectFit: 'cover', borderRadius: 6, display: 'block' }}
                      />
                    </a>
                  ))}
                </div>
              ) : drawerJob.video_url ? (
                <div style={{ background: '#050814', borderRadius: 10, overflow: 'hidden', textAlign: 'center' }}>
                  <video
                    controls
                    playsInline
                    preload="metadata"
                    poster={drawerJob.cover_url || undefined}
                    src={drawerJob.video_url}
                    style={{ maxHeight: 260, maxWidth: '100%' }}
                  />
                </div>
              ) : null}

              {/* ✨ 世界顶级发行文案工坊 + 实时反AI味/反硬广/反串台体检 */}
              <div
                style={{
                  padding: '12px 14px',
                  borderRadius: 12,
                  background: 'linear-gradient(145deg, rgba(24, 34, 62, 0.92), rgba(13, 20, 38, 0.96))',
                  border: `1px solid ${liveLint.grade === 'S' ? 'rgba(52, 211, 153, 0.38)' : 'rgba(251, 191, 36, 0.45)'}`,
                }}
              >
                <Space direction="vertical" size={8} style={{ width: '100%' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                    <Space size={8}>
                      <span style={{ fontWeight: 700, fontSize: 13, color: '#f8fafc' }}>
                        文案合规检查
                      </span>
                      <span
                        style={{
                          fontSize: 12,
                          fontWeight: 800,
                          color: lintColor,
                          padding: '1px 8px',
                          borderRadius: 999,
                          background: 'rgba(15, 23, 42, 0.85)',
                          border: `1px solid ${lintColor}66`,
                        }}
                      >
                        {liveLint.grade} 级 · {liveLint.score} 分
                      </span>
                    </Space>
                    {isEditable && (
                      <Space size={6} wrap>
                        <Select
                          size="small"
                          value={copyAngle}
                          onChange={(v) => setCopyAngle(v)}
                          style={{ width: 148 }}
                          options={COPY_ANGLE_OPTIONS.map((o) => ({
                            value: o.value,
                            label: o.shortLabel,
                          }))}
                        />
                        <Button
                          size="small"
                          type="primary"
                          icon={<ThunderboltOutlined />}
                          loading={rewritingJobId === drawerJob.id}
                          onClick={() => void handleAiRewriteJob(drawerJob, copyAngle, false)}
                        >
                          AI 顶配重写
                        </Button>
                      </Space>
                    )}
                  </div>
                  {liveLint.issues.length === 0 ? (
                    <Text style={{ fontSize: 12, color: '#86efac' }}>
                      文案格式与发布规范检查通过
                    </Text>
                  ) : (
                    <Space direction="vertical" size={4} style={{ width: '100%' }}>
                      {liveLint.issues.map((iss, idx) => (
                        <Text
                          key={idx}
                          style={{
                            fontSize: 12,
                            color: iss.severity === 'error' ? '#fca5a5' : '#fde68a',
                            display: 'block',
                          }}
                        >
                          {iss.severity === 'error' ? '🚫' : '⚠️'} 命中「{iss.match}」：{iss.reason}
                        </Text>
                      ))}
                    </Space>
                  )}
                  {copyRationaleById[drawerJob.id] && (
                    <Text style={{ fontSize: 11, color: '#94a3b8' }}>
                      💡 {copyRationaleById[drawerJob.id]}
                    </Text>
                  )}
                </Space>
              </div>

              <div>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  {titleCfg.label}（当前 {curTitle.length} 字）
                </Text>
                <Input
                  value={curTitle}
                  disabled={!isEditable}
                  maxLength={titleCfg.max + 10}
                  onChange={(e) => updateEdit(drawerJob.id, { short_title: e.target.value })}
                />
              </div>

              <div>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  {drawerJob.media_type === 'images' ? '图文正文描述' : '视频描述正文'}（当前 {curDesc.length} 字 · 正文只说人话，口令放首评）
                </Text>
                <Input.TextArea
                  rows={4}
                  value={curDesc}
                  disabled={!isEditable}
                  onChange={(e) => updateEdit(drawerJob.id, { description: e.target.value })}
                />
              </div>

              <div>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  #话题标签（空格分隔）
                </Text>
                <Input
                  value={edit?.tagsText ?? drawerJob.tags.join(' ')}
                  disabled={!isEditable}
                  onChange={(e) => updateEdit(drawerJob.id, { tagsText: e.target.value })}
                />
              </div>

              {plat === 'wx_channels' && (
                <Card size="small" style={{ background: 'rgba(15, 23, 42, 0.55)', borderColor: 'rgba(34, 197, 94, 0.3)' }}>
                  <Space direction="vertical" size={8} style={{ width: '100%' }}>
                    <div>
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        视频号自动挂载小游戏名称（留空则不挂载）
                      </Text>
                      <Input
                        prefix={<LinkOutlined />}
                        value={edit?.mount_minigame_name ?? drawerJob.mount_minigame_name}
                        disabled={!isEditable}
                        onChange={(e) => updateEdit(drawerJob.id, { mount_minigame_name: e.target.value })}
                      />
                    </div>
                    <Space wrap>
                      <Checkbox
                        checked={edit?.require_minigame_mount ?? drawerJob.require_minigame_mount}
                        disabled={!isEditable}
                        onChange={(e) => updateEdit(drawerJob.id, { require_minigame_mount: e.target.checked })}
                      >
                        未挂上小游戏时强拦截报错
                      </Checkbox>
                      <Checkbox
                        checked={edit?.declare_original ?? drawerJob.declare_original}
                        disabled={!isEditable}
                        onChange={(e) => updateEdit(drawerJob.id, { declare_original: e.target.checked })}
                      >
                        勾选「声明原创」
                      </Checkbox>
                    </Space>
                  </Space>
                </Card>
              )}

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    📌 置顶口令首评（口令与微信搜入口统一收在这里，不污染正文自然流）
                  </Text>
                  {curPinned && (
                    <Button
                      size="small"
                      type="link"
                      icon={<CopyOutlined />}
                      onClick={() => void copyText(curPinned, '置顶口令首评')}
                    >
                      复制
                    </Button>
                  )}
                </div>
                <Input.TextArea
                  rows={2}
                  value={curPinned}
                  disabled={!isEditable}
                  onChange={(e) => updateEdit(drawerJob.id, { pinned_comment: e.target.value })}
                  placeholder="示例：微信搜《宋江别慌张》即点即玩，左上角头像 → 口令兑换输【XXX】领开局补给。"
                />
              </div>

              {isEditable && (() => {
                const effectiveMode: WxChannelsPublishMode =
                  (edit?.publish_mode ?? drawerJob.publish_mode) === 'schedule' ? 'schedule' : 'publish_now';
                return (
                <Space direction="vertical" size={10} style={{ width: '100%' }}>
                  <Space style={{ width: '100%' }} wrap>
                    <Button
                      type="primary"
                      size="large"
                      icon={<RocketOutlined />}
                      loading={busy}
                      disabled={!overview?.runner_online}
                      onClick={() =>
                        void handleReviewJob(drawerJob, drawerJob.status === 'failed' ? 'retry' : 'approve')
                      }
                    >
                      {drawerJob.status === 'failed'
                        ? `🔁 重试 · 立即发${PUBLISHER_PLATFORM_META[plat].shortLabel}`
                        : effectiveMode === 'schedule'
                          ? '🕒 确认定时自动发表'
                          : `🚀 立即自动发表到${PUBLISHER_PLATFORM_META[plat].shortLabel}`}
                    </Button>
                    <Button
                      icon={<SaveOutlined />}
                      loading={savingDraftJobId === drawerJob.id}
                      onClick={() => void handleSaveDraft(drawerJob)}
                    >
                      仅保存修改
                    </Button>
                    {drawerJob.status === 'pending_review' && (
                      <Button danger icon={<RollbackOutlined />} onClick={() => void handleReviewJob(drawerJob, 'reject')}>
                        退回重做
                      </Button>
                    )}
                    <Popconfirm
                      title={`确认删除发片单 #${drawerJob.id}？`}
                      description="仅删除当前平台的这条任务记录，不影响该母片在其他平台的任务。"
                      okText="确认删除"
                      cancelText="取消"
                      okButtonProps={{ danger: true }}
                      onConfirm={() => void handleDeleteJob(drawerJob)}
                    >
                      <Button
                        danger
                        icon={<DeleteOutlined />}
                        loading={busyKey === `delete_job_${drawerJob.id}`}
                      >
                        删除此任务
                      </Button>
                    </Popconfirm>
                  </Space>
                  <Segmented
                    block
                    size="small"
                    value={effectiveMode}
                    onChange={(v) => updateEdit(drawerJob.id, { publish_mode: v as WxChannelsPublishMode })}
                    options={[
                      { label: '🚀 立即自动发表（默认）', value: 'publish_now' },
                      { label: '🕒 定时发表', value: 'schedule' },
                    ]}
                  />
                  {effectiveMode === 'schedule' && (
                    <DatePicker
                      showTime={{ format: 'HH:mm' }}
                      format="YYYY-MM-DD HH:mm"
                      style={{ width: '100%' }}
                      value={
                        (edit?.scheduled_at || drawerJob.scheduled_at)
                          ? dayjs(edit?.scheduled_at || drawerJob.scheduled_at)
                          : null
                      }
                      onChange={(d: Dayjs | null) =>
                        updateEdit(drawerJob.id, { scheduled_at: d ? d.format('YYYY-MM-DD HH:mm') : '' })
                      }
                    />
                  )}
                </Space>
                );
              })()}

              {drawerJob.status === 'succeeded' && (
                <Space wrap>
                  <Button type="primary" icon={<EyeOutlined />} onClick={() => setActiveModalJobId(drawerJob.id)}>
                    查看后台回执截图
                  </Button>
                  <Popconfirm
                    title={`确认强行在【${PUBLISHER_PLATFORM_META[plat].shortLabel}】重新发一版？`}
                    description="本片在该平台已有「已发表」记录，系统防重保护默认禁止重复发布。仅在官方后台被删稿/下架或明确想二次发布时确认。"
                    okText="确认强制重发"
                    cancelText="取消"
                    okButtonProps={{ danger: true }}
                    onConfirm={() =>
                      void handleReviewJob(drawerJob, 'retry', {
                        forceRepublish: true,
                        reviewNote: '[FORCE_REPUBLISH] 抽屉人工二次确认重新发一版',
                      })
                    }
                  >
                    <Button disabled={!overview?.runner_online} loading={busyKey === `review_${drawerJob.id}`}>
                      重新发一版
                    </Button>
                  </Popconfirm>
                  <Popconfirm
                    title={`删除发片单 #${drawerJob.id} 记录？`}
                    description="仅删除 GameOS 系统中的这条发片记录，不会撤回平台后台已发布作品。"
                    okText="确认删除"
                    cancelText="取消"
                    okButtonProps={{ danger: true }}
                    onConfirm={() => void handleDeleteJob(drawerJob)}
                  >
                    <Button
                      danger
                      icon={<DeleteOutlined />}
                      loading={busyKey === `delete_job_${drawerJob.id}`}
                    >
                      删除记录
                    </Button>
                  </Popconfirm>
                </Space>
              )}

              {drawerJob.status === 'queued' && (
                <Space wrap>
                  <Button type="primary" icon={<EyeOutlined />} onClick={() => setActiveModalJobId(drawerJob.id)}>
                    查看排队实况
                  </Button>
                  <Popconfirm
                    title={`取消并删除排队任务 #${drawerJob.id}？`}
                    description="删除后本机 Runner 将不会认领该任务。"
                    okText="确认删除"
                    cancelText="取消"
                    okButtonProps={{ danger: true }}
                    onConfirm={() => void handleDeleteJob(drawerJob)}
                  >
                    <Button
                      danger
                      icon={<DeleteOutlined />}
                      loading={busyKey === `delete_job_${drawerJob.id}`}
                    >
                      删除排队任务
                    </Button>
                  </Popconfirm>
                </Space>
              )}
            </Space>
          );
        })()}
      </Drawer>
    </>
  );
}
