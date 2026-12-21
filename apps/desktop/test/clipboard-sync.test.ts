import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLIPBOARD_IMAGE_MAX_BYTES } from '@remote-desk/protocol';
import {
  CLIPBOARD_POLL_MS,
  ClipboardSync,
  IMAGE_POLL_EVERY,
  checkPng,
  type Copied,
} from '../main/clipboard-sync';

/** The first 33 bytes of a PNG: signature and IHDR. */
function png(width: number, height: number, extra = 0): Uint8Array {
  const bytes = new Uint8Array(33 + extra);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

function setup(initial = 'old password') {
  const system = {
    text: initial,
    image: null as Uint8Array | null,
    formats: [] as string[],
    writes: 0,
  };
  const permission = { granted: true };
  const copies: Copied[] = [];
  const sent: string[] = [];
  const images: Uint8Array[] = [];
  const sync = new ClipboardSync(
    {
      readText: async () => system.text,
      writeText: async (text) => {
        system.text = text;
        system.image = null;
        system.writes++;
      },
      readImage: async () => system.image,
      writeImage: async (image) => {
        system.image = image;
        system.text = '';
        system.writes++;
      },
      hasFormat: async (format) => system.formats.includes(format),
    },
    () => permission.granted,
    (copied) => {
      copies.push(copied);
      if (copied.kind === 'text') sent.push(copied.text);
      else images.push(copied.png);
    },
  );
  const wait = (times = 1): Promise<unknown> =>
    vi.advanceTimersByTimeAsync(CLIPBOARD_POLL_MS * times);
  const copy = async (text: string): Promise<void> => {
    system.text = text;
    await wait();
  };
  const copyImage = async (image: Uint8Array): Promise<void> => {
    system.image = image;
    system.text = '';
    await wait(IMAGE_POLL_EVERY + 1);
  };
  return { system, permission, sent, images, copies, sync, copy, copyImage, wait };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('ClipboardSync', () => {
  it('sends only what is copied while it is on', async () => {
    const { sent, sync, copy, wait } = setup();
    await copy('before');
    sync.setEnabled(true);
    await wait();
    await wait(3);
    expect(sent).toEqual([]);
    await copy('first');
    await wait(3);
    await copy('second');
    expect(sent).toEqual(['first', 'second']);
    sync.setEnabled(false);
    await copy('third');
    sync.setEnabled(true);
    await wait();
    await wait();
    expect(sent).toEqual(['first', 'second']);
  });

  it('does not send back what it has received', async () => {
    const { system, sent, sync, wait } = setup();
    sync.setEnabled(true);
    await wait();
    sync.apply('line 1\nline 2');
    await wait();
    expect(system.text.replaceAll('\r\n', '\n')).toBe('line 1\nline 2');
    await wait(3);
    expect(sent).toEqual([]);
    sync.apply('line 1\r\nline 2');
    await wait();
    expect(system.writes).toBe(1);
  });

  it('needs the permission in both directions', async () => {
    const { system, permission, sent, sync, copy, wait } = setup();
    sync.setEnabled(true);
    await wait();
    permission.granted = false;
    await copy('secret');
    sync.apply('injected');
    await wait();
    expect(system.text).toBe('secret');
    // Copied while it was not allowed: stays private afterwards too.
    permission.granted = true;
    await wait(2);
    expect(sent).toEqual([]);
  });

  it('keeps passwords of password managers and huge texts to itself', async () => {
    const { system, sent, sync, copy, wait } = setup();
    sync.setEnabled(true);
    await wait();
    system.formats = ['ExcludeClipboardContentFromMonitorProcessing'];
    await copy('hunter2');
    system.formats = [];
    await copy('x'.repeat(300_000));
    await copy('');
    expect(sent).toEqual([]);
    await copy('ok');
    expect(sent).toEqual(['ok']);
  });

  it('sends an image copied while it is on, but not one from before', async () => {
    const { system, images, sync, copyImage, wait } = setup();
    system.image = png(10, 10, 1);
    sync.setEnabled(true);
    await wait(IMAGE_POLL_EVERY * 2);
    expect(images).toEqual([]);
    const screenshot = png(1920, 1080, 2);
    await copyImage(screenshot);
    await wait(IMAGE_POLL_EVERY * 2);
    expect(images).toEqual([screenshot]);
  });

  it('applies an image and does not send it back', async () => {
    const { system, images, sent, sync, wait } = setup();
    sync.setEnabled(true);
    await wait();
    const image = png(800, 600, 3);
    sync.applyImage(image);
    await wait(IMAGE_POLL_EVERY * 2);
    expect(system.image).toBe(image);
    expect(images).toEqual([]);
    expect(sent).toEqual([]);
  });

  it('accepts only a PNG within the limits, and only when allowed', async () => {
    const { system, permission, sync, wait } = setup();
    sync.setEnabled(true);
    await wait();
    const broken = png(800, 600);
    broken[1] = 0;
    for (const image of [broken, png(20_000, 10), png(8000, 8000), png(0, 10)]) {
      sync.applyImage(image);
    }
    permission.granted = false;
    sync.applyImage(png(10, 10));
    await wait();
    expect(system.image).toBeNull();
    expect(checkPng(png(7680, 4320))).toBe(true);
    expect(checkPng(png(10, 10, CLIPBOARD_IMAGE_MAX_BYTES))).toBe(false);
  });

  it('does not send a huge image or one of a password manager', async () => {
    const { system, images, sync, copyImage, wait } = setup();
    sync.setEnabled(true);
    await wait();
    await copyImage(png(10, 10, CLIPBOARD_IMAGE_MAX_BYTES));
    system.formats = ['ExcludeClipboardContentFromMonitorProcessing'];
    await copyImage(png(10, 10, 5));
    expect(images).toEqual([]);
  });
});
