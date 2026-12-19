// Verifies that every locale has exactly the same keys as the default locale (en).
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_LOCALE = 'en';
const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'locales');

const flatten = (obj, prefix = '') =>
  Object.entries(obj).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value !== null && typeof value === 'object') return flatten(value, path);
    if (typeof value !== 'string' || value.trim() === '')
      return [`${path} (empty or not a string)`];
    return [path];
  });

const load = (locale) => JSON.parse(readFileSync(join(dir, `${locale}.json`), 'utf8'));

const locales = readdirSync(dir)
  .filter((f) => f.endsWith('.json'))
  .map((f) => f.replace(/\.json$/, ''));

const reference = new Set(flatten(load(DEFAULT_LOCALE)));
let failed = false;

for (const locale of locales) {
  const keys = new Set(flatten(load(locale)));
  const missing = [...reference].filter((k) => !keys.has(k));
  const extra = [...keys].filter((k) => !reference.has(k));
  if (missing.length || extra.length) {
    failed = true;
    console.error(`✖ ${locale}`);
    missing.forEach((k) => console.error(`    missing: ${k}`));
    extra.forEach((k) => console.error(`    extra:   ${k}`));
  } else {
    console.log(`✔ ${locale} (${keys.size} keys)`);
  }
}

if (failed) process.exit(1);
