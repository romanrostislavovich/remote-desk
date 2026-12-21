import {
  BrowserWindow,
  globalShortcut,
  screen,
  type BrowserWindowConstructorOptions,
} from 'electron';
import type { ControlMode, PointerMessage } from '@remote-desk/protocol';
import { IPC, type BannerInfo } from '../shared/api';
import { clampBanner, initialBannerBounds } from './banner-position';
import type { Indicators } from './session-manager';

const BANNER_SIZE = { width: 680, height: 48 };
/** The first one that is not taken by another app is used and shown on the banner. */
const HOTKEYS = ['Ctrl+Alt+Shift+Q', 'Ctrl+Alt+Shift+X', 'Ctrl+Alt+Shift+F12'];

const OVERLAY: BrowserWindowConstructorOptions = {
  show: false,
  frame: false,
  transparent: true,
  hasShadow: false,
  resizable: false,
  minimizable: false,
  maximizable: false,
  fullscreenable: false,
  skipTaskbar: true,
  alwaysOnTop: true,
  enableLargerThanScreen: true,
};

export interface SessionIndicatorsOptions {
  webPreferences: Electron.WebPreferences;
  load: (window: BrowserWindow, view: 'banner' | 'frame') => Promise<void>;
  /** The student pressed the hotkey or the banner is gone. */
  onStop: () => void;
}

/** Amber frame around every monitor (bright on the one the teacher sees), the banner and the global disconnect hotkey. */
export class SessionIndicators implements Indicators {
  private info: BannerInfo | null = null;
  private banner: BrowserWindow | null = null;
  private bannerLoaded: Promise<void> = Promise.resolve();
  private frames: { screenId: string; window: BrowserWindow }[] = [];
  private activeScreen: string | null = null;
  private visible = false;

  constructor(private readonly options: SessionIndicatorsOptions) {
    const refresh = (): void => {
      if (!this.visible) return;
      this.createFrames().catch(() => this.options.onStop());
      this.banner?.setBounds(initialBannerBounds(screen.getPrimaryDisplay().workArea, BANNER_SIZE));
    };
    screen.on('display-added', refresh);
    screen.on('display-removed', refresh);
    screen.on('display-metrics-changed', refresh);
  }

  get bannerInfo(): BannerInfo | null {
    return this.info;
  }

  ownsBanner(contents: Electron.WebContents): boolean {
    return this.banner?.webContents === contents;
  }

  prepare(teacherName: string): void {
    this.hide();
    const hotkey = HOTKEYS.find((key) => globalShortcut.register(key, this.options.onStop));
    if (!hotkey) return; // show() will refuse
    this.info = { teacherName, hotkey, mode: 'view-only', reconnecting: false };

    const banner = new BrowserWindow({
      ...OVERLAY,
      ...initialBannerBounds(screen.getPrimaryDisplay().workArea, BANNER_SIZE),
      title: 'RemoteDesk',
      webPreferences: this.options.webPreferences,
    });
    this.keepOnTop(banner);
    // hide() forgets the window before destroying it, so this only fires for other causes.
    const stopped = (): void => {
      if (this.banner === banner) this.options.onStop();
    };
    banner.on('closed', stopped);
    banner.webContents.on('render-process-gone', stopped);
    banner.on('moved', () => {
      const bounds = banner.getBounds();
      const { workArea } = screen.getDisplayMatching(bounds);
      const clamped = clampBanner(bounds, workArea);
      if (clamped.x !== bounds.x || clamped.y !== bounds.y) banner.setBounds(clamped);
    });
    this.banner = banner;
    this.bannerLoaded = this.options.load(banner, 'banner');
    // Handled in show(); avoids an unhandled rejection if the student declines.
    this.bannerLoaded.catch(() => undefined);
  }

  setMode(mode: ControlMode): void {
    if (mode !== 'control') this.clearPointer();
    if (!this.info) return;
    this.info = { ...this.info, mode };
    this.banner?.webContents.send(IPC.bannerInfoChanged, this.info);
  }

