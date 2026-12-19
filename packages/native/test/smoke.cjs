// Smoke test: the built addon loads and returns sane data.
const assert = require('node:assert/strict');
const native = require('..');

assert.equal(typeof native.nativeVersion(), 'string');
const displays = native.getDisplays();
assert.ok(Array.isArray(displays));
if (process.platform === 'win32') {
  assert.ok(displays.length >= 1, 'expected at least one display on Windows');
  assert.equal(displays.filter((d) => d.primary).length, 1, 'expected exactly one primary display');
}
console.log(`native ${native.nativeVersion()}: ${JSON.stringify(displays)}`);
