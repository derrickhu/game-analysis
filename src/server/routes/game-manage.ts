import type { FastifyInstance, FastifyReply } from 'fastify';

import {
  GM_ACCOUNT_TYPE_OPTIONS,
  GM_PERMISSION_OPTIONS,
  GM_ROLE_OPTIONS,
  MANAGE_PLATFORM_OPTIONS,
  type ClientClaimCodeResponse,
} from '../../shared/game-manage';
import { ALL_GAMES } from '../../shared/games';
import {
  createIdentityClaimCode,
  deleteClaimCode,
  getGameIdentityHealth,
  listPendingClaimCodes,
} from '../game-identity';
import {
  approveClaimCodeAsGm,
  convertGmAccountToUnionId,
  deleteGmAccount,
  listGmAccounts,
  lookupUnionIdByOpenId,
  resolveClientGameConfig,
  searchRecentGameUsers,
  updateGmAccount,
  upsertGmAccount,
} from '../game-manage';

function setClientCors(reply: FastifyReply): void {
  reply.header('Access-Control-Allow-Origin', '*');
  reply.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  reply.header('Access-Control-Allow-Headers', 'Content-Type');
  reply.header('Cache-Control', 'no-store');
}

interface ClientConfigParams {
  game_key?: string;
  game?: string;
  user_id?: string;
  open_id?: string;
  union_id?: string;
  player_code?: string;
  account_id?: string;
  platform?: string;
  app_version?: string;
  device_brand?: string;
  device_model?: string;
  device_system?: string;
}

