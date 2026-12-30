import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import fs from 'node:fs';
import path from 'node:path';

// Tamas Pay reuses the shop's API client, auth store, credit dashboard and
// checkout through the @web alias, so a fix lands on both sites at once.
const webSrc = path.resolve(__dirname, '../web/src');
const webPublic = path.resolve(__dirname, '../web/public');
// Shop public files the reused components load by absolute path at runtime.
const SHARED_PUBLIC = [
  'toman.svg',
  'logo.png',
  ...['cash', 'credit', 'cheque', '3d-phone', '3d-bolt', '3d-money', '3d-support', '3d-up', '3d-grid'].map((name) => `assets/storefront-icons/${name}.webp`),
];

/** Serves (dev) and copies (build) the shop's currency sign instead of duplicating it. */
function sharedShopPublicFiles(): Plugin {
  let outDir = path.resolve(__dirname, 'dist');
  return {
    name: 'tamas-pay-shared-public',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = decodeURIComponent((req.url ?? '').split('?')[0] ?? '');
        if (!SHARED_PUBLIC.some((entry) => url === `/${entry}` || url.startsWith(`/${entry}/`))) return next();
        const file = path.resolve(webPublic, `.${url}`);
        if (!file.startsWith(webPublic) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return next();
        const type = file.endsWith('.css') ? 'text/css' : file.endsWith('.svg') ? 'image/svg+xml' : file.endsWith('.webp') ? 'image/webp' : file.endsWith('.png') ? 'image/png' : file.endsWith('.woff2') ? 'font/woff2' : file.endsWith('.woff') ? 'font/woff' : 'application/octet-stream';
        res.setHeader('Content-Type', type);
        fs.createReadStream(file).pipe(res);
      });
    },
    writeBundle() {
      for (const entry of SHARED_PUBLIC) {
        fs.cpSync(path.join(webPublic, entry), path.join(outDir, entry), { recursive: true });
      }
    },
  };
}

export default defineConfig({
  // Tailwind compiles the landing page's injected stylesheet, as on the shop's home page.
  plugins: [tailwindcss(), react(), sharedShopPublicFiles()],
  resolve: {
    alias: [
      { find: '@web', replacement: webSrc },
      // global.css imports the shop's /fonts/fonts.css; bundle those fonts from the shop's public folder.
      { find: /^\/fonts\//, replacement: `${webPublic.split(path.sep).join('/')}/fonts/` },
    ],
  },
  server: {
    host: '0.0.0.0',
    port: 5174,
    fs: { allow: [path.resolve(__dirname, '../..')] },
    // Same origin as production: nginx proxies /api and /uploads to tamas-api.
    proxy: {
      '/api': { target: 'http://127.0.0.1:3001', changeOrigin: true },
      '/uploads': { target: 'http://127.0.0.1:3001', changeOrigin: true },
    },
  },
  build: {
    target: 'es2022',
    sourcemap: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('react-router')) return 'router';
          if (id.includes('react-dom') || id.includes('/react/') || id.includes('/scheduler/')) return 'react';
          if (id.includes('@tanstack')) return 'query';
          return 'vendor';
        },
      },
    },
  },
});
