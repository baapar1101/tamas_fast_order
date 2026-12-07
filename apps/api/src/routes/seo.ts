import type { FastifyPluginAsync } from 'fastify';
import { shopSitemapXml } from '../services/seo.js';

/**
 * Search-engine files. nginx in the web container serves
 * https://tamasmarket.com/sitemap.xml from here (see docker/nginx.conf.template).
 */
const routes: FastifyPluginAsync = async (app) => {
  app.get('/seo/sitemap.xml', async (_req, reply) => {
    reply
      .type('application/xml; charset=utf-8')
      .header('cache-control', 'public, max-age=600, s-maxage=3600');
    return shopSitemapXml();
  });
};

export default routes;
