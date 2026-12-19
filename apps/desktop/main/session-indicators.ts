import {
  BrowserWindow,
  globalShortcut,
  screen,
  type BrowserWindowConstructorOptions,
} from 'electron';
import type { ControlMode } from '@remote-desk/protocol';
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

/** Amber frame around every monitor, the banner and the global disconnect hotkey. */
export class SessionIndicators implements Indicators {
  private info: BannerInfo | null = null;
  private banner: BrowserWindow | null = null;
  private bannerLoaded: Promise<void> = Promise.resolve();
  private frames: BrowserWindow[] = [];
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
    this.info = { teacherName, hotkey, mode: 'view-only' };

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
    if (!this.info) return;
    this.info = { ...this.info, mode };
    this.banner?.webContents.send(IPC.bannerInfoChanged, this.info);
  }

  async show(mode: ControlMode): Promise<void> {
    const banner = this.banner;
    if (!banner) throw new Error('No disconnect hotkey is available');
    this.visible = true;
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
      const frame = new BrowserWindow({
        ...OVERLAY,
        ...display.bounds,
        focusable: false,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
      });
      // With mixed DPI the constructor may scale the size for the wrong monitor.
      frame.setBounds(display.bounds);
      frame.setIgnoreMouseEvents(true);
      this.keepOnTop(frame);
      return frame;
    });
    this.frames = frames;
    await Promise.all(
      frames.map(async (frame) => {
        try {
          await this.options.load(frame, 'frame');
        } catch (err) {
          if (frame.isDestroyed()) return; // replaced or hidden while loading
          throw err;
        }
        if (!frame.isDestroyed()) frame.showInactive();
      }),
    );
    this.banner?.moveTop();
  }

  private destroyFrames(): void {
    for (const frame of this.frames) frame.destroy();
    this.frames = [];
  }

  private keepOnTop(window: BrowserWindow): void {
    window.setAlwaysOnTop(true, 'screen-saver');
    if (process.platform === 'darwin') {
      window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    }
  }
}
