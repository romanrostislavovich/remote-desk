import { CLIPBOARD_MAX_BYTES } from '@remote-desk/protocol';

export const CLIPBOARD_POLL_MS = 300;

/** Password managers mark what they copy; such text stays on this computer. */
const PRIVATE_FORMATS = [
  'ExcludeClipboardContentFromMonitorProcessing',
  'org.nspasteboard.ConcealedType',
  'org.nspasteboard.TransientType',
];

export interface SystemClipboard {
  readText(): Promise<string>;
  writeText(text: string): Promise<void>;
  /** Whether it contains data of this OS format. */
  hasFormat(format: string): Promise<boolean>;
}

/**
 * Watches the clipboard of this computer and applies the text from the other one. Only text that
 * is copied while the sync is on is sent: what was in the clipboard before stays private.
 */
export class ClipboardSync {
  private enabled = false;
  private timer: NodeJS.Timeout | undefined;
  private queue: Promise<void> = Promise.resolve();
  private busy = false;
  /** What the other side knows already; null until the first look at the clipboard. */
  private known: string | null = null;

  constructor(
    private readonly clipboard: SystemClipboard,
    /** Asked every time. */
    private readonly isAllowed: () => boolean,
    private readonly onCopied: (text: string) => void,
  ) {}

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    clearInterval(this.timer);
    this.enqueue(async () => {
      this.known = null;
    });
    if (!enabled) return;
    this.enqueue(() => this.check());
    this.timer = setInterval(() => {
      if (!this.busy) this.enqueue(() => this.check());
    }, CLIPBOARD_POLL_MS);
  }

  /** Text copied on the other computer. */
  apply(text: string): void {
    this.enqueue(async () => {
      if (!this.isActive()) return;
      const normalized = normalize(text);
      const current = normalize(await this.clipboard.readText());
      if (!this.isActive()) return;
      this.known = normalized; // do not send it back
      if (normalized === current) return;
      await this.clipboard.writeText(
        process.platform === 'win32' ? toWindows(normalized) : normalized,
      );
    });
  }

  private isActive(): boolean {
    return this.enabled && this.isAllowed();
  }

  /** The clipboard is asynchronous, so everything is done strictly one after another. */
  private enqueue(task: () => Promise<void>): void {
    this.busy = true;
    const queue = this.queue.then(task).catch((err: unknown) => {
      // Another program may hold the clipboard for a moment; the next check tries again.
      console.warn('Clipboard is not available', err);
    });
    this.queue = queue;
    void queue.then(() => {
      if (this.queue === queue) this.busy = false;
    });
  }

  private async check(): Promise<void> {
    if (!this.isActive()) {
      this.known = null;
      return;
    }
    const text = normalize(await this.clipboard.readText());
    const changed = this.known !== null && text !== this.known;
    this.known = text;
    if (!changed || !text) return;
    if (Buffer.byteLength(JSON.stringify(text)) > CLIPBOARD_MAX_BYTES) return;
    for (const format of PRIVATE_FORMATS) {
      if (await this.clipboard.hasFormat(format)) return;
    }
    if (this.isActive()) this.onCopied(text);
  }
}

/** Windows and macOS end lines differently, which must not look like a change. */
function normalize(text: string): string {
  return text.replaceAll('\r\n', '\n');
}

function toWindows(text: string): string {
  return text.replaceAll('\n', '\r\n');
}
