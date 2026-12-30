import {
  app,
  BrowserWindow,
  clipboard,
  ClipboardItem,
  ipcMain,
  Menu,
  nativeImage,
  powerMonitor,
  safeStorage,
  screen,
  session,
  shell,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
} from 'electron';
import { connect } from 'node:net';
import { basename, join } from 'node:path';
import { z } from 'zod';
import {
  ControlModeSchema,
  DeviceIdSchema,
  InputEventSchema,
  type Obstacle,
  OtpSchema,
  RtcMessageSchema,
  ScreenIdSchema,
  PointerMessageSchema,
  SessionEndReasonSchema,
} from '@remote-desk/protocol';
import {
  IPC,
  type AppInfo,
  type Capabilities,
  type SessionEvent,
  type UpdateState,
} from '../shared/api';
import type { Rect } from './banner-position';
import { AddressBook } from './address-book';
import { ClipboardSync } from './clipboard-sync';
import { ConnectionManager } from './connection-manager';
import { createUpdater } from './create-updater';
import { DeviceStatusWatcher } from './device-status-watcher';
import { ElevationManager, parseRestartedFrom, restartParameters, waitForExit } from './elevation';
import { FileService } from './files/file-service';
import { FileSystem, type Place } from './files/file-system';
import { InputController } from './input-controller';
import { getDisplays, getNativeInput, getNativeSystem } from './native';
import { ObstacleWatcher } from './obstacle-watcher';
import { OneTimePassword } from './one-time-password';
import { getCapabilities, requestPermission } from './permissions';
import { parseDevUrl, parseProfile } from './profile';
import { registerAddressBookIpc } from './register-address-book-ipc';
import { registerSharingIpc } from './register-sharing-ipc';
import { captureFailure, setupPermissions } from './screen-capture';
import { captureThumbnails, getScreenRect, listScreens } from './screens';
import { SecretStore } from './secret-store';
import { ServiceClient } from './service-client';
import { SERVICE_PIPE } from './service-protocol';
import { SessionIndicators } from './session-indicators';
import { SessionManager } from './session-manager';
import { SettingsStore } from './settings-store';
import { serviceExecutable, SystemService } from './system-service';

const profile = parseProfile(process.argv);
if (profile) {
  app.setPath('userData', `${app.getPath('userData')}-${profile}`);
}
const devUrl = app.isPackaged ? null : parseDevUrl(process.argv);

const restartedFrom = parseRestartedFrom(process.argv);
if (restartedFrom) waitForExit(restartedFrom);

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

// Use real local addresses instead of mDNS names, which many networks and firewalls do not resolve.
// The renderer only runs our own code, so there is no web page to hide the addresses from.
const disabledFeatures = ['WebRtcHideLocalIpsWithMdns'];
// To test the older screen capture of Windows, which it falls back to without DXGI.
if (process.argv.includes('--gdi-capture')) disabledFeatures.push('DirectXCapturer');
app.commandLine.appendSwitch('disable-features', disabledFeatures.join(','));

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

const ConsentSchema = z.object({
  access: ControlModeSchema,
  screenIds: z.array(ScreenIdSchema).max(32),
  windowsPrompts: z.boolean(),
});

const appInfo: AppInfo = { version: app.getVersion(), platform: platform(), profile };
const settings = new SettingsStore(app.getPath('userData'));
/** To test TURN: the connection is made through the relay or not at all. */
const relayOnly = process.argv.includes('--force-relay');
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

/** Enough for the last messages to leave before the app quits. */
const QUIT_DELAY_MS = 500;

/** Connecting one monitor fires several events; wait for the last one. */
const DISPLAYS_SETTLE_MS = 300;
/** Pictures of a UAC prompt: text has to stay readable. */
const SECURE_JPEG_QUALITY = 85;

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

/** The usual folders, with their names on this computer. */
function usualFolders(): Place[] {
  return (['home', 'desktop', 'documents', 'downloads'] as const).map((name) => {
    const path = app.getPath(name);
    return { name: basename(path), path };
  });
}

