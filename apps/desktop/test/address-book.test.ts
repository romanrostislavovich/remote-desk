import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AddressBook } from '../main/address-book';
import { DEVICE_STATUS_INTERVAL_MS, DeviceStatusWatcher } from '../main/device-status-watcher';

const IVAN = '123456789';
const OLHA = '987654321';

describe('address book', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'rd-book-'));
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(dir, { recursive: true });
  });

  it('remembers students after a session and keeps what the teacher has written', async () => {
    const book = new AddressBook(dir);
    expect(await book.connected(IVAN, 'ivan-pc')).toMatchObject([{ name: 'ivan-pc', note: '' }]);
    await book.save({ deviceId: IVAN, name: 'Ivan', note: 'Mondays' });
    await book.connected(IVAN, 'another name');

    const [contact] = await new AddressBook(dir).list();
    expect(contact).toMatchObject({ deviceId: IVAN, name: 'Ivan', note: 'Mondays' });
    expect(contact?.lastConnected).toBeGreaterThan(0);
    expect(await book.remove(IVAN)).toEqual([]);
  });

  it('does not lose changes made at the same time', async () => {
    const book = new AddressBook(dir);
    await Promise.all([book.connected(IVAN, 'Ivan'), book.connected(OLHA, 'Olha')]);
    expect(await new AddressBook(dir).list()).toHaveLength(2);
  });

  it('exports, and imports only the students that are not there', async () => {
    const file = join(dir, 'export.json');
    const first = new AddressBook(dir);
    await first.connected(IVAN, 'Ivan');
    await first.connected(OLHA, 'Olha');
    await first.exportTo(file);

    const otherDir = await mkdtemp(join(dir, 'other-'));
    const second = new AddressBook(otherDir);
    await second.save({ deviceId: IVAN, name: 'My Ivan', note: '' });
    const { added, contacts } = await second.importFrom(file);
    expect(added).toBe(1);
    expect(contacts.map((c) => c.name).sort()).toEqual(['My Ivan', 'Olha']);

    await writeFile(file, '{"version":1,"contacts":[{"deviceId":"x"}]}');
    await expect(second.importFrom(file)).rejects.toThrow();
    expect(await second.list()).toHaveLength(2);
  });

  it('keeps a copy of a damaged file', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await writeFile(join(dir, 'address-book.json'), 'oops');
    const book = new AddressBook(dir);
    expect(await book.list()).toEqual([]);
    await book.connected(IVAN, 'Ivan');
    expect(await readFile(join(dir, 'address-book.json.damaged'), 'utf8')).toBe('oops');
  });
});

describe('online status', () => {
  it('asks while the teacher is connected', async () => {
    vi.useFakeTimers();
    const send = vi.fn(() => true);
    const onChange = vi.fn();
    const watcher = new DeviceStatusWatcher({ deviceIds: async () => [IVAN], send, onChange });
    await watcher.refresh();
    expect(send).not.toHaveBeenCalled();

    watcher.start();
    await vi.advanceTimersByTimeAsync(DEVICE_STATUS_INTERVAL_MS);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalledWith({ type: 'device.status', deviceIds: [IVAN] });
    watcher.onResult([IVAN]);
    expect(onChange).toHaveBeenLastCalledWith([IVAN]);

    watcher.stop();
    expect(onChange).toHaveBeenLastCalledWith([]);
    watcher.onResult([IVAN]);
    await vi.advanceTimersByTimeAsync(DEVICE_STATUS_INTERVAL_MS);
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });
});
