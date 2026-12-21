import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/server.ts'],
  format: ['esm'],
  target: 'node22',
  clean: true,
  // Core is a workspace package shipped as TypeScript source: bundle it in.
  noExternal: ['@inscribe/core'],
});
