import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['server/server.ts'],
  format: ['esm'],
  target: 'node22',
  platform: 'node',
  clean: true,
  // Bundle every dependency into one file so the production image
  // needs no node_modules at runtime.
  noExternal: [/.*/],
  banner: {
    // Some bundled CommonJS code calls require(); give ESM output one.
    js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
});