  setReconnecting(reconnecting: boolean): void {
    if (!this.info) return;
    this.info = { ...this.info, reconnecting };
    this.banner?.webContents.send(IPC.bannerInfoChanged, this.info);
  }

  setScreen(screenId: string): void {
    if (screenId !== this.activeScreen) this.clearPointer();
    this.activeScreen = screenId;
    for (const frame of this.frames) {
      // A frame that is still loading gets its style when it is ready.
      if (frame.window.webContents.isLoading()) continue;
      this.styleFrame(frame).catch(() => undefined); // closed in the meantime
    }
  }

  /** Drawn by session-frame.js in the frame of that monitor; the numbers are checked already. */
  showPointer(message: PointerMessage): void {
    if (message.type === 'pointer.hide') {
      this.runInFrames(this.frames, 'rdPointer.hide()');
      return;
    }
    const frames = this.frames.filter(({ screenId }) => screenId === message.screenId);
    const call =
      message.type === 'pointer.laser'
        ? `rdPointer.laser(${message.x}, ${message.y})`
        : `rdPointer.stroke(${message.stroke}, ${JSON.stringify(message.points)}, ${message.end})`;
    this.runInFrames(frames, call);
  }

  private clearPointer(): void {
    this.runInFrames(this.frames, 'rdPointer.clear()');
  }

  private runInFrames(frames: { window: BrowserWindow }[], code: string): void {
    for (const { window } of frames) {
      if (window.isDestroyed() || window.webContents.isLoading()) continue;
      window.webContents.executeJavaScript(`window.rdPointer && ${code}`).catch(() => undefined);
    }
  }

  async show(mode: ControlMode, screenId: string): Promise<void> {
    const banner = this.banner;
    if (!banner) throw new Error('No disconnect hotkey is available');
    this.visible = true;
    this.activeScreen = screenId;
    await Promise.all([this.bannerLoaded, this.createFrames()]);
    if (this.banner !== banner) return; // hidden in the meantime
    this.setMode(mode);
    banner.showInactive();
    banner.moveTop();
  }

  hide(): void {
    this.visible = false;
    this.info = null;
    for (const key of HOTKEYS) globalShortcut.unregister(key);
    const { banner } = this;
    this.banner = null;
    banner?.destroy();
    this.destroyFrames();
  }

  private async createFrames(): Promise<void> {
    this.destroyFrames();
    const frames = screen.getAllDisplays().map((display) => {
      const window = new BrowserWindow({
        ...OVERLAY,
        ...display.bounds,
        focusable: false,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
      });
      // With mixed DPI the constructor may scale the size for the wrong monitor.
      window.setBounds(display.bounds);
      window.setIgnoreMouseEvents(true);
      this.keepOnTop(window);
      return { screenId: String(display.id), window };
    });
    this.frames = frames;
    await Promise.all(
      frames.map(async (frame) => {
        try {
          await this.options.load(frame.window, 'frame');
          await this.styleFrame(frame);
        } catch (err) {
          if (frame.window.isDestroyed()) return; // replaced or hidden while loading
          throw err;
        }
        if (!frame.window.isDestroyed()) frame.window.showInactive();
      }),
    );
    this.banner?.moveTop();
  }

  private async styleFrame(frame: { screenId: string; window: BrowserWindow }): Promise<void> {
    const seen = frame.screenId === this.activeScreen;
    await frame.window.webContents.executeJavaScript(
      `document.body.classList.toggle('idle', ${!seen})`,
    );
  }

  private destroyFrames(): void {
    for (const { window } of this.frames) window.destroy();
    this.frames = [];
  }

  private keepOnTop(window: BrowserWindow): void {
    window.setAlwaysOnTop(true, 'screen-saver');
    if (process.platform === 'darwin') {
      window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    }
  }
}