export async function registerGameManageRoutes(app: FastifyInstance): Promise<void> {
  // =========================================================================
  // 一、面向游戏客户端的通用标准接口（免 Basic Auth，仅返回当前账号自身判定结果）
  // =========================================================================

  app.options('/api/client/v1/game-config', async (_request, reply) => {
    setClientCors(reply);
    return reply.code(204).send();
  });

  app.get('/api/client/v1/game-config', async (request, reply) => {
    setClientCors(reply);
    const q = (request.query || {}) as ClientConfigParams;
    const gameKey = String(q.game_key || q.game || '').trim();
    if (!gameKey) {
      return reply.code(400).send({
        ok: false,
        code: 'MISSING_GAME_KEY',
        error: '缺少 game_key 参数',
      });
    }
    const { response } = await resolveClientGameConfig({
      gameKey,
      userId: q.user_id || q.account_id,
      openId: q.open_id,
      unionId: q.union_id,
      playerCode: q.player_code,
      platform: q.platform,
      appVersion: q.app_version,
      deviceBrand: q.device_brand,
      deviceModel: q.device_model,
      deviceSystem: q.device_system,
      recordHit: true,
    });
    return response;
  });

  app.post('/api/client/v1/game-config', async (request, reply) => {
    setClientCors(reply);
    const b = ((request.body || {}) as ClientConfigParams) || {};
    const q = (request.query || {}) as ClientConfigParams;
    const gameKey = String(b.game_key || b.game || q.game_key || q.game || '').trim();
    if (!gameKey) {
      return reply.code(400).send({
        ok: false,
        code: 'MISSING_GAME_KEY',
        error: '缺少 game_key 参数',
      });
    }
    const { response } = await resolveClientGameConfig({
      gameKey,
      userId: b.user_id || b.account_id || q.user_id || q.account_id,
      openId: b.open_id || q.open_id,
      unionId: b.union_id || q.union_id,
      playerCode: b.player_code || q.player_code,
      platform: b.platform || q.platform,
      appVersion: b.app_version || q.app_version,
      deviceBrand: b.device_brand || q.device_brand,
      deviceModel: b.device_model || q.device_model,
      deviceSystem: b.device_system || q.device_system,
      recordHit: true,
    });
    return response;
  });

  // 5 分钟一次性 6 位真机诊断/认领码（纯旁路：只接收主路径已拿到的身份，fail-closed）
  app.options('/api/client/v1/identity/claim-code', async (_request, reply) => {
    setClientCors(reply);
    return reply.code(204).send();
  });

  app.post('/api/client/v1/identity/claim-code', async (request, reply) => {
    setClientCors(reply);
    const b = ((request.body || {}) as ClientConfigParams) || {};
    const gameKey = String(b.game_key || b.game || '').trim();
    if (!gameKey) {
      return reply.code(400).send({ ok: false, code: 'MISSING_GAME_KEY', error: '缺少 game_key 参数' });
    }
    try {
      const { record, identity } = await createIdentityClaimCode({
        gameKey,
        platform: b.platform,
        userId: b.user_id || b.account_id,
        openId: b.open_id,
        unionId: b.union_id,
        playerCode: b.player_code,
        deviceBrand: b.device_brand,
        deviceModel: b.device_model,
        deviceSystem: b.device_system,
        appVersion: b.app_version,
      });
      const res: ClientClaimCodeResponse = {
        ok: true,
        claim_code: record.code,
        expires_at: record.expires_at,
        expires_in_sec: Math.max(1, Math.floor((record.expires_at - Date.now()) / 1000)),
        identity,
      };
      return res;
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        code: 'CLAIM_CODE_FAILED',
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // =========================================================================
  // 二、经分管理后台接口（受全局 Basic Auth 保护）
  // =========================================================================

  app.get('/api/manage/gm/accounts', async (request) => {
    const q = (request.query || {}) as {
      game?: string;
      keyword?: string;
      include_global?: string;
    };
    const accounts = await listGmAccounts({
      gameKey: q.game,
      keyword: q.keyword,
      includeGlobal: q.include_global !== '0' && q.include_global !== 'false',
    });
    return {
      ok: true,
      accounts,
      meta: {
        games: ALL_GAMES.map((g) => ({
          gameKey: g.gameKey,
          displayName: g.displayName,
          workspaceDir: g.workspaceDir || '',
        })),
        account_types: GM_ACCOUNT_TYPE_OPTIONS,
        roles: GM_ROLE_OPTIONS,
        permissions: GM_PERMISSION_OPTIONS,
        platforms: MANAGE_PLATFORM_OPTIONS,
      },
    };
  });

  app.post('/api/manage/gm/accounts', async (request, reply) => {
    const body = (request.body || {}) as {
      game_key?: string;
      platform?: string;
      account_type?: string;
      account_id?: string;
      account_ids?: string[];
      label?: string;
      role?: string;
      permissions?: string[];
      enabled?: boolean;
      expires_at?: number | null;
    };

    const list = Array.isArray(body.account_ids) && body.account_ids.length > 0
      ? body.account_ids
      : body.account_id
        ? body.account_id
            .split(/[\r\n,;]+/)
            .map((s) => s.trim())
            .filter(Boolean)
        : [];

    if (list.length === 0) {
      return reply.code(400).send({ ok: false, error: '请至少填写一个账号 ID（UnionID / OpenID / 8位短码）' });
    }
    if (list.length > 50) {
      return reply.code(400).send({ ok: false, error: '单次最多批量添加 50 个账号' });
    }

    try {
      const results = [];
      let createdCount = 0;
      let updatedCount = 0;
      for (const accountId of list) {
        const res = await upsertGmAccount({
          game_key: body.game_key,
          platform: body.platform,
          account_type: body.account_type,
          account_id: accountId,
          label: body.label,
          role: body.role,
          permissions: body.permissions,
          enabled: body.enabled,
          expires_at: body.expires_at,
        });
        results.push(res.record);
        if (res.created) createdCount++;
        else updatedCount++;
      }
      return {
        ok: true,
        created_count: createdCount,
        updated_count: updatedCount,
        records: results,
      };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.patch('/api/manage/gm/accounts/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const numId = Number(id);
    if (!Number.isInteger(numId) || numId <= 0) {
      return reply.code(400).send({ ok: false, error: '无效的记录 ID' });
    }
    const body = (request.body || {}) as {
      game_key?: string;
      platform?: string;
      account_type?: string;
      account_id?: string;
      label?: string;
      role?: string;
      permissions?: string[];
      enabled?: boolean;
      expires_at?: number | null;
    };
    try {
      const record = await updateGmAccount(numId, body);
      if (!record) {
        return reply.code(404).send({ ok: false, error: 'GM 账号记录不存在' });
      }
      return { ok: true, record };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // 兼容微信小程序不支持 PATCH 时走 POST 更新 GM 账号状态
  app.post('/api/manage/gm/accounts/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const numId = Number(id);
    if (!Number.isInteger(numId) || numId <= 0) {
      return reply.code(400).send({ ok: false, error: '无效的记录 ID' });
    }
    const body = (request.body || {}) as {
      game_key?: string;
      platform?: string;
      account_type?: string;
      account_id?: string;
      label?: string;
      role?: string;
      permissions?: string[];
      enabled?: boolean;
      expires_at?: number | null;
    };
    try {
      const record = await updateGmAccount(numId, body);
      if (!record) {
        return reply.code(404).send({ ok: false, error: 'GM 账号记录不存在' });
      }
      return { ok: true, record };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.delete('/api/manage/gm/accounts/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const numId = Number(id);
    if (!Number.isInteger(numId) || numId <= 0) {
      return reply.code(400).send({ ok: false, error: '无效的记录 ID' });
    }
    const deleted = await deleteGmAccount(numId);
    if (!deleted) {
      return reply.code(404).send({ ok: false, error: 'GM 账号记录不存在' });
    }
    return { ok: true, id: numId };
  });

  // OpenID → UnionID 反查转换（支持纯 OpenID、wx:openid、8 位玩家短码）
  app.post('/api/manage/gm/openid-to-unionid', async (request, reply) => {
    const b = (request.body || {}) as {
      open_id?: string;
      account_id?: string;
      game_key?: string;
      game?: string;
    };
    const openId = String(b.open_id || b.account_id || '').trim();
    if (!openId) {
      return reply.code(400).send({ ok: false, error: '请填写要转换的 OpenID 或 8 位玩家短码' });
    }
    const result = await lookupUnionIdByOpenId({
      openId,
      gameKey: b.game_key || b.game,
    });
    return { ok: true, ...result };
  });

  // 将现有单游戏 OpenID GM 账号一键升级为全游戏全局 UnionID 核心 GM
  app.post('/api/manage/gm/accounts/:id/convert-to-unionid', async (request, reply) => {
    const { id } = request.params as { id: string };
    const numId = Number(id);
    if (!Number.isInteger(numId) || numId <= 0) {
      return reply.code(400).send({ ok: false, error: '无效的记录 ID' });
    }
    const b = (request.body || {}) as { replace_old?: boolean };
    try {
      const res = await convertGmAccountToUnionId(numId, { replaceOld: b.replace_old === true });
      return { ok: true, ...res };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/manage/gm/verify', async (request, reply) => {
    const body = (request.body || {}) as ClientConfigParams;
    const gameKey = String(body.game_key || body.game || '').trim();
    if (!gameKey) {
      return reply.code(400).send({ ok: false, error: '请选择要校验的游戏' });
    }
    const result = await resolveClientGameConfig({
      gameKey,
      userId: body.user_id || body.account_id,
      openId: body.open_id,
      unionId: body.union_id,
      playerCode: body.player_code,
      platform: body.platform,
      appVersion: body.app_version,
      recordHit: false,
    });
    return {
      ok: true,
      client_response: result.response,
      matched_records: result.matchedRecords,
    };
  });

  app.get('/api/manage/gm/recent-users', async (request) => {
    const q = (request.query || {}) as {
      game?: string;
      keyword?: string;
      window_minutes?: string;
      include_anon?: string;
      limit?: string;
    };
    const users = await searchRecentGameUsers({
      gameKey: q.game,
      keyword: q.keyword,
      windowMinutes: q.window_minutes ? Number(q.window_minutes) : undefined,
      includeAnon: q.include_anon === '1' || q.include_anon === 'true',
      limit: q.limit ? Number(q.limit) : 25,
    });
    return { ok: true, users };
  });

  app.get('/api/manage/gm/claim-codes', async (request) => {
    const q = (request.query || {}) as {
      game?: string;
      include_expired?: string;
      limit?: string;
    };
    const items = await listPendingClaimCodes({
      gameKey: q.game,
      includeExpired: q.include_expired === '1' || q.include_expired === 'true',
      limit: q.limit ? Number(q.limit) : 20,
    });
    return { ok: true, claim_codes: items };
  });

  app.post('/api/manage/gm/claim-codes/:code/approve', async (request, reply) => {
    const { code } = request.params as { code: string };
    const body = (request.body || {}) as {
      target_mode?: 'unionid_global' | 'game_openid';
      label?: string;
      role?: string;
      permissions?: string[];
      expires_at?: number | null;
    };
    try {
      const result = await approveClaimCodeAsGm({
        code,
        target_mode: body.target_mode,
        label: body.label,
        role: body.role,
        permissions: body.permissions,
        expires_at: body.expires_at,
      });
      return { ok: true, ...result };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.delete('/api/manage/gm/claim-codes/:code', async (request, reply) => {
    const { code } = request.params as { code: string };
    const deleted = await deleteClaimCode(code);
    if (!deleted) {
      return reply.code(404).send({ ok: false, error: '认领码不存在' });
    }
    return { ok: true, code };
  });

  app.get('/api/manage/gm/identity-health', async () => {
    const games = await getGameIdentityHealth();
    return { ok: true, games };
  });
}
