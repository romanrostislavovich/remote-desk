import { describe, expect, it, vi } from 'vitest';
import { CLIPBOARD_IMAGE_CHUNK_SIZE } from '@remote-desk/protocol';
import {
  ClipboardImageChannel,
  type ImageDataChannel,
} from '../renderer/src/app/rtc/clipboard-image-channel';

/** Two ends of a data channel that deliver in order. */
class FakeChannel {
  readyState: RTCDataChannelState = 'open';
  bufferedAmount = 0;
  bufferedAmountLowThreshold = 0;
  binaryType: BinaryType = 'blob';
  peer: FakeChannel | null = null;
  sent: unknown[] = [];
  /** Replaces what is delivered, for the checks of damaged images. */
  tamper: ((data: unknown) => unknown) | null = null;
  private listeners = new Map<string, Set<(event: { data: unknown }) => void>>();

  send(data: unknown): void {
    this.sent.push(data);
    const delivered = this.tamper ? this.tamper(data) : data;
    queueMicrotask(() => this.peer?.emit('message', delivered));
  }

  addEventListener(type: string, listener: (event: { data: unknown }) => void): void {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(listener);
  }

  removeEventListener(type: string, listener: (event: { data: unknown }) => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  emit(type: string, data: unknown): void {
    for (const listener of this.listeners.get(type) ?? []) listener({ data });
  }
}

function pair() {
  const a = new FakeChannel();
  const b = new FakeChannel();
  a.peer = b;
  b.peer = a;
  const received: Uint8Array[] = [];
  const sender = new ClipboardImageChannel(a as unknown as ImageDataChannel, () => undefined);
  const receiver = new ClipboardImageChannel(b as unknown as ImageDataChannel, (png) =>
    received.push(png),
  );
  return { a, b, sender, receiver, received };
}

const image = (bytes: number): Uint8Array => Uint8Array.from({ length: bytes }, (_, i) => i % 251);

describe('ClipboardImageChannel', () => {
  it('carries an image in pieces and checks it', async () => {
    const { a, sender, received } = pair();
    const png = image(CLIPBOARD_IMAGE_CHUNK_SIZE * 2 + 10);
    sender.send(png);
    await vi.waitFor(() => expect(received).toHaveLength(1));
    expect(received[0]).toEqual(png);
    expect(a.sent.filter((data) => data instanceof ArrayBuffer)).toHaveLength(3);
  });

  it('drops a damaged image', async () => {
    const { a, sender, received } = pair();
    a.tamper = (data) => {
      if (!(data instanceof ArrayBuffer)) return data;
      const copy = data.slice(0);
      const bytes = new Uint8Array(copy);
      bytes[10] = bytes[10]! ^ 1;
      return copy;
    };
    sender.send(image(1000));
    await vi.waitFor(() => expect(a.sent.at(-1)).toContain('image.end'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(received).toEqual([]);
  });

  it('keeps only the newest of two images', async () => {
    const { sender, received } = pair();
    sender.send(image(CLIPBOARD_IMAGE_CHUNK_SIZE * 3));
    const newer = image(500).reverse();
    sender.send(newer);
    await vi.waitFor(() => expect(received.length).toBeGreaterThan(0));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(received).toEqual([newer]);
  });

  it('ignores pieces that do not belong to the image and images that are too long', async () => {
    const { a, b, received } = pair();
    const send = (data: unknown): void => b.emit('message', data);
    send(JSON.stringify({ type: 'image.start', id: 5, bytes: 4, sha256: 'a'.repeat(64) }));
    const piece = new Uint8Array(4 + 8);
    new DataView(piece.buffer).setUint32(0, 5);
    send(piece.buffer);
    send(JSON.stringify({ type: 'image.end', id: 5 }));
    send('not json');
    send(JSON.stringify({ type: 'image.start', id: 6, bytes: 10 ** 9, sha256: 'a'.repeat(64) }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(received).toEqual([]);
    expect(a.sent).toEqual([]);
  });
});