function start(): void {
  // The default menu would catch shortcuts (Ctrl+W, Ctrl+R) that are meant for the student.
  // macOS needs its menu; there the page gets the keys first.
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null);

  const systemService = new SystemService({
    native: getNativeSystem,
    executable: serviceExecutable({
      platform: process.platform,
      packaged: app.isPackaged,
      appExecutable: process.execPath,
      resources: process.resourcesPath,
      programFiles: process.env.ProgramW6432 ?? process.env.ProgramFiles,
    }),
  });
  const capabilities = (): Capabilities => getCapabilities(elevation.state, systemService.status);
  /** Where the service should take pictures of a secure desktop: the monitor the teacher sees. */
  const watchedRect = (): Rect | null =>
    sessions.activeScreenId ? getScreenRect(sessions.activeScreenId) : null;
  const serviceClient = new ServiceClient({
    connect: () => connect(SERVICE_PIPE),
    // While the service runs, it alone holds the pipe: nobody else is on the other end.
    verify: () => systemService.status === 'running',
    onStop: () => sessions.stop(),
    onReady: (ready) => {
      if (ready) serviceClient.watch(watchedRect());
      input.releaseAll(); // nothing stays pressed on the way it is not used any more
      sendToMainWindow(IPC.sessionEvent, { type: 'service', active: ready } satisfies SessionEvent);
      reportObstacle();
    },
    onDesktop: () => reportObstacle(),
    onFrame: ({ width, height, pixels }) => {
      if (!sessions.captureAllowed) return;
      const image = nativeImage
        .createFromBitmap(pixels, { width, height })
        .toJPEG(SECURE_JPEG_QUALITY);
      sendToMainWindow(IPC.sessionEvent, { type: 'secure-frame', image } satisfies SessionEvent);
    },
  });
  const input = new InputController(
    () => (serviceClient.ready ? serviceClient : getNativeInput()),
    (id) => (id === sessions.activeScreenId ? getScreenRect(id) : null),
  );
  const indicators = new SessionIndicators({
    webPreferences: WEB_PREFERENCES,
    load: loadView,
    onStop: () => sessions.stop(),
  });
  const elevation: ElevationManager = new ElevationManager({
    native: getNativeSystem,
    executable: process.execPath,
    parameters: () =>
      restartParameters(process.argv, app.isPackaged ? null : app.getAppPath(), process.pid),
    onRestart: () => {
      sessions.end('restarting');
      setTimeout(() => app.quit(), QUIT_DELAY_MS);
    },
  });
  let seenObstacle: Obstacle | null = null;
  /**
   * With the service, an administrator window is no obstacle and a UAC prompt is shown. The lock
   * screen stays an obstacle: only the student uses it.
   */
  const reportObstacle = (): void => {
    const ready = serviceClient.ready;
    const obstacle = ready && seenObstacle === 'administrator-window' ? null : seenObstacle;
    const assisted = ready && (obstacle !== 'secure-desktop' || serviceClient.promptOpen);
    input.setObstacle(assisted ? null : obstacle);
    sendToMainWindow(IPC.sessionEvent, {
      type: 'obstacle',
      obstacle,
      assisted,
    } satisfies SessionEvent);
  };
  const obstacles = new ObstacleWatcher(
    () => getNativeSystem()?.inputObstacle() ?? null,
    (obstacle) => {
      seenObstacle = obstacle;
      reportObstacle();
    },
  );
  const otp = new OneTimePassword((value) => sendToMainWindow(IPC.otpChanged, value));
  const sessions: SessionManager = new SessionManager({
    send: (message) => connection.send(message),
    emit: (event) => {
      if (event.type === 'ended') {
        obstacles.stop();
        serviceClient.close();
      }
      if (event.type === 'screens') serviceClient.watch(watchedRect());
      sendToMainWindow(IPC.sessionEvent, event);
    },
    indicators,
    setAttention,
    canControl: () => capabilities().control,
    releaseInput: () => input.reset(),
    sharingEnded: () => void files.closeAll(),
    otp,
    relayOnly,
    listScreens,
  });
  const files: FileService = new FileService({
    fileSystem: new FileSystem({
      home: app.getPath('home'),
      places: usualFolders,
      trash: (path) => shell.trashItem(path),
    }),
    isAllowed: () => sessions.sharingAllowed,
    onActivity: (activity) => {
      sendToMainWindow(IPC.sessionEvent, {
        type: 'file-activity',
        activity,
      } satisfies SessionEvent);
    },
  });
  const clipboardSync = new ClipboardSync(
    {
      readText: () => clipboard.readText(),
      writeText: (text) => clipboard.writeText(text),
      readImage: async () => {
        if (!(await clipboard.has('image/png'))) return null;
        for (const item of await clipboard.read()) {
          if (!item.types.includes('image/png')) continue;
          return new Uint8Array(await (await item.getType('image/png')).arrayBuffer());
        }
        return null;
      },
      writeImage: (png) =>
        clipboard.write([
          new ClipboardItem({ 'image/png': new Blob([png.slice()], { type: 'image/png' }) }),
        ]),
      hasFormat: (format) => clipboard.has(`electron application/osclipboard;format="${format}"`),
    },
    () => sessions.sharingAllowed,
    (copied) =>
      sendToMainWindow(
        IPC.sessionEvent,
        (copied.kind === 'text'
          ? { type: 'clipboard', text: copied.text }
          : { type: 'clipboard-image', png: copied.png }) satisfies SessionEvent,
      ),
  );
  const contacts = new AddressBook(app.getPath('userData'));
  const deviceStatus = new DeviceStatusWatcher({
    deviceIds: async () => (await contacts.list()).map(({ deviceId }) => deviceId),
    send: (message) => connection.send(message),
    onChange: (online) => sendToMainWindow(IPC.contactsOnline, online),
  });
  const connection: ConnectionManager = new ConnectionManager({
    settings,
    secrets: new SecretStore(app.getPath('userData'), safeStorage),
    app: appInfo,
    onState: (state) => {
      sendToMainWindow(IPC.connectionChanged, state);
      const isTeacher = state.deviceId === null;
      if (state.status === 'online' && isTeacher) deviceStatus.start();
      else deviceStatus.stop();
    },
    onMessage: (message) => {
      if (message.type === 'device.status.result') deviceStatus.onResult(message.online);
      else sessions.handle(message);
    },
    onLost: (recoverable) => sessions.connectionLost(recoverable),
    onOnline: () => sessions.connectionRestored(),
  });

  setupPermissions(session.defaultSession, {
    contents: () => mainWindow?.webContents ?? null,
    screenId: () => sessions.activeScreenId,
  });
  let displaysTimer: NodeJS.Timeout | undefined;
  const displaysChanged = (): void => {
    clearTimeout(displaysTimer);
    displaysTimer = setTimeout(() => sessions.displaysChanged(), DISPLAYS_SETTLE_MS);
  };
  screen.on('display-added', displaysChanged);
  screen.on('display-removed', displaysChanged);
  screen.on('display-metrics-changed', displaysChanged);
  const handle = registerIpc(connection, sessions, indicators, input, files, clipboardSync);
  handle(IPC.getCapabilities, capabilities);
  handle(IPC.respondToSession, async (consent) => {
    const answer = ConsentSchema.nullable().parse(consent);
    const grant = await sessions.respond(answer);
    if (grant) obstacles.start();
    // The consent request said so only if the service was running (student-home.html).
    // Only if the student was told: the service could have started after the request was shown.
    if (
      grant &&
      answer?.windowsPrompts &&
      sessions.inputAllowed &&
      systemService.status === 'running'
    )
      serviceClient.open();
    return grant;
  });
  handle(IPC.changeService, async (action) => {
    const parsed = z.enum(['install', 'remove']).parse(action);
    if (sessions.busy) return { result: 'failed', status: systemService.status };
    return systemService.change(parsed);
  });
  handle(IPC.restartElevated, () => elevation.restart());
  handle(IPC.showElevationRequest, (visible) => {
    if (sessions.captureAllowed) setAttention(z.boolean().parse(visible));
  });
  const updater = createUpdater({
    isBusy: () => sessions.busy,
    onChange: (state) => sendToMainWindow(IPC.updateChanged, state),
  });
  updater?.start();
  handle(IPC.getUpdate, (): UpdateState => updater?.state ?? { status: 'none' });
  handle(IPC.installUpdate, () => updater?.install());
  handle(IPC.getOtp, () => otp.value);
  handle(IPC.renewOtp, () => otp.renew());
  handle(IPC.checkOtp, (input) => sessions.checkOtp(OtpSchema.parse(input)));
  registerAddressBookIpc(
    handle,
    contacts,
    () => mainWindow,
    () => void deviceStatus.refresh(),
  );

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
  app.on('will-quit', () => {
    updater?.stop();
    connection.stop();
  });
  void connection.restart();
}

