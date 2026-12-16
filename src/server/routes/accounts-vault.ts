/**
 * GameOS 统一账号与授权密钥中心（Accounts & Credentials Vault）路由。
 */
import type { FastifyInstance } from 'fastify';
import type { VaultCredentialCategory, VaultCredentialStatus } from '../../shared/accounts-vault';
import {
  deleteStudioCompanyEntity,
  deleteVaultCredential,
  getAccountsVaultOverview,
  updateVaultCredentialStatus,
  upsertStudioCompanyEntity,
  upsertVaultCredential,
} from '../accounts-vault';

export function registerAccountsVaultRoutes(app: FastifyInstance): void {
  app.get('/api/accounts-vault/overview', async (_request, reply) => {
    try {
      return await getAccountsVaultOverview();
    } catch (error) {
      return reply.code(500).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/accounts-vault/credentials', async (request, reply) => {
    try {
      const body = (request.body || {}) as {
        id?: number;
        category: VaultCredentialCategory;
        provider_key: string;
        display_name: string;
        environment?: 'production' | 'sandbox';
        owner_entity?: string;
        public_identifier?: string;
        callback_url?: string;
        scopes_summary?: string;
        secrets?: Record<string, string>;
        status?: VaultCredentialStatus;
        expires_at?: number | null;
        notes?: string;
        actor?: string;
      };
      const credential = await upsertVaultCredential(body);
      return { ok: true, credential };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/accounts-vault/credentials/:id/status', async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ ok: false, error: '无效的密钥 ID' });
    }
    const body = (request.body || {}) as { status?: VaultCredentialStatus; actor?: string };
    const updated = await updateVaultCredentialStatus(id, body.status || 'active', body.actor || '负责人');
    if (!updated) return reply.code(404).send({ ok: false, error: '密钥记录不存在' });
    return { ok: true, updated: true };
  });

  app.delete('/api/accounts-vault/credentials/:id', async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ ok: false, error: '无效的密钥 ID' });
    }
    const deleted = await deleteVaultCredential(id, '负责人');
    if (!deleted) return reply.code(404).send({ ok: false, error: '密钥记录不存在' });
    return { ok: true, deleted: true };
  });

  app.post('/api/accounts-vault/companies', async (request, reply) => {
    try {
      const body = (request.body || {}) as Parameters<typeof upsertStudioCompanyEntity>[0];
      const company = await upsertStudioCompanyEntity(body);
      return { ok: true, company };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.delete('/api/accounts-vault/companies/:id', async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ ok: false, error: '无效的主体 ID' });
    }
    const deleted = await deleteStudioCompanyEntity(id, '负责人');
    if (!deleted) return reply.code(404).send({ ok: false, error: '企业主体不存在' });
    return { ok: true, deleted: true };
  });
}
