// A whole session between two real app instances on this computer.
//
//   node e2e/session.mjs                  viewing; control too if the native addon is built
//   node e2e/session.mjs --expect-control fail if control is not available (CI)
//
// Needs `pnpm build`. It shows windows, shares the screen with itself, and with the addon it
// moves the real mouse and types into the student window, so leave the computer alone meanwhile.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer, connect } from 'node:net';
import { networkInterfaces } from 'node:os';
import { join, relative } from 'node:path';
import { packaged, sleep, Stand, until } from './harness.mjs';
import { startTurnServer } from './turn-server.mjs';

const PORT = 18080;
const TEACHER_KEY = 'e2e-teacher-key-0123456789';
const TURN_SECRET = 'e2e-turn-secret-0123456789';
const TURN_PORT = 13478;
/** Not the loopback: WebRTC does not use it. */
const ADDRESS = Object.values(networkInterfaces())
  .flat()
  .find((i) => i.family === 'IPv4' && !i.internal)?.address;
const expectControl = process.argv.includes('--expect-control');

const stand = new Stand();
const step = (name) => console.log(`✔ ${name}`);

const capture = (page) =>
  page.eval(
    `navigator.mediaDevices.getDisplayMedia({ video: true }).then(() => 'granted', () => 'denied')`,
  );

async function run() {
  assert.ok(ADDRESS, 'No network');
  const turn = await startTurnServer({ address: ADDRESS, port: TURN_PORT, secret: TURN_SECRET });
  stand.onClose(() => turn.close());
  await stand.startServer(PORT, TEACHER_KEY, {
    TURN_URLS: `turn:${ADDRESS}:${TURN_PORT}?transport=udp`,
    TURN_SECRET,
    // Long enough for the recovery check, short enough for the check of a crash.
    SESSION_RECOVERY_SECONDS: '40',
  });
  const proxy = await startProxy(PORT);
  stand.onClose(() => proxy.close());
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
  await t.click('I am a teacher');
  await t.fill('serverUrl', `ws://127.0.0.1:${PORT}`);
  await t.fill('displayName', 'Anna');
  await t.fill('teacherKey', 'wrong');
  await t.click('Turn on teacher mode');
  await t.hasText('Wrong teacher key');
  await t.fill('teacherKey', TEACHER_KEY);
  await t.click('Save');
  await t.hasText('Connected to the server');
  step('the teacher is online, a wrong key is rejected');

  await t.click('Back to student mode');
  await t.hasText('Device ID');
  await t.click('I am a teacher');
  // Enabled without typing a key: the saved one is used.
  await t.click('Turn on teacher mode');
  await t.hasText('Connect to a student');
  await t.hasText('Connected to the server');
  step('the teacher mode is turned off and on again with the saved key');

  const password = () =>
    until('the password', () =>
      s.eval(`document.querySelector('.value.otp')?.textContent.match(/^\\w{3} \\w{3}$/)?.[0]`),
    );
  const request = async (page = t) => {
    await page.fill('deviceId', deviceId);
    await page.fill('otp', await password());
    await page.click('Connect');
    await s.hasText('wants to connect to your computer');
  };
  const picture = (page = t) =>
    until('the picture', () =>
      page.eval(`(() => {
        const v = document.querySelector('video');
        return v?.videoWidth ? { width: v.videoWidth, height: v.videoHeight } : null;
      })()`),
    );
  const ended = async () => {
    await until('the indicators to disappear', async () => (await student.overlays()) === 0);
    assert.equal(await capture(s), 'denied');
  };

  await checkPassword({ student, s, t, deviceId, password, ended });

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
  await checkConnection(t, 'Direct');
  assert.ok((await student.overlays()) >= 2);
  const banner = await student.banner();
  await banner.hasText('Anna sees your screen');
  await banner.click('Disconnect');
  await t.hasText('The student ended the session');
  await ended();
  step('viewing, the student disconnects with the banner');

  await checkMonitors({ student, s, t, request, picture, ended });

  await checkFiles({ s, t, request, picture, ended });

  // Not on a developer's computer: it would replace what they have copied.
  if (process.env.CI) await checkClipboard({ s, t, request, picture, ended });

  const { available } = await s.eval('remoteDesk.getDisplays()');
  if (available) await checkControl({ student, s, t, request, picture, ended });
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
  // A crash looks like a lost connection: the session waits for the teacher a while.
  await s.hasText('The connection to the teacher is lost');
  const lost = `document.body.innerText.includes('The connection was lost')`;
  await until('the server to give up', () => s.eval(lost), 60_000);
  await ended();
  step('a crash of the teacher app ends the session');

  // The same teacher again, but now without a direct connection.
  await sleep(1000);
  const relayed = (await stand.startApp('teacher', ['--force-relay'])).page;
  await relayed.hasText('Connected to the server');
  // Through a proxy that can take the teacher's network away.
  await relayed.fill('serverUrl', `ws://127.0.0.1:${proxy.port}`);
  await relayed.click('Save');
  await until('the connection through the proxy', async () => {
    const { status } = await relayed.eval('remoteDesk.getConnection()');
    return proxy.connected && status === 'online';
  });
  // The student was added to the address book by the first session.
  await relayed.hasText('online · ' + deviceId);
  await relayed.eval(`document.querySelector('.contact .main').click()`);
  assert.equal(await relayed.eval(`document.querySelector('[name=deviceId]').value`), deviceId);
  step('the address book remembers the student and shows that they are online');

  const before = turn.stats.relayedBytes;
  await request(relayed);
  await s.click('View only');
  await until('the picture', () => relayed.eval(`document.querySelector('video')?.videoWidth`));
  assert.ok(turn.stats.relayedBytes - before > 10_000, 'The session did not use the relay');
  await checkConnection(relayed, 'Through the RemoteDesk server');
  await relayed.click('Disconnect');
  await ended();
  step('a session through the TURN relay');

  await checkRecovery({ student, s, t: relayed, request, picture, ended, turn, proxy });

  await checkElevation({ student, s, t: relayed, request, deviceId });
}

