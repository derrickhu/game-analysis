import type { FastifyInstance } from 'fastify';

import {
  deleteCompanyDocument,
  deleteCompanyEntity,
  getCompanyDocumentRaw,
  getCompanyEntityById,
  listCompanyEntities,
  updateCompanyEntity,
  upsertCompanyDocument,
  upsertCompanyEntity,
  type UpsertCompanyDocumentInput,
  type UpsertCompanyEntityInput,
} from '../company-db';

export async function registerCompanyRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/company/entities', async () => {
    const entities = await listCompanyEntities();
    return {
      ok: true,
      entities,
      updated_at: Date.now(),
    };
  });

  app.get('/api/company/entities/:id', async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    if (!Number.isFinite(id) || id <= 0) {
      return reply.code(400).send({ ok: false, error: '无效的公司主体 ID' });
    }
    const entity = await getCompanyEntityById(id);
    if (!entity) {
      return reply.code(404).send({ ok: false, error: '未找到该公司主体' });
    }
    return { ok: true, entity };
  });

  app.post('/api/company/entities', async (request, reply) => {
    try {
      const body = (request.body || {}) as UpsertCompanyEntityInput;
      const entity = await upsertCompanyEntity(body);
      return { ok: true, entity };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return reply.code(400).send({ ok: false, error: msg });
    }
  });

  app.patch('/api/company/entities/:id', async (request, reply) => {
    try {
      const id = Number((request.params as { id: string }).id);
      if (!Number.isFinite(id) || id <= 0) {
        return reply.code(400).send({ ok: false, error: '无效的公司主体 ID' });
      }
      const body = (request.body || {}) as Partial<UpsertCompanyEntityInput>;
      const entity = await updateCompanyEntity(id, body);
      return { ok: true, entity };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return reply.code(400).send({ ok: false, error: msg });
    }
  });

  app.delete('/api/company/entities/:id', async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    if (!Number.isFinite(id) || id <= 0) {
      return reply.code(400).send({ ok: false, error: '无效的公司主体 ID' });
    }
    const deleted = await deleteCompanyEntity(id);
    return { ok: deleted };
  });

  app.post('/api/company/entities/:id/documents', async (request, reply) => {
    try {
      const entityId = Number((request.params as { id: string }).id);
      if (!Number.isFinite(entityId) || entityId <= 0) {
        return reply.code(400).send({ ok: false, error: '无效的公司主体 ID' });
      }
      const body = (request.body || {}) as Omit<UpsertCompanyDocumentInput, 'entity_id'>;
      const document = await upsertCompanyDocument({
        ...body,
        entity_id: entityId,
      });
      return { ok: true, document };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return reply.code(400).send({ ok: false, error: msg });
    }
  });

  app.get('/api/company/documents/:id/raw', async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    if (!Number.isFinite(id) || id <= 0) {
      return reply.code(400).send({ ok: false, error: '无效的证件 ID' });
    }
    const doc = await getCompanyDocumentRaw(id);
    if (!doc) {
      return reply.code(404).send({ ok: false, error: '未找到证件文件' });
    }
    const query = (request.query || {}) as { download?: string };
    const disposition = query.download === '1' ? 'attachment' : 'inline';
    const encodedName = encodeURIComponent(doc.summary.file_name || `doc_${id}`);
    reply.header('Cache-Control', 'private, max-age=300');
    reply.header('Content-Disposition', `${disposition}; filename*=UTF-8''${encodedName}`);
    return reply.type(doc.summary.mime_type).send(doc.buffer);
  });

  app.delete('/api/company/documents/:id', async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    if (!Number.isFinite(id) || id <= 0) {
      return reply.code(400).send({ ok: false, error: '无效的证件 ID' });
    }
    const deleted = await deleteCompanyDocument(id);
    return { ok: deleted };
  });
}
