import { defineConfig } from 'vite';
import legacy from '@vitejs/plugin-legacy';

export default defineConfig({
  base: './',
  publicDir: 'public',
  plugins: [
    legacy({
      targets: ['chrome >= 56', 'safari >= 12', 'defaults'],
      renderLegacyChunks: true,
      modernPolyfills: true,
    }),
  ],
  server: {
    host: true,
    port: 5173,
    allowedHosts: ['vdc-tv.duckdns.org', '.duckdns.org'],
  },
  preview: {
    allowedHosts: ['vdc-tv.duckdns.org', '.duckdns.org'],
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2018',
    assetsDir: 'assets',
    chunkSizeWarningLimit: 2048,
  },
});
