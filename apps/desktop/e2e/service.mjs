// Installs the app into Program Files, the RemoteDesk service with the app's own button, runs a
// session that uses the service, and removes everything again. Changes the computer and needs
// administrator rights, so it runs only in CI:
//
//   node e2e/service.mjs --app=<teacher's app> <folder with the installer>
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Stand, until } from './harness.mjs';

assert.ok(process.env.CI && process.platform === 'win32', 'Only for CI on Windows');
const folder = resolve(process.argv.slice(2).find((arg) => !arg.startsWith('--')));
const PORT = 18081;
const TEACHER_KEY = 'e2e-teacher-key-0123456789';
const dir = 'C:\\Program Files\\RemoteDesk';
const exe = join(dir, 'RemoteDesk.exe');
const serviceExe = join(dir, 'resources', 'service', 'remote-desk-service.exe');
const step = (name) => console.log(`✔ ${name}`);
process.env.VERBOSE ??= '1'; // TEMPORARY: diagnosing the install step in CI

const powershell = (command) =>
  execFileSync('powershell', ['-NoProfile', '-Command', command], { encoding: 'utf8' }).trim();
/** 1060: the service does not exist. */
const serviceState = () => {
  const { status, stdout } = spawnSync('sc.exe', ['query', 'RemoteDeskService'], {
    encoding: 'utf8',
  });
  if (status === 1060) return 'not-installed';
  return /RUNNING/.test(stdout) ? 'running' : 'stopped';
};
/** The service itself and, during a session that uses it, its helper. */
const servicePrograms = () =>
  Number(powershell('@(Get-Process remote-desk-service -ErrorAction SilentlyContinue).Count'));

const installer = join(
  folder,
  readdirSync(folder).find((file) => /Setup.*\.exe$/.test(file)),
);
execFileSync(installer, ['/S']);
await until('the app to be installed', () => existsSync(exe) && existsSync(serviceExe));
assert.equal(serviceState(), 'not-installed');
step('the installer brings the service program but does not install the service');

const copy = join(mkdtempSync(join(tmpdir(), 'rd-service-')), 'remote-desk-service.exe');
copyFileSync(serviceExe, copy);
assert.equal(spawnSync(copy, ['install']).status, 2);
assert.equal(serviceState(), 'not-installed');
step('a copy outside Program Files refuses to install itself');

// Some programs make folders in Program Files that every user can change.
const weak = 'C:\\Program Files\\RemoteDeskWeak';
mkdirSync(join(weak, 'resources', 'service'), { recursive: true });
try {
  copyFileSync(exe, join(weak, 'RemoteDesk.exe'));
  const weakService = join(weak, 'resources', 'service', 'remote-desk-service.exe');
  copyFileSync(serviceExe, weakService);
  execFileSync('icacls', [weak, '/grant', '*S-1-5-32-545:(OI)(CI)M']);
  assert.equal(spawnSync(weakService, ['install']).status, 2);
  assert.equal(serviceState(), 'not-installed');
} finally {
  rmSync(weak, { recursive: true, force: true });
}
step('a copy in a folder of Program Files that users can change refuses too');

