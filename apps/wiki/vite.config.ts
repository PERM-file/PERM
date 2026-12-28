import { defineConfig } from 'vite';

export default defineConfig({
  root: 'web',
  build: { target: 'es2022', assetsInlineLimit: 0 },
  server: { port: 5174, proxy: { '/api': 'http://localhost:8788', '/image': 'http://localhost:8788' } },
});
