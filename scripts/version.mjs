// One version for the whole repository.
//
//   node scripts/version.mjs 0.2.0          set it everywhere
//   node scripts/version.mjs --check v0.2.0 fail if the tag and the files differ (release CI)
import { readFileSync, writeFileSync } from 'node:fs';

const files = [
  ['apps/desktop/package.json', /^( {2}"version": ")([^"]+)/m],
  ['apps/server/package.json', /^( {2}"version": ")([^"]+)/m],
  ['packages/i18n/package.json', /^( {2}"version": ")([^"]+)/m],
  ['packages/native/package.json', /^( {2}"version": ")([^"]+)/m],
  ['packages/protocol/package.json', /^( {2}"version": ")([^"]+)/m],
  ['packages/native/Cargo.toml', /^(version = ")([^"]+)/m],
  ['packages/native/Cargo.lock', /(name = "remote-desk-native"\r?\nversion = ")([^"]+)/],
  ['native/service/Cargo.toml', /^(version = ")([^"]+)/m],
  ['native/service/Cargo.lock', /(name = "remote-desk-service"\r?\nversion = ")([^"]+)/],
];

const check = process.argv[2] === '--check';
const version = (check ? process.argv[3] : process.argv[2])?.replace(/^v/, '');
if (!/^\d+\.\d+\.\d+(-[0-9a-z.]+)?$/i.test(version ?? '')) {
  console.error('Usage: node scripts/version.mjs [--check] <x.y.z>');
  process.exit(1);
}

let failed = false;
for (const [file, pattern] of files) {
  const text = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  const current = text.match(pattern)?.[2];
  if (!current) throw new Error(`No version in ${file}`);
  if (check && current !== version) {
    console.error(`${file} has ${current}, not ${version}`);
    failed = true;
  }
  if (!check) {
    writeFileSync(
      new URL(`../${file}`, import.meta.url),
      text.replace(pattern, (_match, before) => before + version),
    );
  }
}
process.exit(failed ? 1 : 0);