const stand = new Stand();
let failed = false;
try {
  await stand.startServer(PORT, TEACHER_KEY);
  const student = await stand.startApp('student', [], exe);
  const teacher = await stand.startApp('teacher');
  const s = student.page;
  const t = teacher.page;
  await t.command('Emulation.setFocusEmulationEnabled', { enabled: true });

  await s.hasText('Device ID');
  await s.hasText('RemoteDesk service');
  await s.hasText('Not installed.');
  await s.click('Install the service');
  await s.hasText('Installed and running.').catch(async (err) => {
    // What went wrong, for the log of CI.
    console.log(await s.eval('document.body.innerText').catch(() => '(no page)'));
    console.log(spawnSync('sc.exe', ['query', 'RemoteDeskService'], { encoding: 'utf8' }).stdout);
    console.log(spawnSync('sc.exe', ['qc', 'RemoteDeskService'], { encoding: 'utf8' }).stdout);
    throw err;
  });
  assert.equal(serviceState(), 'running');
  assert.equal(servicePrograms(), 1);
  const config = execFileSync('sc.exe', ['qc', 'RemoteDeskService'], { encoding: 'utf8' });
  assert.match(
    config,
    /BINARY_PATH_NAME\s*:\s*"C:\\Program Files\\RemoteDesk\\[^"]+\.exe" service/i,
  );
  assert.match(config, /LocalSystem/);
  step('the student installs the service with a button');

  await s.fill('serverUrl', `ws://127.0.0.1:${PORT}`);
  await s.fill('displayName', 'Ivan');
  await s.click('Save');
  await s.hasText('Connected to the server');
  const deviceId = await until('the device id', () =>
    s.eval(`document.body.innerText.match(/\\d{3} \\d{3} \\d{3}/)?.[0]`),
  );
  await t.hasText('Device ID');
  await t.click('Teacher');
  await t.hasText('Enter your name');
  await t.fill('serverUrl', `ws://127.0.0.1:${PORT}`);
  await t.fill('displayName', 'Anna');
  await t.fill('teacherKey', TEACHER_KEY);
  await t.click('Save');
  await t.hasText('Connected to the server');

  const password = await until('the password', () =>
    s.eval(`document.querySelector('.value.otp')?.textContent.match(/^\\w{3} \\w{3}$/)?.[0]`),
  );
  await t.fill('deviceId', deviceId);
  await t.fill('otp', password);
  await t.click('Connect');
  await s.hasText('answer Windows prompts (UAC) for you');
  await s.click('Allow control');
  const video = await until('the picture', () =>
    t.eval(`(() => {
      const v = document.querySelector('video');
      return v?.videoWidth ? { width: v.videoWidth, height: v.videoHeight } : null;
    })()`),
  );
  await s.hasText("The RemoteDesk service passes the teacher's mouse and keyboard");
  await until('the helper', () => servicePrograms() === 2);
  step('the consent names Windows prompts, and the service starts a helper for the session');

  await s.eval(`(() => {
    window.seen = [];
    const add = (e) => seen.push({ type: e.type, button: e.button,
      x: e.screenX * devicePixelRatio, y: e.screenY * devicePixelRatio });
    for (const type of ['mousedown', 'mouseup', 'keydown']) addEventListener(type, add, true);
  })()`);
  const target = await s.eval(`({
    x: (screenX + outerWidth / 2) * devicePixelRatio,
    y: (screenY + outerHeight / 2) * devicePixelRatio,
  })`);
  const point = await t.eval(`(() => {
    const r = document.querySelector('video').getBoundingClientRect();
    const scale = Math.min(r.width / ${video.width}, r.height / ${video.height});
    return {
      scale,
      x: r.left + (r.width - ${video.width} * scale) / 2 + ${target.x} * scale,
      y: r.top + (r.height - ${video.height} * scale) / 2 + ${target.y} * scale,
    };
  })()`);
  const mouse = (type) =>
    t.command('Input.dispatchMouseEvent', {
      type,
      x: point.x,
      y: point.y,
      button: 'left',
      clickCount: 1,
    });
  await mouse('mouseMoved');
  await mouse('mousePressed');
  await mouse('mouseReleased');
  const click = await until('a click', () =>
    s.eval(`seen.find((e) => e.type === 'mousedown' && e.button === 0)`),
  );
  const tolerance = Math.ceil(1 / point.scale) + 1;
  assert.ok(
    Math.abs(click.x - target.x) <= tolerance && Math.abs(click.y - target.y) <= tolerance,
    `clicked at ${click.x},${click.y} instead of ${target.x},${target.y}`,
  );
  await t.command('Input.dispatchKeyEvent', { type: 'rawKeyDown', code: 'KeyQ', key: 'q' });
  await t.command('Input.dispatchKeyEvent', { type: 'keyUp', code: 'KeyQ', key: 'q' });
  await until('a key', () => s.eval(`seen.some((e) => e.type === 'keydown')`));
  step('the mouse and the keyboard reach the student through the service');

  await t.click('Disconnect');
  await s.hasText('The teacher ended the session');
  await until('the helper to quit', () => servicePrograms() === 1);
  step('the helper quits with the session');

  await s.hasText('Installed and running.');
  await s.click('Remove the service');
  await s.hasText('Not installed.');
  assert.equal(serviceState(), 'not-installed');
  step('the student removes the service with a button');
} catch (err) {
  failed = true;
  console.error('✖', err);
} finally {
  await stand.close();
}

if (!failed) {
  try {
    execFileSync(serviceExe, ['install']);
    await until('the service', () => serviceState() === 'running');
    execFileSync(join(dir, 'Uninstall RemoteDesk.exe'), ['/S']);
    await until('the app to be removed', () => !existsSync(exe), 60_000);
    await until('the service to be removed', () => serviceState() === 'not-installed');
    step('uninstalling the app removes the service too');
  } catch (err) {
    failed = true;
    console.error('✖', err);
  }
}
process.exit(failed ? 1 : 0);
