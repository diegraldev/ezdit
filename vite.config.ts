import { fileURLToPath, URL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const crossOriginIsolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

const EDITOR_BASE = '/editor/';

export default defineConfig({
  // The editor lives at /editor/. The marketing page owns the root and is built
  // separately (see landing/vite.config.ts); none of its assets are precached by
  // the editor service worker.
  base: EDITOR_BASE,
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'ezdit',
        short_name: 'ezdit',
        description: 'Fast, local-first browser video editor for software demos.',
        theme_color: '#080807',
        background_color: '#080807',
        display: 'standalone',
        orientation: 'landscape',
        start_url: EDITOR_BASE,
        scope: EDITOR_BASE,
        icons: [
          { src: `${EDITOR_BASE}pwa-192x192.png`, sizes: '192x192', type: 'image/png' },
          { src: `${EDITOR_BASE}pwa-512x512.png`, sizes: '512x512', type: 'image/png' },
          {
            src: `${EDITOR_BASE}pwa-maskable-512x512.png`,
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2,wav}'],
        // ML workers and model weights are lazy; precaching them would bloat the install.
        globIgnores: ['**/models/**', '**/ffmpeg/**', '**/*worker*.js'],
        navigateFallback: `${EDITOR_BASE}index.html`,
        navigateFallbackAllowlist: [/^\/editor\//],
        cleanupOutdatedCaches: true,
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        runtimeCaching: [
          {
            urlPattern: /\/editor\/assets\/.*worker.*\.js$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'ezdit-workers',
              expiration: { maxEntries: 12, maxAgeSeconds: 60 * 60 * 24 * 30 },
            },
          },
        ],
      },
    }),
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: { headers: crossOriginIsolation },
  preview: { headers: crossOriginIsolation },
  build: {
    target: 'es2023',
    sourcemap: true,
    outDir: 'dist/editor',
  },
});
