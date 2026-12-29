// Minimal driver for end-to-end checks: starts the server and app instances and controls the
// windows over the Chrome DevTools Protocol. No dependencies.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const desktopDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const serverDir = join(desktopDir, '../server');
/** A packaged app given with `--app=<path>`, or Electron with the local build. */
export const packaged = process.argv.find((a) => a.startsWith('--app='))?.slice('--app='.length);
const executable = packaged ? resolve(packaged) : createRequire(import.meta.url)('electron');

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function until(what, check, timeout = 20_000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try {
      last = await check();
      if (last) return last;
    } catch (err) {
      last = err.message;
    }
    await sleep(100);
  }
  throw new Error(`Timed out: ${what} (last: ${JSON.stringify(last)})`);
}

/** One window of an app instance. */
export class Page {
  #socket;
  #id = 0;
  #pending = new Map();

  static async attach(port, matches) {
    const target = await until(`a window on port ${port}`, async () => {
      const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      return list.find((t) => t.type === 'page' && matches(t.url, t));
    });
    const page = new Page();
    page.#socket = new WebSocket(target.webSocketDebuggerUrl);
    page.#socket.onmessage = ({ data }) => {
      const message = JSON.parse(data);
      if (message.id) page.#pending.get(message.id)?.(message);
      if (message.method === 'Runtime.exceptionThrown') {
        console.log('EXCEPTION', message.params.exceptionDetails.exception?.description);
      }
      if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
        console.log('console:', ...message.params.args.map((a) => a.value ?? a.description));
      }
    };
    await new Promise((resolve) => (page.#socket.onopen = resolve));
    await page.command('Runtime.enable');
    return page;
  }

  async command(method, params = {}) {
    const id = ++this.#id;
    const reply = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`No reply to ${method}`)), 15_000);
      this.#pending.set(id, (message) => {
        clearTimeout(timer);
        resolve(message);
      });
      this.#socket.send(JSON.stringify({ id, method, params }));
    }).finally(() => this.#pending.delete(id));
    if (reply.error) throw new Error(`${method}: ${reply.error.message}`);
    return reply.result;
  }

  async eval(expression) {
    const { result, exceptionDetails } = await this.command('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description);
    return result.value;
  }

  hasText(text) {
    return until(`text "${text}"`, () =>
      this.eval(`document.body.innerText.includes(${JSON.stringify(text)})`),
    );
  }

  click(label) {
    return until(`button "${label}"`, () =>
      this.eval(`(() => {
        const button = [...document.querySelectorAll('button')]
          .find((b) => b.textContent.trim() === ${JSON.stringify(label)} && !b.disabled);
        // Later, because the click may close this window before the reply is sent.
        if (button) setTimeout(() => button.click(), 50);
        return !!button;
      })()`),
    );
  }

  async fill(name, value) {
    await until(`field "${name}"`, () =>
      this.eval(`!!document.querySelector('input[name=${name}]')`),
    );
    return this.eval(`(() => {
      const input = document.querySelector('input[name=${name}]');
      input.value = ${JSON.stringify(value)};
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
  }
}

export class Stand {
  #children = [];
  #dir = mkdtempSync(join(tmpdir(), 'remote-desk-e2e-'));

  /** Temporary folder for the files of a test; deleted at the end. */
  folder(name) {
    const path = join(this.#dir, 'files', name);
    mkdirSync(path, { recursive: true });
    return path;
  }

  #onClose = [];
  onClose(action) {
    this.#onClose.push(action);
  }

  #nextDebugPort = 9331;

  #run(command, args, options) {
    const child = spawn(command, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] });
    const print = (data) => process.env.VERBOSE && process.stdout.write(data);
    child.stdout.on('data', print);
    child.stderr.on('data', print);
    this.#children.push(child);
    return child;
  }

  async startServer(port, teacherKey, env = {}) {
    const child = this.#run(process.execPath, ['dist/main.js'], {
      cwd: serverDir,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        HOST: '127.0.0.1',
        PORT: String(port),
        TEACHER_KEY: teacherKey,
        DB_PATH: join(this.#dir, 'server.sqlite'),
        ...env,
      },
    });
    await until('the server', async () => (await fetch(`http://127.0.0.1:${port}/health`)).ok);
    return child;
  }

  /** `app`: another packaged app than the one given with `--app=`. */
  async startApp(name, extraArgs = [], app = executable) {
    const debugPort = this.#nextDebugPort++;
    const args = [
      // The fake input makes the control testable without the native addon; ignored if packaged.
      ...(packaged || app !== executable ? [] : ['.', '--fake-input']),
      `--user-data-dir=${join(this.#dir, name)}`,
      `--remote-debugging-port=${debugPort}`,
      ...extraArgs,
    ];
    const child = this.#run(app, args, { cwd: desktopDir });
    const isOverlay = (url) => url.includes('view=banner') || url.includes('session-frame');
    return {
      child,
      page: await Page.attach(debugPort, (u) => u.includes('index.html') && !isOverlay(u)),
      banner: () => Page.attach(debugPort, (url) => url.includes('view=banner')),
      /** Whether each monitor frame is bright (the teacher sees that monitor). */
      brightFrames: async () => {
        const list = await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json();
        const frames = list.filter((t) => t.url.includes('session-frame'));
        return Promise.all(
          frames.map(async ({ id }) => {
            const page = await Page.attach(debugPort, (_url, target) => target.id === id);
            return page.eval(`!document.body.classList.contains('idle')`);
          }),
        );
      },
      /** The frame of the monitor that the teacher sees; it also draws the pointer. */
      brightFrame: async () => {
        const list = await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json();
        for (const { id } of list.filter((t) => t.url.includes('session-frame'))) {
          const page = await Page.attach(debugPort, (_url, target) => target.id === id);
          if (await page.eval(`!document.body.classList.contains('idle')`)) return page;
        }
        throw new Error('No bright frame');
      },
      /** Number of indicator windows: the banner and one frame per monitor. */
      overlays: async () => {
        const list = await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json();
        return list.filter((t) => isOverlay(t.url)).length;
      },
    };
  }

  async close() {
    for (const child of this.#children) child.kill();
    for (const action of this.#onClose) action();
    await sleep(1500);
    rmSync(this.#dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  }
}
