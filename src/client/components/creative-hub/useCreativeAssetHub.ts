import { useCallback, useEffect, useMemo, useState } from 'react';
import { Form, message } from 'antd';
import type {
  CreativeAssetRole,
  CreativeHubAssetItem,
  CreativeHubOverviewResponse,
} from '../../../shared/creative-hub';
import type { CreatorOutreachRecord, CreativeStatus } from '../../../shared/publishing';
import type { UaPlatform } from '../../../shared/ua-ad-center';
import { fetchJson } from '../../fetchJson';

export interface UseCreativeAssetHubOptions {
  initialGameKey?: string;
  windowDays: number;
  onRefreshParent?: () => void;
}

export function useCreativeAssetHub({
  initialGameKey,
  windowDays,
  onRefreshParent,
}: UseCreativeAssetHubOptions) {
  const [overview, setOverview] = useState<CreativeHubOverviewResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const [filterGame, setFilterGame] = useState<string>(initialGameKey || 'all');
  const [filterTrack, setFilterTrack] = useState<'all' | 'gap' | 'official' | 'creator' | 'ua'>('all');
  const [filterRole, setFilterRole] = useState<'all' | CreativeAssetRole>('all');
  const [filterStatus, setFilterStatus] = useState<'all' | CreativeStatus>('all');
  const [searchText, setSearchText] = useState('');

  const [detailAsset, setDetailAsset] = useState<CreativeHubAssetItem | null>(null);
  const [upsertModalOpen, setUpsertModalOpen] = useState(false);
  const [editingAsset, setEditingAsset] = useState<CreativeHubAssetItem | null>(null);
  const [evolveParent, setEvolveParent] = useState<CreativeHubAssetItem | null>(null);
  const [bindCreatorsAsset, setBindCreatorsAsset] = useState<CreativeHubAssetItem | null>(null);
  const [outreachCreators, setOutreachCreators] = useState<CreatorOutreachRecord[]>([]);
  const [loadingCreators, setLoadingCreators] = useState(false);

  const [upsertForm] = Form.useForm();
  const [evolveForm] = Form.useForm();
  const [bindForm] = Form.useForm();

  const loadOverview = useCallback(
    async (opts?: { autoSync?: boolean }) => {
      setLoading(true);
      try {
        const params = new URLSearchParams({ days: String(windowDays || 30) });
        if (filterGame && filterGame !== 'all') params.set('game_key', filterGame);
        if (filterTrack !== 'all') params.set('track', filterTrack);
        if (filterRole !== 'all') params.set('asset_role', filterRole);
        if (filterStatus !== 'all') params.set('status', filterStatus);
        if (searchText.trim()) params.set('search', searchText.trim());
        if (opts?.autoSync) params.set('auto_sync', '1');
        const res = await fetchJson<CreativeHubOverviewResponse>(
          `/api/publishing/creative-hub/overview?${params.toString()}`,
        );
        setOverview(res);
        setDetailAsset((prev) =>
          prev
            ? res.assets.find(
                (a) => a.game_key === prev.game_key && a.creative_id === prev.creative_id,
              ) || null
            : null,
        );
      } catch (err) {
        message.error(err instanceof Error ? err.message : '加载素材母库失败');
      } finally {
        setLoading(false);
      }
    },
    [windowDays, filterGame, filterTrack, filterRole, filterStatus, searchText],
  );

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const assetsByKey = useMemo(() => {
    const map = new Map<string, CreativeHubAssetItem>();
    for (const a of overview?.assets || []) {
      map.set(`${a.game_key}::${a.creative_id}`, a);
    }
    return map;
  }, [overview]);

  const handleSyncFromTracks = useCallback(async () => {
    setSyncing(true);
    try {
      const res = await fetchJson<{
        ok: boolean;
        backfilled_from_official: number;
        synced_ua_flags: number;
        error?: string;
      }>('/api/publishing/creative-hub/sync-from-channels', { method: 'POST' });
      if (!res.ok) throw new Error(res.error || '同步失败');
      message.success(
        `母库自愈同步完成：从官号回补 ${res.backfilled_from_official} 支母片，对齐投放标记 ${res.synced_ua_flags} 条`,
      );
      await loadOverview();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '同步失败');
    } finally {
      setSyncing(false);
    }
  }, [loadOverview]);

  const handleToggleTrack = useCallback(
    async (
      asset: CreativeHubAssetItem,
      patch: {
        distribute_official?: boolean;
        distribute_creator_kit?: boolean;
        distribute_paid_ua?: boolean;
      },
    ) => {
      const key = `${asset.game_key}::${asset.creative_id}`;
      setBusyKey(key);
      try {
        const res = await fetchJson<{ ok: boolean; error?: string }>(
          '/api/publishing/creative-hub/toggle-tracks',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              game_key: asset.game_key,
              creative_id: asset.creative_id,
              ...patch,
            }),
          },
        );
        if (!res.ok) throw new Error(res.error || '更新分发资格失败');
        if (patch.distribute_creator_kit !== undefined) {
          message.success(
            patch.distribute_creator_kit
              ? `已实时上架「${asset.display_name}」公开达人领料站（全网达人立即可领）`
              : `已从公开达人领料站下架「${asset.creative_id}」`,
          );
        } else {
          message.success('已更新素材三轨分发开关');
        }
        await loadOverview();
      } catch (err) {
        message.error(err instanceof Error ? err.message : '更新失败');
      } finally {
        setBusyKey(null);
      }
    },
    [loadOverview],
  );

  const handleDispatchOfficial = useCallback(
    async (asset: CreativeHubAssetItem) => {
      if (!asset.preview_url) {
        message.warning('该素材缺少可访问的成片/图文直链，无法一键铺官号');
        return;
      }
      const key = `${asset.game_key}::${asset.creative_id}`;
      setBusyKey(key);
      try {
        const res = await fetchJson<{ ok: boolean; summary_text?: string; error?: string }>(
          '/api/publishing/channels/pieces/publish-all',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              game_key: asset.game_key,
              creative_id: asset.creative_id,
              media_type: asset.format === 'image_card' ? 'images' : 'video',
              video_url: asset.format === 'image_card' ? undefined : asset.preview_url,
              image_urls: asset.format === 'image_card' ? [asset.preview_url] : undefined,
              cover_url: asset.cover_url || undefined,
              title: asset.title,
              summary: asset.script_summary,
              actor: '素材母库一键铺5端',
            }),
          },
        );
        if (!res.ok) throw new Error(res.error || '派发官号矩阵失败');
        message.success(res.summary_text || `已将「${asset.creative_id}」派发至官号五平台`);
        await loadOverview();
        onRefreshParent?.();
      } catch (err) {
        message.error(err instanceof Error ? err.message : '派发官号失败');
      } finally {
        setBusyKey(null);
      }
    },
    [loadOverview, onRefreshParent],
  );

  const handleDispatchUa = useCallback(
    async (asset: CreativeHubAssetItem, platform?: UaPlatform) => {
      const key = `${asset.game_key}::${asset.creative_id}`;
      setBusyKey(key);
      try {
        const res = await fetchJson<{
          ok: boolean;
          campaign?: { campaign_name: string; daily_budget_cny: number };
          error?: string;
        }>('/api/publishing/creative-hub/dispatch-ua', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            game_key: asset.game_key,
            creative_id: asset.creative_id,
            platform,
          }),
        });
        if (!res.ok) throw new Error(res.error || '创建投放草稿失败');
        message.success(
          `已创建 Draft-Only 投放测款草稿「${res.campaign?.campaign_name || asset.creative_id}」（日预算 ¥${res.campaign?.daily_budget_cny ?? 100}，待人工审批启动）`,
        );
        await loadOverview();
        onRefreshParent?.();
      } catch (err) {
        message.error(err instanceof Error ? err.message : '送入 AI 投放中心失败');
      } finally {
        setBusyKey(null);
      }
    },
    [loadOverview, onRefreshParent],
  );

  const handleUpdateStatus = useCallback(
    async (asset: CreativeHubAssetItem, status: CreativeStatus) => {
      const key = `${asset.game_key}::${asset.creative_id}`;
      setBusyKey(key);
      try {
        const res = await fetchJson<{ ok: boolean; error?: string }>('/api/publishing/creatives', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            game_key: asset.game_key,
            creative_id: asset.creative_id,
            status,
          }),
        });
        if (!res.ok) throw new Error(res.error || '更新状态失败');
        message.success(`已将「${asset.creative_id}」标记为 ${status}`);
        await loadOverview();
      } catch (err) {
        message.error(err instanceof Error ? err.message : '状态更新失败');
      } finally {
        setBusyKey(null);
      }
    },
    [loadOverview],
  );

  const openCreateModal = useCallback(() => {
    setEditingAsset(null);
    upsertForm.resetFields();
    upsertForm.setFieldsValue({
      game_key: filterGame !== 'all' ? filterGame : 'biehuang',
      format: 'video_9x16',
      asset_role: 'finished_master',
      status: 'fresh',
      distribute_official: true,
      distribute_creator_kit: false,
      distribute_paid_ua: false,
      watermark_free: false,
    });
    setUpsertModalOpen(true);
  }, [filterGame, upsertForm]);

  const openEditModal = useCallback(
    (asset: CreativeHubAssetItem) => {
      setEditingAsset(asset);
      upsertForm.setFieldsValue({
        game_key: asset.game_key,
        creative_id: asset.creative_id,
        title: asset.title,
        format: asset.format,
        asset_role: asset.asset_role,
        version_tag: asset.version_tag,
        parent_creative_id: asset.parent_creative_id,
        hook_type: asset.hook_type,
        visual_style: asset.visual_style,
        core_mechanic_tag: asset.core_mechanic_tag,
        preview_url: asset.preview_url,
        cover_url: asset.cover_url,
        script_summary: asset.script_summary,
        evolution_note: asset.evolution_note,
        status: asset.status,
        watermark_free: asset.watermark_free,
        distribute_official: asset.official.enabled,
        distribute_creator_kit: asset.creator.in_creator_kit,
        distribute_paid_ua: asset.ua.enabled,
      });
      setUpsertModalOpen(true);
    },
    [upsertForm],
  );

  const submitUpsertModal = useCallback(async () => {
    const vals = await upsertForm.validateFields();
    const res = await fetchJson<{ ok: boolean; error?: string }>('/api/publishing/creatives', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(vals),
    });
    if (!res.ok) throw new Error(res.error || '保存素材失败');
    message.success(editingAsset ? '母库素材已更新' : '新素材已入库，可直接分发至官号/达人/投放');
    setUpsertModalOpen(false);
    await loadOverview();
    onRefreshParent?.();
  }, [upsertForm, editingAsset, loadOverview, onRefreshParent]);

  const openEvolveModal = useCallback(
    (parent: CreativeHubAssetItem) => {
      setEvolveParent(parent);
      evolveForm.resetFields();
      evolveForm.setFieldsValue({
        hook_type: parent.hook_type || 'boss_comedy_hook',
        title: `${parent.title}（新一代钩子演化版）`,
        evolution_note: `保留 ${parent.creative_id} 核心实机高转化段，前 3 秒替换为强反差新钩子做赛马测试`,
        preview_url: parent.preview_url,
        distribute_official: true,
        distribute_creator_kit: parent.creator.in_creator_kit,
        distribute_paid_ua: false,
      });
    },
    [evolveForm],
  );

  const submitEvolveModal = useCallback(async () => {
    if (!evolveParent) return;
    const vals = await evolveForm.validateFields();
    const res = await fetchJson<{ ok: boolean; creative?: { creative_id: string; version_tag?: string }; error?: string }>(
      '/api/publishing/creative-hub/evolve',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          game_key: evolveParent.game_key,
          parent_creative_id: evolveParent.creative_id,
          ...vals,
        }),
      },
    );
    if (!res.ok) throw new Error(res.error || '派生演化变体失败');
    message.success(
      `已派生子变体「${res.creative?.creative_id}」（${res.creative?.version_tag || 'V+1'}），已自动建立父子血统谱系`,
    );
    setEvolveParent(null);
    await loadOverview();
  }, [evolveParent, evolveForm, loadOverview]);

  const openBindCreatorsModal = useCallback(
    async (asset: CreativeHubAssetItem) => {
      setBindCreatorsAsset(asset);
      bindForm.resetFields();
      bindForm.setFieldsValue({
        creator_ids: asset.creator.linked_creators.map((c) => c.id),
        also_open_creator_kit: true,
      });
      setLoadingCreators(true);
      try {
        const res = await fetchJson<{ ok: boolean; creators?: CreatorOutreachRecord[] }>(
          `/api/publishing/cps/outreach?limit=200`,
        );
        setOutreachCreators(res.creators || []);
      } catch {
        setOutreachCreators([]);
      } finally {
        setLoadingCreators(false);
      }
    },
    [bindForm],
  );

  const submitBindCreatorsModal = useCallback(async () => {
    if (!bindCreatorsAsset) return;
    const vals = await bindForm.validateFields();
    const res = await fetchJson<{
      ok: boolean;
      bound_creators: number;
      opened_creator_kit: boolean;
      error?: string;
    }>('/api/publishing/creative-hub/bind-creators', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        game_key: bindCreatorsAsset.game_key,
        creative_id: bindCreatorsAsset.creative_id,
        creator_ids: vals.creator_ids,
        also_open_creator_kit: vals.also_open_creator_kit,
      }),
    });
    if (!res.ok) throw new Error(res.error || '绑定达人失败');
    message.success(
      `已将素材绑定至 ${res.bound_creators} 位达人${res.opened_creator_kit ? '，并同步上架公开达人领料站' : ''}`,
    );
    setBindCreatorsAsset(null);
    await loadOverview();
  }, [bindCreatorsAsset, bindForm, loadOverview]);

  const handleDeleteAsset = useCallback(
    async (asset: CreativeHubAssetItem) => {
      const key = `${asset.game_key}::${asset.creative_id}`;
      setBusyKey(key);
      try {
        const params = new URLSearchParams({
          game_key: asset.game_key,
          creative_id: asset.creative_id,
        });
        const res = await fetchJson<{ ok: boolean; deleted_jobs?: number; error?: string }>(
          `/api/publishing/channels/pieces?${params.toString()}`,
          { method: 'DELETE' },
        );
        if (!res.ok) throw new Error(res.error || '删除失败');
        message.success(
          `已从母库移除「${asset.creative_id}」${res.deleted_jobs ? `（清理关联待发任务 ${res.deleted_jobs} 条）` : ''}`,
        );
        if (detailAsset?.creative_id === asset.creative_id) setDetailAsset(null);
        await loadOverview();
        onRefreshParent?.();
      } catch (err) {
        message.error(err instanceof Error ? err.message : '删除失败');
      } finally {
        setBusyKey(null);
      }
    },
    [detailAsset, loadOverview, onRefreshParent],
  );

  return {
    overview,
    loading,
    syncing,
    busyKey,
    assetsByKey,
    filterGame,
    setFilterGame,
    filterTrack,
    setFilterTrack,
    filterRole,
    setFilterRole,
    filterStatus,
    setFilterStatus,
    searchText,
    setSearchText,
    detailAsset,
    setDetailAsset,
    upsertModalOpen,
    setUpsertModalOpen,
    editingAsset,
    evolveParent,
    setEvolveParent,
    bindCreatorsAsset,
    setBindCreatorsAsset,
    outreachCreators,
    loadingCreators,
    upsertForm,
    evolveForm,
    bindForm,
    loadOverview,
    handleSyncFromTracks,
    handleToggleTrack,
    handleDispatchOfficial,
    handleDispatchUa,
    handleUpdateStatus,
    openCreateModal,
    openEditModal,
    submitUpsertModal,
    openEvolveModal,
    submitEvolveModal,
    openBindCreatorsModal,
    submitBindCreatorsModal,
    handleDeleteAsset,
  };
}
