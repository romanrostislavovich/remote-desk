import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Hello, ServerMessage } from '@remote-desk/protocol';
import { ConnectionManager } from '../main/connection-manager';
import { SecretStore, type SecretCipher } from '../main/secret-store';
import { SettingsStore } from '../main/settings-store';
import { retryDelay } from '../main/signaling-client';
import type { ConnectionState } from '../shared/api';

const cipher: SecretCipher = {
  isEncryptionAvailable: () => true,
  encryptString: (text) => Buffer.from(text.split('').reverse().join('')),
  decryptString: (data) => data.toString().split('').reverse().join(''),
};

/** Scripted server side of a WebSocket. */
class FakeSocket extends EventTarget {
  static all: FakeSocket[] = [];
  readonly hello: Promise<Hello>;
  private resolveHello!: (hello: Hello) => void;

  constructor(readonly url: string) {
    super();
    this.hello = new Promise((resolve) => (this.resolveHello = resolve));
    FakeSocket.all.push(this);
    queueMicrotask(() => this.dispatchEvent(new Event('open')));
  }
  send(data: string): void {
    const message = JSON.parse(data) as Hello;
    if (message.type === 'hello') this.resolveHello(message);
  }
  close(): void {}
  receive(message: ServerMessage): void {
    this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(message) }));
  }
  drop(code = 1006): void {
    this.dispatchEvent(Object.assign(new Event('close'), { code }));
  }
}

describe('ConnectionManager', () => {
  let dir: string;
  let manager: ConnectionManager;
  let settings: SettingsStore;
  let states: ConnectionState[];
  const onLost = vi.fn();
  const onOnline = vi.fn();

  const status = (): string => states.at(-1)?.status ?? 'none';
  const socket = async (index: number): Promise<FakeSocket> => {
    await vi.waitFor(() => expect(FakeSocket.all.length).toBe(index + 1), { timeout: 3000 });
    return FakeSocket.all[index]!;
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'remote-desk-'));
    FakeSocket.all = [];
    states = [];
    onLost.mockClear();
    onOnline.mockClear();
    settings = new SettingsStore(dir);
    manager = new ConnectionManager({
      settings,
      secrets: new SecretStore(dir, cipher),
      app: { version: '0.0.0', platform: 'windows', profile: null },
      onState: (state) => states.push(state),
      onMessage: () => undefined,
      onLost,
      onOnline,
      createSocket: (url) => new FakeSocket(url) as unknown as WebSocket,
    });
  });
  afterEach(() => {
    manager.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it('keeps the same student identity between connections', async () => {
    await manager.restart();
    const first = await (await socket(0)).hello;
    expect(first).toMatchObject({ role: 'student' });
    FakeSocket.all[0]!.receive({ type: 'hello.ok' });
    expect(status()).toBe('online');
    await manager.restart();
    expect(await (await socket(1)).hello).toEqual(first);
  });

  it('takes a new id when the current one belongs to another device', async () => {
    await manager.restart();
    const first = await (await socket(0)).hello;
    FakeSocket.all[0]!.receive({ type: 'error', code: 'ID_TAKEN', message: '' });
    const second = await (await socket(1)).hello;
    expect(second).not.toMatchObject({ deviceId: (first as { deviceId: string }).deviceId });
    FakeSocket.all[1]!.receive({ type: 'hello.ok' });
    expect(states.at(-1)).toMatchObject({
      status: 'online',
      deviceId: (second as { deviceId: string }).deviceId,
    });
  });

  it('lets the session wait and reconnects when the connection drops', async () => {
    await manager.restart();
    await (
      await socket(0)
    ).hello;
    FakeSocket.all[0]!.receive({ type: 'hello.ok' });
    expect(onOnline).toHaveBeenCalledTimes(1);
    onLost.mockClear();
    FakeSocket.all[0]!.drop();
    expect(status()).toBe('offline');
    expect(onLost).toHaveBeenCalledWith(true);
    await (
      await socket(1)
    ).hello;
    FakeSocket.all[1]!.receive({ type: 'hello.ok' });
    expect(onOnline).toHaveBeenCalledTimes(2);
    onLost.mockClear();
    manager.stop();
    expect(onLost).toHaveBeenCalledWith(false);
  });

  it('asks the teacher for a name and a key before connecting', async () => {
    await settings.update({ mode: 'teacher' });
    await manager.restart();
    expect(status()).toBe('setup-required');
    await settings.update({ displayName: 'Anna', serverUrl: 'ws://10.0.0.1:8080/' });
    await manager.setTeacherKey('the-teacher-key');
    const s = await socket(0);
    expect(s.url).toBe('ws://10.0.0.1:8080/ws');
    expect(await s.hello).toMatchObject({ teacherKey: 'the-teacher-key', teacherName: 'Anna' });
    expect(states.at(-1)).toMatchObject({ hasTeacherKey: true, deviceId: null });
  });

  it('does not retry with a wrong teacher key', async () => {
    await settings.update({ mode: 'teacher', displayName: 'Anna' });
    await manager.setTeacherKey('wrong');
    await (
      await socket(0)
    ).hello;
    FakeSocket.all[0]!.receive({ type: 'error', code: 'BAD_TEACHER_KEY', message: '' });
    await vi.waitFor(() => expect(status()).toBe('rejected'));
    await new Promise((resolve) => setTimeout(resolve, 1100));
    expect(FakeSocket.all).toHaveLength(1);
  });
});

describe('SecretStore', () => {
  it('never writes plain text and stays in memory without encryption', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'remote-desk-'));
    try {
      const store = new SecretStore(dir, cipher);
      await Promise.all([store.set('a', 'top-secret'), store.set('b', 'other')]);
      const file = join(dir, 'secrets.json');
      expect(readFileSync(file, 'utf8')).not.toContain('top-secret');
      const reopened = new SecretStore(dir, cipher);
      expect(await reopened.get('a')).toBe('top-secret');
      expect(await reopened.get('b')).toBe('other');

      const before = readFileSync(file, 'utf8');
      const memory = new SecretStore(dir, { ...cipher, isEncryptionAvailable: () => false });
      await memory.set('c', 'plain');
      expect(await memory.get('c')).toBe('plain');
      expect(readFileSync(file, 'utf8')).toBe(before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('retryDelay', () => {
  it('grows up to 30 seconds', () => {
    expect(retryDelay(0, 0)).toBe(500);
    expect(retryDelay(0, 1)).toBe(1000);
    expect(retryDelay(20, 1)).toBe(30_000);
  });
});