/** The statistics of the connection and the choice of the picture quality, in any mode. */
async function checkConnection(t, route) {
  await until('the connection statistics', () =>
    t.eval(
      `/(Good|Fair|Poor) connection/.test(document.querySelector('button.connection')?.textContent ?? '')`,
    ),
  );
  const menu = '.rd-connection-menu';
  await t.eval(`document.querySelector('button.connection').click()`);
  await t.hasText(route);
  await t.eval(`document.querySelectorAll('${menu} [role=menuitemradio]')[1].click()`);
  await until('the menu closes', () => t.eval(`!document.querySelector('${menu}')`));
  await t.eval(`document.querySelector('button.connection').click()`);
  await until('sharpness is chosen', () =>
    t.eval(
      `document.querySelectorAll('${menu} [role=menuitemradio]')[1]?.getAttribute('aria-checked') === 'true'`,
    ),
  );
  await t.eval(`document.querySelectorAll('${menu} [role=menuitemradio]')[0].click()`);
  await until('the menu closes', () => t.eval(`!document.querySelector('${menu}')`));
  step('connection statistics and picture quality');
}

/**
 * Nobody can answer a real UAC prompt here. The local build only pretends to restart; in CI the
 * app is an administrator from the start.
 */
async function checkElevation({ student, s, t, request, deviceId }) {
  const { elevation } = await s.eval('remoteDesk.getCapabilities()');
  if (packaged) {
    if (elevation !== 'elevated') return console.log(`- elevation is skipped: ${elevation}`);
    await s.hasText('RemoteDesk has administrator rights');
    await request(t);
    await s.hasText('with administrator rights: change Windows settings');
    await s.click('Decline');
    return step('the student is told about the administrator rights');
  }

  await s.eval(`(() => {
    const send = RTCDataChannel.prototype.send;
    RTCDataChannel.prototype.send = function (data) {
      if (this.label === 'control') globalThis.controlChannel = this;
      return send.call(this, data);
    };
  })()`);
  const tell = (obstacle) =>
    s.eval(
      `controlChannel.send(JSON.stringify({ type: 'system.obstacle', obstacle: ${obstacle}, assisted: false }))`,
    );
  await request(t);
  await s.click('Allow control');
  await t.hasText('Ask for administrator rights');
  await tell(`'secure-desktop'`);
  await t.hasText('The student sees a Windows prompt');
  await tell(`'administrator-window'`);
  await t.hasText('does not accept your mouse');
  await tell('null');
  await until('the notice to disappear', () =>
    t.eval(`!document.querySelector('.notice') && !document.querySelector('.secure')`),
  );
  step('the teacher sees why the input does not work');

  await t.click('Ask for administrator rights');
  await s.hasText('Anna asks for administrator rights');
  await s.click('Not now');
  await t.hasText('the student refused');
  await t.click('Ask for administrator rights');
  await s.hasText('Anna asks for administrator rights');
  await s.click('Restart as administrator');
  await t.hasText('is restarting with administrator rights');
  assert.equal(
    (await t.eval(`document.querySelector('[name=deviceId]').value`)).replaceAll(' ', ''),
    deviceId.replaceAll(' ', ''),
  );
  await until('the app to quit', () => student.child.exitCode !== null);

  const elevated = (await stand.startApp('student', ['--fake-elevated'])).page;
  await elevated.hasText('RemoteDesk has administrator rights');
  await elevated.hasText('Connected to the server');
  await t.fill(
    'otp',
    await until('the password', () =>
      elevated.eval(
        `document.querySelector('.value.otp')?.textContent.match(/^\\w{3} \\w{3}$/)?.[0]`,
      ),
    ),
  );
  await t.click('Connect');
  await elevated.hasText('with administrator rights: change Windows settings');
  await elevated.click('Allow control');
  await until('the picture', () => t.eval(`document.querySelector('video')?.videoWidth`));
  assert.equal(await t.eval(`document.body.innerText.includes('Ask for administrator')`), false);
  await t.click('Disconnect');
  step('a restart as administrator needs a new password and a new consent');
}

