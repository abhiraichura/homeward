// Bundles the browser code (watcher page + map embed) into public/.
import { build, context } from 'esbuild';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const watch = process.argv.includes('--watch');
const prod = process.env.NODE_ENV === 'production' || !watch;

const options = {
  entryPoints: { watcher: resolve(root, 'web-client/watcher.ts'), embed: resolve(root, 'web-client/embed.ts') },
  outdir: resolve(root, 'public'),
  bundle: true,
  format: 'iife',
  target: 'es2020',
  minify: prod,
  sourcemap: false,
  logLevel: 'info',
  legalComments: 'none',
};

if (watch) {
  const ctx = await context(options);
  await ctx.watch();
} else {
  await build(options);
}
