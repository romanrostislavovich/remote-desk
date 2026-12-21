import { createHash } from 'node:crypto';
import {
  CLIPBOARD_IMAGE_MAX_BYTES,
  CLIPBOARD_IMAGE_MAX_PIXELS,
  CLIPBOARD_IMAGE_MAX_SIDE,
  CLIPBOARD_MAX_BYTES,
} from '@remote-desk/protocol';

export const CLIPBOARD_POLL_MS = 300;
/** An image is more work to look at than text: every this many checks. */
export const IMAGE_POLL_EVERY = 3;

/** Password managers mark what they copy; such text stays on this computer. */
const PRIVATE_FORMATS = [
  'ExcludeClipboardContentFromMonitorProcessing',
  'org.nspasteboard.ConcealedType',
  'org.nspasteboard.TransientType',
];

export interface SystemClipboard {
  readText(): Promise<string>;
  writeText(text: string): Promise<void>;
  /** The image as PNG; null without one. */
  readImage(): Promise<Uint8Array | null>;
  /** A PNG that `checkPng` has accepted. */
  writeImage(png: Uint8Array): Promise<void>;
  /** Whether it contains data of this OS format. */
  hasFormat(format: string): Promise<boolean>;
}

export type Copied = { kind: 'text'; text: string } | { kind: 'image'; png: Uint8Array };

interface Known {
  text: string;
  /** SHA-256 of the PNG. Null: no image, or not looked at yet (`imageSeen`). */
  image: string | null;
  imageSeen: boolean;
}

/**
 * Watches the clipboard of this computer and applies text and images from the other one. Only
 * what is copied while the sync is on is sent: what was in the clipboard before stays private.
 */
export class ClipboardSync {
  private enabled = false;
  private timer: NodeJS.Timeout | undefined;
  private queue: Promise<void> = Promise.resolve();
  private busy = false;
  private checks = 0;
  /** What the other side knows already; null until the first look at the clipboard. */
  private known: Known | null = null;

  constructor(
    private readonly clipboard: SystemClipboard,
    /** Asked every time. */
    private readonly isAllowed: () => boolean,
    private readonly onCopied: (copied: Copied) => void,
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
      if (normalized !== current) {
        await this.clipboard.writeText(
          process.platform === 'win32' ? toWindows(normalized) : normalized,
        );
      }
      await this.remember(); // do not send it back
    });
  }

  /**
   * An image copied on the other computer. The renderer has decoded it in its sandbox and encoded
   * the pixels again, so this is a PNG of our own encoder; only its header is checked here.
   */
  applyImage(png: Uint8Array): void {
    this.enqueue(async () => {
      if (!this.isActive() || !checkPng(png)) return;
      await this.clipboard.writeImage(png);
      await this.remember(); // do not send it back
    });
  }

  private isActive(): boolean {
    return this.enabled && this.isAllowed();
  }

  private async remember(): Promise<void> {
    this.known = {
      text: normalize(await this.clipboard.readText()),
      image: fingerprint(await this.clipboard.readImage()),
      imageSeen: true,
    };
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
    const previous = this.known;
    const text = normalize(await this.clipboard.readText());
    const lookAtImage = !previous?.imageSeen || this.checks++ % IMAGE_POLL_EVERY === 0;
    const png = lookAtImage ? await this.clipboard.readImage() : null;
    const image = lookAtImage ? fingerprint(png) : (previous?.image ?? null);
    this.known = { text, image, imageSeen: (previous?.imageSeen ?? false) || lookAtImage };
    if (!previous) return;

    const textChanged = text !== previous.text && text !== '';
    const imageChanged = previous.imageSeen && image !== previous.image && image !== null;
    if (!textChanged && !imageChanged) return;
    for (const format of PRIVATE_FORMATS) {
      if (await this.clipboard.hasFormat(format)) return;
    }
    if (textChanged) {
      if (Buffer.byteLength(JSON.stringify(text)) > CLIPBOARD_MAX_BYTES) return;
      if (this.isActive()) this.onCopied({ kind: 'text', text });
      return;
    }
    if (!png || png.byteLength > CLIPBOARD_IMAGE_MAX_BYTES) return;
    if (this.isActive()) this.onCopied({ kind: 'image', png });
  }
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** A PNG within the limits: the signature and the size in its first chunk (IHDR). */
export function checkPng(png: Uint8Array): boolean {
  if (png.byteLength < 33 || png.byteLength > CLIPBOARD_IMAGE_MAX_BYTES) return false;
  if (PNG_SIGNATURE.some((byte, i) => png[i] !== byte)) return false;
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  if (String.fromCharCode(...png.subarray(12, 16)) !== 'IHDR') return false;
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  const side = (value: number): boolean => value > 0 && value <= CLIPBOARD_IMAGE_MAX_SIDE;
  return side(width) && side(height) && width * height <= CLIPBOARD_IMAGE_MAX_PIXELS;
}

function fingerprint(png: Uint8Array | null): string | null {
  return png ? createHash('sha256').update(png).digest('hex') : null;
}

/** Windows and macOS end lines differently, which must not look like a change. */
function normalize(text: string): string {
  return text.replaceAll('\r\n', '\n');
}

function toWindows(text: string): string {
  return text.replaceAll('\n', '\r\n');
}
