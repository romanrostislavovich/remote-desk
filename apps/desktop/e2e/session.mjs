// A whole session between two real app instances on this computer.
//
//   node e2e/session.mjs                  viewing; control too if the native addon is built
//   node e2e/session.mjs --expect-control fail if control is not available (CI)
//
// Needs `pnpm build`. It shows windows, shares the screen with itself, and with the addon it
// moves the real mouse and types into the student window, so leave the computer alone meanwhile.
import assert from 'node:assert/strict';
import { sleep, Stand, until } from './harness.mjs';

const PORT = 18080;
const TEACHER_KEY = 'e2e-teacher-key-0123456789';
const expectControl = process.argv.includes('--expect-control');

const stand = new Stand();
const step = (name) => console.log(`✔ ${name}`);

const capture = (page) =>
  page.eval(
    `navigator.mediaDevices.getDisplayMedia({ video: true }).then(() => 'granted', () => 'denied')`,
  );

async function run() {
  await stand.startServer(PORT, TEACHER_KEY);
  const student = await stand.startApp('student');
  const teacher = await stand.startApp('teacher');
  const s = student.page;
  const t = teacher.page;
  // Both windows share one desktop: do not let the teacher page lose the focus to the student.
  await t.command('Emulation.setFocusEmulationEnabled', { enabled: true });

  await s.hasText('Device ID');
  await s.fill('serverUrl', `ws://127.0.0.1:${PORT}`);
  await s.fill('displayName', 'Ivan');
  await s.click('Save');
  await s.hasText('Connected to the server');
  const deviceId = await until('the device id', () =>
    s.eval(`document.body.innerText.match(/\\d{3} \\d{3} \\d{3}/)?.[0]`),
  );
  step('the student is online');

  await t.hasText('Device ID');
  await t.click('Teacher');
  await t.hasText('Enter your name');
  await t.fill('serverUrl', `ws://127.0.0.1:${PORT}`);
  await t.fill('displayName', 'Anna');
  await t.fill('teacherKey', 'wrong');
  await t.click('Save');
  await t.hasText('Wrong teacher key');
  await t.fill('teacherKey', TEACHER_KEY);
  await t.click('Save');
  await t.hasText('Connected to the server');
  step('the teacher is online, a wrong key is rejected');

  const request = async () => {
    await t.fill('deviceId', deviceId);
    await t.click('Connect');
    await s.hasText('wants to connect to your computer');
  };
  const picture = () =>
    until('the picture', () =>
      t.eval(`(() => {
        const v = document.querySelector('video');
        return v?.videoWidth ? { width: v.videoWidth, height: v.videoHeight } : null;
      })()`),
    );
  const ended = async () => {
    await until('the indicators to disappear', async () => (await student.overlays()) === 0);
    assert.equal(await capture(s), 'denied');
  };

  assert.equal(await capture(s), 'denied');
  await request();
  await t.hasText('Waiting for the student');
  assert.equal(await capture(s), 'denied');
  await s.click('Decline');
  await t.hasText('The student declined');
  await ended();
  step('no capture before consent, the request can be declined');

  await request();
  await s.click('View only');
  await picture();
  await s.hasText('Anna sees your screen');
  await t.hasText('The student allowed viewing only');
  assert.ok((await student.overlays()) >= 2);
  const banner = await student.banner();
  await banner.hasText('Anna sees your screen');
  await banner.click('Disconnect');
  await t.hasText('The student ended the session');
  await ended();
  step('viewing, the student disconnects with the banner');

  await checkMonitors({ student, s, t, request, picture, ended });

  const { control } = await s.eval('remoteDesk.getCapabilities()');
  if (control) await checkControl({ student, s, t, request, picture, ended });
  else if (expectControl) assert.fail('Control is not available: is the native addon built?');
  else console.log('- control is skipped: the native addon is not built');

  await request();
  await s.click('View only');
  await picture();
  await s.command('Page.reload');
  await t.hasText('The student ended the session');
  await s.hasText('Connected to the server');
  await ended();
  step('a reload of the student window ends the session');

  await request();
  await s.click('View only');
  await picture();
  teacher.child.kill();
  await s.hasText('The connection was lost');
  await ended();
  step('a crash of the teacher app ends the session');
}

