// Bundles the Electron main and preload scripts with esbuild.
import { copyFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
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
  external: ['electron'],
  logLevel: 'info',
};

const entries = [
  { ...common, entryPoints: { main: 'main/main.ts' } },
  // Sandboxed preload: may only require('electron'), everything else is bundled.
  { ...common, entryPoints: { preload: 'preload/preload.ts' } },
];

// The Rust addon is optional: without it the app can only show the screen.
rmSync('dist/native', { recursive: true, force: true });
const nativeDir = '../../packages/native';
const target = `${process.platform}-${process.arch}`;
const addon = readdirSync(nativeDir).find((f) => f.endsWith('.node') && f.includes(target));
if (addon) {
  mkdirSync('dist/native', { recursive: true });
  copyFileSync(`${nativeDir}/${addon}`, 'dist/native/remote-desk-native.node');
  console.log(`Native addon: ${addon}`);
} else {
  console.log(`Native addon for ${target} is not built, remote control will not be available`);
}

if (watch) {
  for (const options of entries) {
    const ctx = await context(options);
    await ctx.watch();
  }
} else {
  await Promise.all(entries.map((options) => build(options)));
}
