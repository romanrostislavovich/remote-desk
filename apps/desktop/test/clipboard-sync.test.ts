import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLIPBOARD_POLL_MS, ClipboardSync } from '../main/clipboard-sync';

function setup(initial = 'old password') {
  const system = { text: initial, formats: [] as string[], writes: 0 };
  const permission = { granted: true };
  const sent: string[] = [];
  const sync = new ClipboardSync(
    {
      readText: async () => system.text,
      writeText: async (text) => {
        system.text = text;
        system.writes++;
      },
      hasFormat: async (format) => system.formats.includes(format),
    },
    () => permission.granted,
    (text) => sent.push(text),
  );
  const wait = (times = 1): Promise<unknown> =>
    vi.advanceTimersByTimeAsync(CLIPBOARD_POLL_MS * times);
  const copy = async (text: string): Promise<void> => {
    system.text = text;
    await wait();
  };
  return { system, permission, sent, sync, copy, wait };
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
});
