import {
  CLIPBOARD_IMAGE_CHUNK_SIZE,
  CLIPBOARD_IMAGE_MAX_BYTES,
  CLIPBOARD_IMAGE_MAX_PIXELS,
  CLIPBOARD_IMAGE_MAX_SIDE,
  ClipboardImageMessageSchema,
  type ClipboardImageMessage,
} from '@remote-desk/protocol';

const HEADER_SIZE = 4;
/** Above this, wait for the channel to send what it has. */
const BUFFER_HIGH = 1024 * 1024;
const BUFFER_LOW = 256 * 1024;

/** What the channel needs of an `RTCDataChannel`; a fake one in the tests. */
export type ImageDataChannel = Pick<
  RTCDataChannel,
  | 'readyState'
  | 'bufferedAmount'
  | 'bufferedAmountLowThreshold'
  | 'binaryType'
  | 'send'
  | 'addEventListener'
  | 'removeEventListener'
>;

interface Incoming {
  id: number;
  bytes: number;
  sha256: string;
  parts: Uint8Array[];
  received: number;
}

/**
 * Copied images on their own data channel (see `CLIPBOARD_IMAGE_CHANNEL`). Whether they may be
 * sent or applied is decided by the main process; this only carries them.
 */
export class ClipboardImageChannel {
  private nextId = 1;
  /** The image being sent; a newer one stops it. */
  private sendingId = 0;
  private incoming: Incoming | null = null;
  private closed = false;

  constructor(
    private readonly channel: ImageDataChannel,
    private readonly onImage: (png: Uint8Array) => void,
  ) {
    channel.binaryType = 'arraybuffer';
    channel.bufferedAmountLowThreshold = BUFFER_LOW;
    channel.addEventListener('message', (event) => this.onMessage(event.data));
  }

  send(png: Uint8Array): void {
    if (png.byteLength === 0 || png.byteLength > CLIPBOARD_IMAGE_MAX_BYTES) return;
    const id = this.nextId++;
    this.sendingId = id;
    void this.sendImage(id, png).catch((err: unknown) =>
      console.warn('A copied image was not sent', err),
    );
  }

  close(): void {
    this.closed = true;
    this.sendingId = 0;
    this.incoming = null;
  }

  private async sendImage(id: number, png: Uint8Array): Promise<void> {
    const sha256 = await sha256Hex(png);
    if (!this.isSending(id)) return;
    this.sendText({ type: 'image.start', id, bytes: png.byteLength, sha256 });
    for (let at = 0; at < png.byteLength; at += CLIPBOARD_IMAGE_CHUNK_SIZE) {
      await this.drain();
      if (!this.isSending(id)) return; // a newer image has started
      const piece = png.subarray(at, at + CLIPBOARD_IMAGE_CHUNK_SIZE);
      const message = new Uint8Array(HEADER_SIZE + piece.byteLength);
      new DataView(message.buffer).setUint32(0, id);
      message.set(piece, HEADER_SIZE);
      this.channel.send(message.buffer);
    }
    if (this.isSending(id)) this.sendText({ type: 'image.end', id });
  }

  private isSending(id: number): boolean {
    return !this.closed && this.sendingId === id && this.channel.readyState === 'open';
  }

  private sendText(message: ClipboardImageMessage): void {
    this.channel.send(JSON.stringify(message));
  }

  private drain(): Promise<void> {
    if (this.channel.bufferedAmount < BUFFER_HIGH) return Promise.resolve();
    return new Promise((resolve) => {
      const done = (): void => {
        this.channel.removeEventListener('bufferedamountlow', done);
        this.channel.removeEventListener('close', done);
        resolve();
      };
      this.channel.addEventListener('bufferedamountlow', done);
      this.channel.addEventListener('close', done);
    });
  }

  private onMessage(data: unknown): void {
    if (this.closed) return;
    if (typeof data === 'string') return this.onText(data);
    if (!(data instanceof ArrayBuffer) || data.byteLength <= HEADER_SIZE) return;
    const id = new DataView(data).getUint32(0);
    const incoming = this.incoming;
    if (incoming?.id !== id) return; // of an image that a newer one has replaced
    const piece = new Uint8Array(data, HEADER_SIZE);
    if (incoming.received + piece.byteLength > incoming.bytes) {
      this.incoming = null;
      return;
    }
    incoming.parts.push(piece);
    incoming.received += piece.byteLength;
  }

  private onText(data: string): void {
    let message: ClipboardImageMessage;
    try {
      message = ClipboardImageMessageSchema.parse(JSON.parse(data));
    } catch {
      console.warn('Ignored an unknown clipboard image message');
      return;
    }
    if (message.type === 'image.start') {
      const { id, bytes, sha256 } = message;
      this.incoming = { id, bytes, sha256, parts: [], received: 0 };
      return;
    }
    const incoming = this.incoming;
    if (incoming?.id !== message.id) return;
    this.incoming = null;
    if (incoming.received !== incoming.bytes) return;
    const png = new Uint8Array(incoming.bytes);
    let at = 0;
    for (const part of incoming.parts) {
      png.set(part, at);
      at += part.byteLength;
    }
    void sha256Hex(png).then((hash) => {
      if (hash === incoming.sha256 && !this.closed) this.onImage(png);
      else console.warn('A copied image arrived damaged');
    });
  }
}

async function sha256Hex(data: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', data.slice());
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Decodes a received PNG here, in the sandbox, and encodes the pixels again: the main process,
 * which puts it into the clipboard, then never parses a PNG made by somebody else.
 */
export async function reencodePng(png: Uint8Array): Promise<Uint8Array | null> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(new Blob([png.slice()], { type: 'image/png' }));
  } catch {
    return null;
  }
  try {
    const { width, height } = bitmap;
    const fits = (side: number): boolean => side > 0 && side <= CLIPBOARD_IMAGE_MAX_SIDE;
    if (!fits(width) || !fits(height) || width * height > CLIPBOARD_IMAGE_MAX_PIXELS) return null;
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.drawImage(bitmap, 0, 0);
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    if (blob.size > CLIPBOARD_IMAGE_MAX_BYTES) return null;
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    bitmap.close();
  }
}
