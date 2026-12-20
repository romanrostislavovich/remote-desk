// Installs the app, updates it to a newer build from a local server and uninstalls it.
// Changes Program Files and needs administrator rights, so it runs only in CI:
//
//   node e2e/update.mjs <folder with the installer> <folder with a newer one>
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createReadStream, existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { Page, until } from './harness.mjs';

assert.ok(process.env.CI && process.platform === 'win32', 'Only for CI on Windows');
const [current, next] = process.argv.slice(2).map((dir) => resolve(dir));
const step = (name) => console.log(`✔ ${name}`);
const PORT = 18090;
const DEBUG_PORT = 9431;
const dir = 'C:\\Program Files\\RemoteDesk';
const exe = join(dir, 'RemoteDesk.exe');

const installer = (folder) =>
  join(
    folder,
    readdirSync(folder).find((f) => /Setup.*\.exe$/.test(f)),
  );
const powershell = (command) =>
  execFileSync('powershell', ['-NoProfile', '-Command', command], { encoding: 'utf8' }).trim();
const version = () => powershell(`(Get-Item '${exe}').VersionInfo.ProductVersion`);
const running = () =>
  powershell('@(Get-Process RemoteDesk -ErrorAction SilentlyContinue).Count') !== '0';
/** 1060: the service does not exist. */
const serviceState = () => {
  const { status, stdout } = spawnSync('sc.exe', ['query', 'RemoteDeskService'], {
    encoding: 'utf8',
  });
  if (status === 1060) return 'not-installed';
  return /RUNNING/.test(stdout) ? 'running' : 'stopped';
};

execFileSync(installer(current), ['/S']);
await until('the app to be installed', () => existsSync(exe) && existsSync(join(dir, 'resources')));
const before = version();
step(`version ${before} is installed into Program Files`);

// The update has to replace the program of a running service.
execFileSync(join(dir, 'resources', 'service', 'remote-desk-service.exe'), ['install']);
await until('the service', () => serviceState() === 'running');

const server = createServer((request, response) => {
  const file = join(next, basename(new URL(request.url, 'http://localhost').pathname));
  if (!existsSync(file)) return response.writeHead(404).end();
  createReadStream(file).pipe(response);
}).listen(PORT, '127.0.0.1');
writeFileSync(
  join(dir, 'resources', 'app-update.yml'),
  `provider: generic\nurl: http://127.0.0.1:${PORT}\nupdaterCacheDirName: remote-desk-e2e\n`,
);

const app = spawn(exe, [
  `--user-data-dir=${mkdtempSync(join(tmpdir(), 'remote-desk-update-'))}`,
  `--remote-debugging-port=${DEBUG_PORT}`,
]);
const page = await Page.attach(DEBUG_PORT, (url) => url.includes('index.html'));
assert.equal(`${(await page.eval('remoteDesk.getAppInfo()')).version}.0`, before);
assert.equal((await page.eval('remoteDesk.getDisplays()')).available, true);
await page.hasText('Version 99.0.0 is available');
step('the installed app finds the new version');

await page.click('Update');
await until('the app to quit', () => app.exitCode !== null, 120_000);
await until('the new version', () => existsSync(exe) && version().startsWith('99.0.0'), 120_000);
await until('the app to start again', running, 60_000);
step('the update is installed and the app starts again');
await until('the service to run again', () => serviceState() === 'running', 30_000);
step('the service is updated too and keeps running');

server.close();
powershell('Stop-Process -Name RemoteDesk -Force');
await until('the app to stop', () => !running());
execFileSync(join(dir, 'Uninstall RemoteDesk.exe'), ['/S']);
await until('the app to be removed', () => !existsSync(exe), 60_000);
await until('the service to be removed', () => serviceState() === 'not-installed');
step('the app is uninstalled, with the service');
process.exit(0);