/** Returns a function that adds more channels for the main window. */
function registerIpc(
  connection: ConnectionManager,
  sessions: SessionManager,
  indicators: SessionIndicators,
  input: InputController,
  files: FileService,
  clipboardSync: ClipboardSync,
): (channel: string, handler: (payload: unknown) => unknown) => void {
  const isMain = (event: IpcMainInvokeEvent | IpcMainEvent): boolean =>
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
  handle(IPC.requestPermission, isMain, (permission) =>
    requestPermission(z.enum(['screen', 'input']).parse(permission)),
  );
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
  handle(IPC.selectScreen, isMain, (id) => sessions.selectScreen(ScreenIdSchema.parse(id)));
  handle(IPC.getThumbnails, isMain, async () => {
    if (!sessions.captureAllowed) return [];
    const thumbnails = await captureThumbnails(sessions.visibleScreens.map(({ id }) => id));
    return sessions.captureAllowed ? thumbnails : [];
  });
  handle(IPC.setControlMode, isMain, (mode) => sessions.setMode(ControlModeSchema.parse(mode)));
  ipcMain.on(IPC.sendInput, (event, payload: unknown) => {
    if (!isMain(event) || !sessions.inputAllowed) return;
    const parsed = InputEventSchema.safeParse(payload);
    if (parsed.success) input.handle(parsed.data);
  });
  ipcMain.on(IPC.showPointer, (event, payload: unknown) => {
    if (!isMain(event)) return;
    const parsed = PointerMessageSchema.safeParse(payload);
    if (parsed.success) sessions.showPointer(parsed.data);
  });
  const handleMain = (channel: string, handler: (payload: unknown) => unknown): void =>
    handle(channel, isMain, handler);
  registerSharingIpc(handleMain, files, clipboardSync);
  handle(IPC.endSession, isMain, (payload) => {
    const reason = SessionEndReasonSchema.parse(payload);
    sessions.end(reason, reason === 'capture-failed' ? captureFailure() : undefined);
  });
  handle(IPC.setSessionInterrupted, isMain, (interrupted) =>
    sessions.setInterrupted(z.boolean().parse(interrupted)),
  );
  handle(IPC.sendSignal, isMain, (message) => sessions.signal(RtcMessageSchema.parse(message)));

  handle(IPC.getBannerInfo, isBanner, () => indicators.bannerInfo);
  handle(IPC.stopFromBanner, isBanner, () => sessions.stop());
  return handleMain;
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
