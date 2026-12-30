// Smoke test: the built addon loads and returns sane data.
const assert = require('node:assert/strict');
const native = require('..');

assert.equal(typeof native.nativeVersion(), 'string');
const displays = native.getDisplays();
assert.ok(Array.isArray(displays));
if (process.platform === 'win32') {
  assert.ok(displays.length >= 1, 'expected at least one display on Windows');
  assert.equal(displays.filter((d) => d.primary).length, 1, 'expected exactly one primary display');
  const indexes = displays.map((d) => d.captureIndex);
  assert.ok(indexes.every(Number.isInteger), 'expected a capture index for every display');
  assert.equal(new Set(indexes).size, displays.length, 'expected different capture indexes');
}
assert.equal(native.inputObstacle(), null);
const elevation = native.elevation();
if (process.platform === 'win32') {
  assert.ok(['elevated', 'available', 'unavailable'].includes(elevation));
} else {
  assert.equal(elevation, 'unavailable');
}
if (process.platform === 'win32') {
  assert.equal(native.serviceState('EventLog'), 'running');
  assert.equal(native.serviceState('RemoteDeskNoSuchService'), 'not-installed');
} else {
  assert.equal(native.serviceState('RemoteDeskService'), 'not-installed');
}
// CI is an administrator already, so there is no prompt. Elsewhere it would need a person.
if (process.platform === 'win32' && elevation === 'elevated' && process.env.CI) {
  const { existsSync, mkdtempSync, rmSync } = require('node:fs');
  const { tmpdir } = require('node:os');
  const { join } = require('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'rd native '));
  const marker = join(dir, 'started');
  void (async () => {
    assert.equal(await native.runElevated('cmd.exe', `/d /c mkdir "${marker}"`), true);
    for (let i = 0; i < 50 && !existsSync(marker); i++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.ok(existsSync(marker), 'the program was not started');
    await assert.rejects(native.runElevated(join(dir, 'missing.exe'), ''));
    assert.equal(await native.runElevatedAndWait('cmd.exe', '/d /c exit 7'), 7);
    await assert.rejects(native.runElevatedAndWait(join(dir, 'missing.exe'), ''));
    rmSync(dir, { recursive: true });
    console.log('runElevated works');
  })();
}
console.log(`elevation: ${elevation}`);
console.log(`native ${native.nativeVersion()}: ${JSON.stringify(displays)}`);
