// Bundles the Electron main and preload scripts with esbuild.
import { context, build } from 'esbuild';

const watch = process.argv.includes('--watch');

/** @type {import('esbuild').BuildOptions} */
const common = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  sourcemap: true,
  outdir: 'dist/electron',
  external: ['electron', '@remote-desk/native'],
  logLevel: 'info',
};

const entries = [
  { ...common, entryPoints: { main: 'main/main.ts' } },
  // Sandboxed preload: may only require('electron'), everything else is bundled.
  { ...common, entryPoints: { preload: 'preload/preload.ts' } },
];

if (watch) {
  for (const options of entries) {
    const ctx = await context(options);
    await ctx.watch();
  }
} else {
  await Promise.all(entries.map((options) => build(options)));
}
