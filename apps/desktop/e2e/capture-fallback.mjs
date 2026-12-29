// The picture when Windows falls back to the GDI capture, where Electron does not tell which
// source belongs to which monitor. Needs `pnpm build`.
//
//   node e2e/capture-fallback.mjs [--app=<packaged app>]
//
// Without the native addon and with several monitors the session has to end with an explanation.
import assert from 'node:assert/strict';
import { Stand, until } from './harness.mjs';

const PORT = 18081;
const TEACHER_KEY = 'e2e-teacher-key-0123456789';
const stand = new Stand();

async function run() {
  await stand.startServer(PORT, TEACHER_KEY);
  const [{ page: s }, { page: t }] = await Promise.all([
    stand.startApp('student', ['--gdi-capture']),
    stand.startApp('teacher'),
  ]);
  await s.hasText('Device ID');
  await s.fill('serverUrl', `ws://127.0.0.1:${PORT}`);
  await s.fill('displayName', 'Ivan');
  await s.click('Save');
  await s.hasText('Connected to the server');
  await t.hasText('Device ID');
  await t.click('I am a teacher');
  await t.fill('serverUrl', `ws://127.0.0.1:${PORT}`);
  await t.fill('displayName', 'Anna');
  await t.fill('teacherKey', TEACHER_KEY);
  await t.click('Turn on teacher mode');
  await t.hasText('Connected to the server');

  const shown = (selector) =>
    until(selector, () => s.eval(`document.querySelector('${selector}')?.textContent.trim()`));
  await t.fill('deviceId', await shown('.value:not(.otp)'));
  await t.fill('otp', await shown('.value.otp'));
  await t.click('Connect');
  await s.hasText('wants to connect to your computer');
  const monitors = await s.eval(`document.querySelectorAll('.screens mat-checkbox').length || 1`);
  const { available } = await s.eval('remoteDesk.getDisplays()');
  await s.click('View only');

  if (available || monitors === 1) {
    const size = await until('the picture', () =>
      t.eval(`(() => {
        const v = document.querySelector('video');
        return v?.videoWidth ? v.videoWidth + 'x' + v.videoHeight : null;
      })()`),
    );
    console.log(`✔ the picture is there: ${size}, monitors: ${monitors}`);
    return;
  }
  const message = await until('the explanation', () =>
    t.eval(`document.querySelector('form [role=alert].problem')?.innerText`),
  );
  assert.match(message, /Could not start screen sharing/);
  assert.match(message, /does not tell its monitors apart/);
  assert.match(message, /new password/);
  await s.hasText('does not tell its monitors apart');
  console.log(`✔ no addon, ${monitors} monitors: the teacher sees why and what to do`);
}

let failed = false;
try {
  await run();
} catch (err) {
  failed = true;
  console.error('✖', err);
} finally {
  await stand.close();
}
process.exit(failed ? 1 : 0);