async function checkPassword({ student, s, t, deviceId, password, ended }) {
  const first = await password();
  await t.fill('deviceId', deviceId);
  // Without the confusing 0, which the app itself would refuse.
  await t.fill('otp', first === '222 222' ? '333333' : '222222');
  await t.click('Connect');
  await t.hasText('Attempts left: 2');
  await s.hasText('Anna is connecting: waiting for the password');
  assert.equal(await s.eval(`document.body.innerText.includes('wants to connect')`), false);
  assert.equal(
    await s.eval(
      `remoteDesk.respondToSession({ access: 'control', screenIds: [], windowsPrompts: false })`,
    ),
    null,
  );
  assert.equal(await student.overlays(), 0);

  await t.fill('otp', first.toLowerCase());
  await t.click('Connect');
  await s.hasText('wants to connect to your computer');
  await t.click('Cancel');
  await ended();
  assert.notEqual(await password(), first);
  step('the student is asked only after the right password, which works once');

  const second = await password();
  await t.fill('otp', '222222');
  await t.click('Connect');
  for (const left of [2, 1]) {
    await t.hasText(`Attempts left: ${left}`);
    await t.fill('otp', '222222');
    await t.click('Connect');
  }
  await t.hasText('entered three times');
  assert.notEqual(await password(), second);
  await ended();
  step('three wrong passwords end the session and change the password');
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

/** Relative paths and checksums of everything in a folder. */
function contents(folder) {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .map((entry) => {
      const path = join(entry.parentPath, entry.name);
      const hash = entry.isFile() && createHash('sha256').update(readFileSync(path)).digest('hex');
      return `${relative(folder, path)} ${hash}`;
    })
    .sort();
}

/**
 * The teacher's network goes away for a while in the middle of a file transfer: the server, the
 * TURN relay and so the student are out of reach. The session waits, and the transfer goes on.
 */
async function checkRecovery({ student, s, t, request, picture, ended, turn, proxy }) {
  const mine = stand.folder('teacher-recovery');
  const theirs = stand.folder('student-recovery');
  const data = randomBytes(120 * 1024 * 1024);
  writeFileSync(join(mine, 'recovery.bin'), data);

  await request(t);
  await s.click('Allow control');
  await picture(t);
  await t.click('Files');
  const { LOCAL, REMOTE, open, select, press, finished } = filePanels(t);
  await open(LOCAL, mine);
  await open(REMOTE, theirs);
  await select(LOCAL, 'recovery.bin');
  await press('F5');
  const received = () => {
    const part = readdirSync(theirs).find((name) => name.endsWith('.rdpart'));
    return part ? statSync(join(theirs, part)).size : 0;
  };
  await until('a part of the file', () => received() > 4 * 1024 * 1024);

  turn.block(true);
  proxy.block(true);
  await t.hasText('The connection to the student is lost');
  await s.hasText('The connection to the teacher is lost');
  await (await student.banner()).hasText('Connection to Anna lost');
  assert.ok(received() < data.length, 'The transfer was over before the network went away');
  turn.block(false);
  proxy.block(false);

  // The teacher's app reconnects with a backoff, restarts ICE, and then sends the rest.
  const done = `document.body.innerText.includes('Done, files: 1')`;
  await until('the transfer to finish', () => t.eval(done), 120_000);
  await finished('Done, files: 1');
  assert.ok(readFileSync(join(theirs, 'recovery.bin')).equals(data), 'The file is damaged');
  assert.ok(!(await t.eval(`document.body.innerText.includes('The connection to the student')`)));
  await t.click('Disconnect');
  await ended();
  step('the session and a file transfer survive the loss of the network');
}

/** A TCP proxy to the server that can drop every connection and refuse new ones. */
async function startProxy(port) {
  const sockets = new Set();
  let blocked = false;
  const server = createServer((client) => {
    if (blocked) return client.destroy();
    const upstream = connect(port, '127.0.0.1');
    for (const [from, to] of [
      [client, upstream],
      [upstream, client],
    ]) {
      sockets.add(from);
      from.pipe(to);
      from.on('error', () => to.destroy());
      from.on('close', () => {
        sockets.delete(from);
        to.destroy();
      });
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: server.address().port,
    get connected() {
      return sockets.size > 0;
    },
    block(on) {
      blocked = on;
      if (on) for (const socket of sockets) socket.destroy();
    },
    close() {
      for (const socket of sockets) socket.destroy();
      server.close();
    },
  };
}

/** The teacher's file manager. */
function filePanels(t) {
  const [LOCAL, REMOTE] = [0, 1];
  const panel = (side) => `document.querySelectorAll('rd-file-panel')[${side}]`;
  const open = async (side, path) => {
    await until('the panel', () => t.eval(`!!${panel(side)}?.querySelector('.row')`));
    await t.eval(`(() => {
      ${panel(side)}.querySelector('.path input').value = ${JSON.stringify(path)};
      ${panel(side)}.querySelector('form').requestSubmit();
    })()`);
    await until(`${path} to open`, () =>
      t.eval(`(${panel(side)}.querySelector('.path input').value === ${JSON.stringify(path)}) &&
        !${panel(side)}.querySelector('.loading')`),
    );
  };
  const select = (side, name) =>
    until(`the row ${name}`, () =>
      t.eval(`(() => {
        const row = [...${panel(side)}.querySelectorAll('.row')]
          .find((r) => r.querySelector('.name')?.title === ${JSON.stringify(name)});
        if (!row) return false;
        ${panel(side)}.querySelector('.rows').focus();
        row.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        return true;
      })()`),
    );
  const press = async (key) => {
    await t.command('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code: key });
    await t.command('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key });
  };
  const finished = async (text) => {
    await t.hasText(text);
    await t.click('Clear finished');
  };
  return { LOCAL, REMOTE, open, select, press, finished };
}

async function checkFiles({ s, t, request, picture, ended }) {
  const mine = stand.folder('teacher');
  const theirs = stand.folder('student');
  const project = join(mine, 'Проєкт 🦔');
  mkdirSync(join(project, 'src', 'empty'), { recursive: true });
  writeFileSync(join(project, 'big.bin'), randomBytes(50 * 1024 * 1024));
  for (let i = 0; i < 300; i++) writeFileSync(join(project, 'src', `${i}.ts`), `// ${i}`);
  writeFileSync(join(mine, 'huge.bin'), Buffer.alloc(600 * 1024 * 1024));

  await request();
  await s.hasText('delete any files on this computer');
  const refused = await s.eval(`remoteDesk.files.run({ op: 'list', path: '' })`);
  assert.deepEqual(refused, { ok: false, code: 'not-allowed' });
  await s.click('Allow control');
  await picture();
  await t.click('Files');

  const { LOCAL, REMOTE, open, select, press, finished } = filePanels(t);

  await open(LOCAL, mine);
  await open(REMOTE, theirs);
  await select(LOCAL, 'Проєкт 🦔');
  const started = Date.now();
  await press('F5');
  await finished('Done, files: 301');
  console.log(`  50 MB and 300 small files: ${Date.now() - started} ms`);
  assert.deepEqual(contents(join(theirs, 'Проєкт 🦔')), contents(project));

  await select(LOCAL, 'Проєкт 🦔');
  await press('F5');
  await t.click('Keep both');
  await finished('Done, files: 301');
  assert.deepEqual(readdirSync(theirs).sort(), ['Проєкт 🦔', 'Проєкт 🦔 (2)']);
  step('a folder is copied to the student, an existing one stays');

  await select(REMOTE, 'Проєкт 🦔 (2)');
  await press('F2');
  await until('the dialog', () => t.eval(`!!document.querySelector('input[name=fileName]')`));
  await t.fill('fileName', 'result');
  await t.click('OK');
  await select(REMOTE, 'result');
  await press('F5');
  await finished('Done, files: 301');
  assert.deepEqual(contents(join(mine, 'result')), contents(project));
  await s.hasText('Renamed');
  await s.hasText('Copied to the teacher');
  step('renaming and copying from the student; the student sees what was done');

  if (process.env.CI) {
    // Not on a developer's computer: it would fill the recycle bin.
    await select(REMOTE, 'result');
    await press('F8');
    await t.hasText("on the student's computer");
    await t.click('Delete');
    await until('the deletion', () => !readdirSync(theirs).includes('result'));
    await s.hasText('Moved to the recycle bin');
    step('deleting to the recycle bin');
  }

  const before = readdirSync(theirs);
  const partial = () => readdirSync(theirs).some((name) => name.endsWith('.rdpart'));
  await select(LOCAL, 'huge.bin');
  await press('F5');
  await until('a partial file', partial);
  await t.click('Cancel');
  await t.hasText('Cancelled');
  await until('the partial file to disappear', () => !partial());
  await t.click('Clear finished');

  await select(LOCAL, 'huge.bin');
  await press('F5');
  await until('a partial file', partial);
  await t.click('View only');
  await until('the partial file to disappear', () => !partial());
  assert.deepEqual(readdirSync(theirs), before);
  assert.deepEqual(await s.eval(`remoteDesk.files.run({ op: 'list', path: '' })`), refused);
  step('cancelling and view-only mode stop a transfer and leave nothing behind');

  await t.click('Disconnect');
  await s.hasText('The teacher ended the session');
  await s.hasText('What the teacher did with your files');
  await ended();
}

/**
 * Both instances share one system clipboard, so the messages are checked instead: they are
 * recorded on the way out, and one is sent by hand.
 */
async function checkClipboard({ s, t, request, picture, ended }) {
  const powershell = (command) =>
    execFileSync('powershell', ['-NoProfile', '-Command', command], { encoding: 'utf8' }).trim();
  const copy = (text) => powershell(`Set-Clipboard -Value '${text}'`);
  const sent = (page, text) => page.eval(`sentMessages.some((m) => m.includes('${text}'))`);
  for (const page of [s, t]) {
    await page.eval(`(() => {
      globalThis.sentMessages = [];
      const send = RTCDataChannel.prototype.send;
      RTCDataChannel.prototype.send = function (data) {
        if (this.label === 'control') {
          globalThis.controlChannel = this;
          sentMessages.push(String(data));
        }
        if (this.label === 'clipboard-image' && typeof data === 'string') sentMessages.push(data);
        return send.call(this, data);
      };
      // The teacher creates it.
      const create = RTCPeerConnection.prototype.createDataChannel;
      RTCPeerConnection.prototype.createDataChannel = function (label, options) {
        const channel = create.call(this, label, options);
        if (label === 'clipboard-image') globalThis.imageChannel = channel;
        return channel;
      };
    })()`);
  }
  const toggle = () => t.eval(`document.querySelector('mat-slide-toggle button').click()`);

  copy('before the session');
  await request();
  await s.click('Allow control');
  await picture();
  await sleep(1500);
  copy('copied now');
  // The first to notice it sends it. The other one then knows the text and must not send it back,
  // unless it has noticed the change on its own by that time.
  await until(
    'the text to be sent',
    async () => (await sent(s, 'copied now')) || (await sent(t, 'copied now')),
  );
  assert.equal(await sent(s, 'before the session'), false);
  assert.equal(await sent(t, 'before the session'), false);

  await toggle();
  await until('the switch to be sent', () => sent(t, 'clipboard.sync'));
  await sleep(500);
  await s.eval(`controlChannel.send('{"type":"clipboard.set","text":"must not arrive"}')`);
  await t.eval(`controlChannel.send('{"type":"clipboard.set","text":"must not arrive"}')`);
  await sleep(1500);
  assert.equal(powershell('Get-Clipboard'), 'copied now');
  copy('while it is off');
  await sleep(1500);
  assert.equal(await sent(s, 'while it is off'), false);

  await toggle();
  await sleep(1000);
  await t.eval(`controlChannel.send('{"type":"clipboard.set","text":"from the teacher"}')`);
  await until(
    'the text in the clipboard',
    () => powershell('Get-Clipboard') === 'from the teacher',
  );
  step('the clipboard is shared only while it is switched on');

  // Windows Forms needs a single-threaded apartment for the clipboard.
  const forms = (command) =>
    execFileSync(
      'powershell',
      [
        '-NoProfile',
        '-STA',
        '-Command',
        `Add-Type -AssemblyName System.Windows.Forms, System.Drawing; ${command}`,
      ],
      { encoding: 'utf8' },
    ).trim();
  const imageSize = () =>
    forms('$i = [Windows.Forms.Clipboard]::GetImage(); if ($i) { "$($i.Width)x$($i.Height)" }');
  forms(
    '$b = New-Object Drawing.Bitmap 64, 48; ' +
      '[Drawing.Graphics]::FromImage($b).Clear([Drawing.Color]::Teal); ' +
      '[Windows.Forms.Clipboard]::SetImage($b)',
  );
  await until(
    'the image to be sent',
    async () => (await sent(s, 'image.start')) || (await sent(t, 'image.start')),
  );

  // From the teacher: a PNG of 30×20, sent the way the app sends one.
  await t.eval(`(async () => {
    const canvas = new OffscreenCanvas(30, 20);
    const context = canvas.getContext('2d');
    context.fillStyle = '#c00';
    context.fillRect(0, 0, 30, 20);
    const png = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', png));
    const sha256 = [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
    const id = 4242;
    imageChannel.send(JSON.stringify({ type: 'image.start', id, bytes: png.length, sha256 }));
    const piece = new Uint8Array(4 + png.length);
    new DataView(piece.buffer).setUint32(0, id);
    piece.set(png, 4);
    imageChannel.send(piece.buffer);
    imageChannel.send(JSON.stringify({ type: 'image.end', id }));
  })()`);
  await until('the image in the clipboard', () => imageSize() === '30x20');
  step('copied images are shared too');

  await t.click('Disconnect');
  await ended();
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

  const frame = await student.brightFrame();
  await frame.eval(`(() => {
    window.calls = [];
    for (const name of ['laser', 'stroke', 'hide']) {
      const draw = rdPointer[name];
      rdPointer[name] = (...args) => {
        calls.push(name);
        return draw(...args);
      };
    }
  })()`);
  await t.click('Pointer');
  await until('the pointer mode', () =>
    t.eval(`document.querySelector('video').classList.contains('pointing')`),
  );
  await s.eval('seen.length = 0');
  await mouse('mouseMoved');
  await mouse('mousePressed', { button: 'left', clickCount: 1 });
  const moved = { x: point.x + 30, y: point.y + 20 };
  await t.command('Input.dispatchMouseEvent', { type: 'mouseMoved', ...moved, buttons: 1 });
  await t.command('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    ...moved,
    button: 'left',
    clickCount: 1,
  });
  await until('the pointer on the student screen', () =>
    frame.eval(`calls.includes('laser') && calls.includes('stroke')`),
  );
  await sleep(300);
  assert.equal(await s.eval(`seen.filter((e) => e.type === 'mousedown').length`), 0);
  await key('rawKeyDown', 'Escape', 'Escape');
  await key('keyUp', 'Escape', 'Escape');
  await until('the pointer to go away', () => frame.eval(`calls.includes('hide')`));
  step('the pointer shows on the student screen and does not click there');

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
