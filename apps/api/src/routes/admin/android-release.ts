import type { FastifyInstance, FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { badRequest } from '../../lib/errors.js';
import { storage } from '../../services/storage/index.js';
import { logAction } from '../../services/audit.js';
import {
  AndroidReleaseError,
  APK_CHUNK_BYTES,
  APK_CONTENT_TYPE,
  finishApk,
  storeApkChunk,
} from '../../services/android-release.js';

const chunkQuery = z.object({
  version: z.string(),
  index: z.coerce.number().int(),
  total: z.coerce.number().int(),
});
const APK_FILE = /^tamas-market-\d{1,3}\.\d{1,3}\.\d{1,3}\.apk$/;
const finishBody =z.object({ version: z.string(), total: z.number().int(), sha256: z.string() });

function asBadRequest(error: unknown): never {
  if (error instanceof AndroidReleaseError) throw badRequest(error.message);
  throw error;
}

/**
 * /downloads/tamas-market-x.y.z.apk from object storage, for hosts whose web
 * container has no release folder (nginx falls back to this route).
 */
export function registerAndroidDownloads(app: FastifyInstance): void {
  app.route({
    method: ['GET', 'HEAD'],
    url: '/downloads/:file',
    handler: async (req, reply) => {
      const { file } = req.params as { file: string };
      if (!APK_FILE.test(file)) return reply.code(404).send({ ok: false, code: 'not_found' });
      const object = await storage.get(`downloads/${file}`);
      if (!object) return reply.code(404).send({ ok: false, code: 'not_found' });
      reply
        .type(APK_CONTENT_TYPE)
        .header('Content-Disposition', `attachment; filename="${file}"`)
        .header('X-Content-Type-Options', 'nosniff')
        .header('Cache-Control', 'public, max-age=86400');
      if (object.size) reply.header('Content-Length', object.size);
      if (req.method === 'HEAD') {
        object.stream.destroy();
        return reply.send();
      }
      return reply.send(object.stream);
    },
  });
}

/** Publishes a new Android APK to object storage for the website's download link. */
const routes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', app.requirePermission('manage_settings'));
  // Chunks arrive as raw bytes; this parser only applies inside this plugin.
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: APK_CHUNK_BYTES + 1024 }, (_req, body, done) => {
    done(null, body);
  });

  app.put('/admin/android-release/chunk', { bodyLimit: APK_CHUNK_BYTES + 1024 }, async (req) => {
    const q = chunkQuery.parse(req.query);
    if (!Buffer.isBuffer(req.body)) throw badRequest('بدنهٔ درخواست باید application/octet-stream باشد.');
    await storeApkChunk(storage, q.version, q.index, q.total, req.body).catch(asBadRequest);
    return { ok: true };
  });

  app.post('/admin/android-release/finish', async (req) => {
    const body = finishBody.parse(req.body);
    const result = await finishApk(storage, body.version, body.total, body.sha256).catch(asBadRequest);
    await logAction(req.currentUser!.id, 'upload', 'android_release', null, { version: body.version, bytes: result.bytes, sha256: result.sha256 });
    return { ok: true, ...result };
  });
};

export default routes;