async function checkMonitors({ student, s, t, request, picture, ended }) {
  await request();
  const boxes = await s.eval(`[...document.querySelectorAll('mat-checkbox')].map((box) => ({
    checked: box.querySelector('input').checked,
    size: box.textContent.match(/(\\d+)×(\\d+)/).slice(1).map(Number),
    name: box.textContent.match(/Monitor \\d+/)[0],
  }))`);
  if (boxes.length < 2) {
    await s.click('Decline');
    await t.hasText('The student declined');
    console.log('- monitors are skipped: this computer has only one');
    return;
  }
  assert.equal(boxes.filter((b) => b.checked).length, 1, 'only the main monitor is checked');
  const main = boxes.find((b) => b.checked);
  const other = boxes.find((b) => !b.checked);
  await s.eval(`document.querySelectorAll('mat-checkbox input')[${boxes.indexOf(other)}].click()`);
  await s.click('View only');
  const shows = (box) =>
    until(`the picture of ${box.name}`, async () => {
      const { width, height } = await picture();
      const bright = (await student.brightFrames()).filter(Boolean).length;
      const named = await t.eval(`[...document.querySelectorAll('.toolbar button')]
        .some((b) => b.textContent.trim() === ${JSON.stringify(box.name)})`);
      return named && bright === 1 && width === box.size[0] && height === box.size[1];
    });
  await shows(main);

  const select = async (from, to) => {
    await t.click(from.name);
    const items = await until('the thumbnails', () =>
      t.eval(`(() => {
        const items = [...document.querySelectorAll('.rd-screens-menu [mat-menu-item]')];
        const loaded = items.every((i) => i.querySelector('img')?.naturalWidth > 0);
        return items.length && loaded ? items.length : 0;
      })()`),
    );
    assert.equal(items, 2, 'only the allowed monitors are offered');
    // On top of everything, also in full screen; false while the menu is still opening.
    await until('the menu to be clickable', () =>
      t.eval(`(() => {
        const item = [...document.querySelectorAll('.rd-screens-menu [mat-menu-item]')]
          .find((i) => i.textContent.includes(${JSON.stringify(to.name)}));
        const r = item.getBoundingClientRect();
        const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        if (!item.contains(top)) return false;
        item.click();
        return true;
      })()`),
    );
    const started = Date.now();
    await shows(to);
    console.log(`  ${from.name} -> ${to.name}: ${Date.now() - started} ms`);
  };
  await select(main, other);
  await t.click('Full screen');
  await until('full screen', () => t.eval('!!document.fullscreenElement'));
  await select(other, main);
  await t.click('Exit full screen');

  if (boxes.length > 2) {
    // Even the student's own page cannot show a monitor without the consent.
    const thumbnails = await s.eval('remoteDesk.getThumbnails()');
    assert.equal(thumbnails.length, 2);
  }
  await t.click('Disconnect');
  await s.hasText('The teacher ended the session');
  await ended();
  assert.deepEqual(await s.eval('remoteDesk.getThumbnails()'), []);
  step('switching between the allowed monitors');
}

async function checkControl({ student, s, t, request, picture, ended }) {
  await request();
  await s.click('Allow control');
  const video = await picture();
  await s.hasText('Anna controls your computer');
  await (await student.banner()).hasText('Anna controls your computer');

  await s.eval(`(() => {
    window.seen = [];
    const add = (e) => seen.push({ type: e.type, key: e.key, code: e.code, button: e.button,
      x: e.screenX * devicePixelRatio, y: e.screenY * devicePixelRatio, deltaY: e.deltaY });
    for (const type of ['mousemove', 'mousedown', 'mouseup', 'wheel', 'keydown', 'keyup']) {
      addEventListener(type, add, true);
    }
  })()`);
  const seen = (what, condition) =>
    until(what, () => s.eval(`seen.find((e) => ${condition})`)).catch(async (err) => {
      console.log('events:', JSON.stringify(await s.eval('seen.slice(-20)')));
      throw err;
    });

  // The middle of the student window, as a position on the teacher's picture.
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
  const mouse = (type, extra = {}) =>
    t.command('Input.dispatchMouseEvent', { type, x: point.x, y: point.y, ...extra });
  const key = (type, code, name, modifiers = 0) =>
    t.command('Input.dispatchKeyEvent', { type, code, key: name, modifiers });

  await mouse('mouseMoved');
  await mouse('mousePressed', { button: 'left', clickCount: 1 });
  await mouse('mouseReleased', { button: 'left', clickCount: 1 });
  const click = await seen('a click', `e.type === 'mousedown' && e.button === 0`);
  await seen('the button release', `e.type === 'mouseup' && e.button === 0`);
  const tolerance = Math.ceil(1 / point.scale) + 1;
  assert.ok(
    Math.abs(click.x - target.x) <= tolerance && Math.abs(click.y - target.y) <= tolerance,
    `clicked at ${click.x},${click.y} instead of ${target.x},${target.y}`,
  );
  await mouse('mouseWheel', { deltaX: 0, deltaY: 100 });
  await seen('a scroll down', `e.type === 'wheel' && e.deltaY > 0`);
  step('the mouse reaches the student, to the pixel');

  await key('rawKeyDown', 'ShiftLeft', 'Shift', 8);
  await key('rawKeyDown', 'KeyA', 'A', 8);
  await key('keyUp', 'KeyA', 'A', 8);
  await key('keyUp', 'ShiftLeft', 'Shift');
  await seen('Shift+A', `e.type === 'keydown' && e.code === 'KeyA' && e.key === 'A'`);
  await key('rawKeyDown', 'ArrowLeft', 'ArrowLeft');
  await key('keyUp', 'ArrowLeft', 'ArrowLeft');
  await seen('an arrow', `e.type === 'keyup' && e.code === 'ArrowLeft'`);
  step('the keyboard reaches the student');

  await key('rawKeyDown', 'ControlLeft', 'Control', 2);
  await seen('Ctrl down', `e.type === 'keydown' && e.code === 'ControlLeft'`);
  await t.click('View only');
  await seen('Ctrl released', `e.type === 'keyup' && e.code === 'ControlLeft'`);
  await s.hasText('Anna sees your screen');
  await s.eval('seen.length = 0');
  await mouse('mousePressed', { button: 'left', clickCount: 1 });
  await mouse('mouseReleased', { button: 'left', clickCount: 1 });
  await key('rawKeyDown', 'KeyB', 'b');
  await key('keyUp', 'KeyB', 'b');
  await sleep(500);
  assert.equal(await s.eval(`seen.filter((e) => e.type !== 'mousemove').length`), 0);
  step('view-only mode releases the keys and stops the input');

  await t.click('Disconnect');
  await s.hasText('The teacher ended the session');
  await ended();
  step('the teacher disconnects');
}

let failed = false;
try {
  await run();
  console.log('All checks passed');
} catch (err) {
  failed = true;
  console.error('✖', err);
} finally {
  await stand.close();
}
process.exit(failed ? 1 : 0);
