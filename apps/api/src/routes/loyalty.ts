import type { FastifyPluginAsync } from 'fastify';
import { getLoyaltyConfig, loyaltyStatus, publicLoyalty } from '../services/loyalty/index.js';

/** The customer club: its public rules, and the signed-in customer's own standing. */
const routes: FastifyPluginAsync = async (app) => {
  app.get('/loyalty', async (_req, reply) => {
    reply.header('cache-control', 'public, max-age=30, s-maxage=60');
    return { ok: true, club: publicLoyalty(await getLoyaltyConfig()) };
  });

  /** Always the caller's own figures; there is no way to ask for someone else's. */
  app.get('/loyalty/me', { preHandler: app.requireUser }, async (req, reply) => {
    reply.header('cache-control', 'private, no-store');
    return { ok: true, status: await loyaltyStatus(req.currentUser!.id) };
  });
};

export default routes;
