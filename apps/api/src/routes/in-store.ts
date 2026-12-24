import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { inStoreCheques, inStoreDocument, inStoreDocuments, inStoreStatement, inStoreSummary, partiesForUser } from '../services/sepidar/read.js';

const kindQuery = z.object({
  kind: z.enum(['invoice', 'return', 'receipt']).default('invoice'),
  page: z.coerce.number().int().min(1).default(1),
  perPage: z.coerce.number().int().min(1).max(100).default(20),
});

/** The customer's own in-store (walk-in) purchases, copied from the shop's Sepidar books. */
const routes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', app.requireUser);

  const mine = (req: { currentUser?: { id: number; phone: string } | null }) => partiesForUser(req.currentUser!.id, req.currentUser!.phone);

  app.get('/in-store/summary', async (req) => {
    return { ok: true, summary: await inStoreSummary(await mine(req)) };
  });

  app.get('/in-store/documents', async (req) => {
    const q = kindQuery.parse(req.query);
    const result = await inStoreDocuments(await mine(req), q.kind, q.page, q.perPage);
    return { ok: true, ...result, page: q.page, perPage: q.perPage };
  });

  app.get('/in-store/documents/:id', async (req) => {
    const { id } = z.object({ id: z.coerce.number().int().positive() }).parse(req.params);
    return { ok: true, document: await inStoreDocument(await mine(req), id) };
  });

  app.get('/in-store/statement', async (req) => {
    const { fiscalYear } = z.object({ fiscalYear: z.string().trim().max(32).optional() }).parse(req.query);
    return { ok: true, ...(await inStoreStatement(await mine(req), fiscalYear)) };
  });

  app.get('/in-store/cheques', async (req) => {
    return { ok: true, cheques: await inStoreCheques(await mine(req)) };
  });
};

export default routes;
