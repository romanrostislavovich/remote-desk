import type { UpdateState } from '../shared/api';

const FIRST_CHECK_MS = 5_000;
const CHECK_INTERVAL_MS = 4 * 60 * 60_000;

export interface UpdaterOptions {
  /** The newer version, or null. */
  check: () => Promise<string | null>;
  /** Downloads and verifies it; resolves to the path of the installer. */
  download: (onProgress: (percent: number) => void) => Promise<string>;
  /** Starts the installer; false if the user has refused the Windows prompt. */
  install: (path: string) => Promise<boolean>;
  /** Without a signature macOS cannot update the app: the user downloads it from this page. */
  openPage: ((version: string) => void) | null;
  /** Never in the middle of a lesson. */
  isBusy: () => boolean;
  onChange: (state: UpdateState) => void;
  quit: () => void;
}

/** Tells about a new version and installs it only after a click. */
export class Updater {
  private current: UpdateState = { status: 'none' };
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly options: UpdaterOptions) {}

  get state(): UpdateState {
    return this.current;
  }

  start(): void {
    this.timer = setTimeout(() => {
      void this.check();
      this.timer = setInterval(() => void this.check(), CHECK_INTERVAL_MS);
    }, FIRST_CHECK_MS);
  }

  stop(): void {
    clearTimeout(this.timer);
  }

  async check(): Promise<void> {
    if (this.current.status === 'downloading') return;
    try {
      const version = await this.options.check();
      if (this.isDownloading()) return; // started by a click meanwhile
      if (!version) this.set({ status: 'none' });
      else if (this.current.status === 'none' || this.current.version !== version) {
        this.set({ status: 'available', version, manual: this.options.openPage !== null });
      }
    } catch (err) {
      // No network or no releases yet: not worth telling the user.
      console.warn('Could not check for updates', err instanceof Error ? err.message : err);
    }
  }

  async install(): Promise<void> {
    const { current, options } = this;
    if (current.status !== 'available' && current.status !== 'failed') return;
    const { version } = current;
    if (options.openPage) return options.openPage(version);
    if (options.isBusy()) return;
    try {
      this.set({ status: 'downloading', version, percent: 0 });
      const path = await options.download((percent) =>
        this.set({ status: 'downloading', version, percent: Math.floor(percent) }),
      );
      // A session may have started during the download.
      if (options.isBusy()) return this.set({ status: 'available', version, manual: false });
      if (await options.install(path)) return options.quit();
    } catch (err) {
      console.error('The update failed', err);
    }
    this.set({ status: 'failed', version });
  }

  private isDownloading(): boolean {
    return this.current.status === 'downloading';
  }

  private set(state: UpdateState): void {
    this.current = state;
    this.options.onChange(state);
  }
}
