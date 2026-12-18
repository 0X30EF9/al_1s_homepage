import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const mediaProxy = Object.fromEntries(['api', 'hls', 'audio', 'thumbs'].map(route => [
  '/media-' + route,
  {
    target: 'http://127.0.0.1:8090',
    changeOrigin: true,
    rewrite: path => path.replace(/^\/media-/, '/'),
  },
]));

export default defineConfig({
  plugins: [react()],
  base: './',
  server: { proxy: mediaProxy },
  // The full HLS engine (~600 kB) is loaded only on demand.
  build: { assetsInlineLimit: 0, chunkSizeWarningLimit: 650 },
});
