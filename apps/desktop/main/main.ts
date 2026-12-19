import {
  app,
  BrowserWindow,
  ipcMain,
  powerMonitor,
  safeStorage,
  session,
  shell,
  type IpcMainInvokeEvent,
} from 'electron';
import { join } from 'node:path';
import { z } from 'zod';
import { DeviceIdSchema, RtcMessageSchema, SessionEndReasonSchema } from '@remote-desk/protocol';
import { IPC, type AppInfo } from '../shared/api';
import { ConnectionManager } from './connection-manager';
import { getDisplays } from './native';
import { parseDevUrl, parseProfile } from './profile';
import { setupPermissions } from './screen-capture';
import { SecretStore } from './secret-store';
import { SessionIndicators } from './session-indicators';
import { SessionManager } from './session-manager';
import { SettingsStore } from './settings-store';

const profile = parseProfile(process.argv);
if (profile) {
  app.setPath('userData', `${app.getPath('userData')}-${profile}`);
}
const devUrl = app.isPackaged ? null : parseDevUrl(process.argv);

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

// Use real local addresses instead of mDNS names, which many networks and firewalls do not resolve.
// The renderer only runs our own code, so there is no web page to hide the addresses from.
app.commandLine.appendSwitch('disable-features', 'WebRtcHideLocalIpsWithMdns');

const WEB_PREFERENCES: Electron.WebPreferences = {
  preload: join(__dirname, 'preload.js'),
  contextIsolation: true,
  sandbox: true,
  nodeIntegration: false,
  webSecurity: true,
  spellcheck: false,
  // The student usually has the app minimized during a lesson.
  backgroundThrottling: false,
};

const appInfo: AppInfo = { version: app.getVersion(), platform: platform(), profile };
const settings = new SettingsStore(app.getPath('userData'));
let mainWindow: BrowserWindow | null = null;

function platform(): AppInfo['platform'] {
  if (process.platform === 'win32') return 'windows';
  if (process.platform === 'darwin') return 'macos';
  return 'linux';
}

async function loadView(window: BrowserWindow, view: 'main' | 'banner' | 'frame'): Promise<void> {
  const page = view === 'frame' ? 'session-frame.html' : 'index.html';
  if (devUrl) {
    const url = new URL(page, devUrl);
    if (view === 'banner') url.searchParams.set('view', 'banner');
    await window.loadURL(url.toString());
  } else {
    await window.loadFile(join(__dirname, '..', 'renderer', 'browser', page), {
      query: view === 'banner' ? { view: 'banner' } : {},
    });
  }
}

function sendToMainWindow(channel: string, payload: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
}

/**
 * Asks for the student's attention without taking the keyboard focus: they may be typing,
 * and a stray Enter must never accept a session.
 */
function setAttention(needed: boolean): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.setAlwaysOnTop(needed);
  mainWindow.flashFrame(needed);
  if (needed) mainWindow.showInactive();
}

function start(): void {
  const indicators = new SessionIndicators({
    webPreferences: WEB_PREFERENCES,
    load: loadView,
    onStop: () => sessions.stop(),
  });
  const sessions: SessionManager = new SessionManager({
    send: (message) => connection.send(message),
    emit: (event) => sendToMainWindow(IPC.sessionEvent, event),
    indicators,
    setAttention,
  });
  const connection: ConnectionManager = new ConnectionManager({
    settings,
    secrets: new SecretStore(app.getPath('userData'), safeStorage),
    app: appInfo,
    onState: (state) => sendToMainWindow(IPC.connectionChanged, state),
    onMessage: (message) => sessions.handle(message),
    onLost: () => sessions.connectionLost(),
  });

  setupPermissions(session.defaultSession, {
    contents: () => mainWindow?.webContents ?? null,
    isAllowed: () => sessions.captureAllowed,
  });
  registerIpc(connection, sessions, indicators);

  const openMainWindow = (): void => {
    const window = createWindow();
    mainWindow = window;
    // Without the page there is no WebRTC, so a reload, crash or close ends the session.
    window.webContents.on('did-start-navigation', (details) => {
      if (details.isMainFrame && !details.isSameDocument) sessions.stop();
    });
    window.webContents.on('render-process-gone', () => sessions.stop());
    window.on('close', () => sessions.stop());
    window.on('closed', () => {
      mainWindow = null;
    });
    void loadView(window, 'main');
    if (devUrl) window.webContents.openDevTools({ mode: 'detach' });
  };

  openMainWindow();
  app.on('activate', () => {
    if (!mainWindow) openMainWindow();
  });
  powerMonitor.on('resume', () => connection.reconnect());
  app.on('will-quit', () => connection.stop());
  void connection.restart();
}

function registerIpc(
  connection: ConnectionManager,
  sessions: SessionManager,
  indicators: SessionIndicators,
): void {
  const isMain = (event: IpcMainInvokeEvent): boolean =>
    mainWindow !== null && event.sender === mainWindow.webContents;
  const isBanner = (event: IpcMainInvokeEvent): boolean => indicators.ownsBanner(event.sender);

  const handle = (
    channel: string,
    isAllowed: (event: IpcMainInvokeEvent) => boolean,
    handler: (payload: unknown) => unknown,
  ): void => {
    ipcMain.handle(channel, (event, payload: unknown) => {
      if (!isAllowed(event)) throw new Error(`${channel} is not allowed for this window`);
      return handler(payload);
    });
  };

  handle(IPC.getAppInfo, isMain, () => appInfo);
  handle(IPC.getDisplays, isMain, () => getDisplays());
  handle(
    IPC.getSettings,
    (event) => isMain(event) || isBanner(event),
    () => settings.get(),
  );
  handle(IPC.updateSettings, isMain, async (patch) => {
    const before = await settings.get();
    const after = await settings.update(patch);
    const reconnect =
      before.mode !== after.mode ||
      before.serverUrl !== after.serverUrl ||
      (after.mode === 'teacher' && before.displayName !== after.displayName);
    if (reconnect) await connection.restart();
    return after;
  });

  handle(IPC.setTeacherKey, isMain, (key) =>
    connection.setTeacherKey(z.string().trim().min(1).max(500).parse(key)),
  );
  handle(IPC.getConnection, isMain, () => connection.state);

  handle(IPC.requestSession, isMain, (deviceId) =>
    sessions.request(DeviceIdSchema.parse(deviceId)),
  );
  handle(IPC.respondToSession, isMain, (accept) => sessions.respond(z.boolean().parse(accept)));
  handle(IPC.endSession, isMain, (reason) => sessions.end(SessionEndReasonSchema.parse(reason)));
  handle(IPC.sendSignal, isMain, (message) => sessions.signal(RtcMessageSchema.parse(message)));

  handle(IPC.getBannerInfo, isBanner, () => indicators.bannerInfo);
  handle(IPC.stopFromBanner, isBanner, () => sessions.stop());
}

function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1100,
    height: 740,
    minWidth: 800,
    minHeight: 560,
    title: profile ? `RemoteDesk (${profile})` : 'RemoteDesk',
    show: false,
    autoHideMenuBar: true,
    webPreferences: WEB_PREFERENCES,
  });
  window.once('ready-to-show', () => window.show());
  return window;
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.on('web-contents-created', (_event, contents) => {
  contents.on('will-attach-webview', (event) => event.preventDefault());
  // Never open new windows inside the app; external https links go to the system browser.
  contents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url);
    return { action: 'deny' };
  });
  contents.on('will-navigate', (event, url) => {
    if (!devUrl || !url.startsWith(devUrl)) event.preventDefault();
  });
});

void app.whenReady().then(start);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
