import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/main.ts', 'src/cli.ts'],
  format: ['esm'],
  target: 'node22',
  platform: 'node',
  outDir: 'dist',
  clean: true,
  sourcemap: true,
  // node:sqlite only exists with its prefix; tsup would otherwise rewrite it to "sqlite" and the server would not start.
  removeNodeProtocol: false,
  // Workspace packages are TypeScript sources, so bundle them. Real dependencies stay external.
  noExternal: ['@homeward/shared'],
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
