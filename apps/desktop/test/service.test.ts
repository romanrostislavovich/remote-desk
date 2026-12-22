import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import type { NativeSystem } from '../main/native';
import { ServiceClient, type ServiceFrame } from '../main/service-client';
import { encodeCommand, MAX_SIDE, MessageReader } from '../main/service-protocol';
import { serviceExecutable, SystemService } from '../main/system-service';

function message(kind: number, fields: Buffer): Buffer {
  const out = Buffer.alloc(5 + fields.length);
  out.writeUInt32LE(1 + fields.length, 0);
  out[4] = kind;
  fields.copy(out, 5);
  return out;
}

const READY = message(1, Buffer.alloc(0));

function frame(width: number, height: number): Buffer {
  const fields = Buffer.alloc(8 + width * height * 4, 7);
  fields.writeUInt32LE(width, 0);
  fields.writeUInt32LE(height, 4);
  return message(2, fields);
}

describe('service protocol', () => {
  it('encodes the commands like native/service/src/protocol.rs reads them', () => {
    expect([...encodeCommand({ t: 'move', x: -1920, y: 1079 })]).toEqual([
      9, 0, 0, 0, 1, 0x80, 0xf8, 0xff, 0xff, 0x37, 0x04, 0, 0,
    ]);
    expect([...encodeCommand({ t: 'button', button: 2, down: true, x: 10, y: 20 })]).toEqual([
      11, 0, 0, 0, 2, 2, 1, 10, 0, 0, 0, 20, 0, 0, 0,
    ]);
    expect([...encodeCommand({ t: 'wheel', dx: 0, dy: -120 })]).toEqual([
      9, 0, 0, 0, 3, 0, 0, 0, 0, 0x88, 0xff, 0xff, 0xff,
    ]);
    expect([...encodeCommand({ t: 'key', code: 'KeyA', down: false })]).toEqual([
      6, 0, 0, 0, 4, 0, 0x4b, 0x65, 0x79, 0x41,
    ]);
    expect(encodeCommand({ t: 'watch', rect: null }).subarray(5)).toEqual(Buffer.alloc(16));
    expect(
      encodeCommand({ t: 'watch', rect: { x: 1, y: 2, width: 3, height: 4 } }).readInt32LE(13),
    ).toBe(3);
  });

  it('reads messages in any pieces', () => {
    const stream = Buffer.concat([READY, frame(3, 2), message(99, Buffer.from([1])), READY]);
    for (const size of [1, 3, 7, stream.length]) {
      const reader = new MessageReader();
      const messages = [];
      for (let i = 0; i < stream.length; i += size) {
        messages.push(...reader.push(stream.subarray(i, i + size)));
      }
      expect(messages.map((m) => m.type)).toEqual(['ready', 'frame', 'ready']);
      const picture = messages[1];
      expect(picture).toMatchObject({ type: 'frame', width: 3, height: 2 });
      if (picture?.type === 'frame') expect(picture.pixels).toEqual(Buffer.alloc(24, 7));
    }
  });

  it('skips pictures that do not fit their size and breaks on impossible lengths', () => {
    const wrong = frame(3, 2);
    wrong.writeUInt32LE(4, 5); // width 4: more pixels than sent
    expect(new MessageReader().push(wrong)).toEqual([]);
    const huge = Buffer.alloc(4);
    huge.writeUInt32LE(1 + 8 + (MAX_SIDE + 1) * MAX_SIDE * 4, 0);
    expect(() => new MessageReader().push(huge)).toThrow();
    expect(() => new MessageReader().push(Buffer.alloc(4))).toThrow();
  });
});

describe('ServiceClient', () => {
  function setup(serviceRunning = true) {
    const socket = new PassThrough();
    const written: Buffer[] = [];
    socket.write = ((chunk: Buffer) => written.push(chunk) > 0) as typeof socket.write;
    const onReady = vi.fn();
    const onDesktop = vi.fn();
    const onStop = vi.fn();
    const frames: ServiceFrame[] = [];
    const client = new ServiceClient({
      connect: () => socket,
      verify: () => serviceRunning,
      onReady,
      onStop,
      onDesktop,
      onFrame: (frame) => frames.push(frame),
    });
    return { socket, written, onReady, onDesktop, onStop, frames, client };
  }

  it('sends input only once the helper is ready', () => {
    const { socket, written, onReady, client } = setup();
    client.open();
    expect(() => client.pointerMove(1, 2)).toThrow();
    socket.emit('data', READY);
    expect(onReady).toHaveBeenCalledWith(true);
    expect(client.ready).toBe(true);
    client.pointerMove(1, 2);
    expect(client.key('KeyA', true)).toBe(true);
    client.watch({ x: 0, y: 0, width: 1920, height: 1080 });
    expect(written.map((b) => b[4])).toEqual([1, 4, 5]);
  });

  it('passes pictures on and is not ready after the connection is gone', () => {
    const { socket, onReady, frames, client } = setup();
    client.open();
    socket.emit('data', Buffer.concat([READY, frame(2, 2)]));
    expect(frames).toHaveLength(1);
    socket.emit('close');
    expect(onReady).toHaveBeenLastCalledWith(false);
    expect(client.ready).toBe(false);
    client.watch(null); // ignored without a connection
  });

  it('knows whether a UAC prompt or another secure desktop is open', () => {
    const { socket, onDesktop, client } = setup();
    client.open();
    socket.emit('data', READY);
    socket.emit('data', message(3, Buffer.from([1])));
    expect(onDesktop).toHaveBeenCalledTimes(1);
    expect(client.promptOpen).toBe(true);
    socket.emit('data', message(3, Buffer.from([2]))); // the lock screen
    expect(client.promptOpen).toBe(false);
    socket.emit('data', message(3, Buffer.from([7]))); // unknown: skipped
    expect(onDesktop).toHaveBeenCalledTimes(2);
    socket.emit('data', message(3, Buffer.from([1])));
    socket.emit('close');
    expect(client.promptOpen).toBe(false);
  });

  it('ends the session when the student presses the hotkey on a secure desktop', () => {
    const { socket, onStop, client } = setup();
    client.open();
    socket.emit('data', Buffer.concat([READY, message(4, Buffer.alloc(0))]));
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it('does not use a pipe while the service is not running: it may be another program', () => {
    const { socket, onReady, client } = setup(false);
    const destroy = vi.spyOn(socket, 'destroy');
    client.open();
    socket.emit('data', READY);
    expect(destroy).toHaveBeenCalled();
    expect(onReady).not.toHaveBeenCalledWith(true);
    expect(() => client.pointerMove(1, 2)).toThrow();
  });

  it('accepts nothing before ready', () => {
    const { socket, frames, client } = setup();
    const destroy = vi.spyOn(socket, 'destroy');
    client.open();
    socket.emit('data', frame(2, 2));
    expect(destroy).toHaveBeenCalled();
    expect(frames).toHaveLength(0);
  });

  it('drops a connection that sends something broken', () => {
    const { socket, client } = setup();
    const destroy = vi.spyOn(socket, 'destroy');
    client.open();
    socket.emit('data', Buffer.alloc(4));
    expect(destroy).toHaveBeenCalled();
  });

  it('is closed with the session', () => {
    const { socket, onReady, client } = setup();
    const end = vi.spyOn(socket, 'end');
    client.open();
    socket.emit('data', READY);
    client.close();
    expect(end).toHaveBeenCalled();
    expect(onReady).toHaveBeenLastCalledWith(false);
    socket.emit('data', READY); // too late
    expect(client.ready).toBe(false);
  });
});

describe('the service', () => {
  const installed = {
    platform: 'win32' as const,
    packaged: true,
    appExecutable: 'C:\\Program Files\\RemoteDesk\\RemoteDesk.exe',
    resources: 'C:\\Program Files\\RemoteDesk\\resources',
    programFiles: 'C:\\Program Files',
    exists: () => true,
  };

  it('is offered only to an app installed into Program Files', () => {
    expect(serviceExecutable(installed)).toMatch(
      /resources[\\/]service[\\/]remote-desk-service\.exe$/,
    );
    expect(
      serviceExecutable({
        ...installed,
        appExecutable: 'C:\\Users\\me\\RemoteDesk\\RemoteDesk.exe',
      }),
    ).toBeNull();
    expect(
      serviceExecutable({ ...installed, appExecutable: 'C:\\Program Files Evil\\RemoteDesk.exe' }),
    ).toBeNull();
    expect(serviceExecutable({ ...installed, packaged: false })).toBeNull();
    expect(serviceExecutable({ ...installed, platform: 'darwin' })).toBeNull();
    expect(serviceExecutable({ ...installed, exists: () => false })).toBeNull();
  });

  function system(
    exitCode: number | null,
  ): NativeSystem & { runElevatedAndWait: ReturnType<typeof vi.fn> } {
    let state: 'running' | 'not-installed' = 'not-installed';
    return {
      elevation: () => 'available',
      inputObstacle: () => null,
      runElevated: async () => true,
      runElevatedAndWait: vi.fn(async (_file: string, action: string) => {
        if (exitCode === 0) state = action === 'install' ? 'running' : 'not-installed';
        return exitCode;
      }),
      serviceState: () => state,
    };
  }

  it('is installed and removed after a Windows prompt', async () => {
    const native = system(0);
    const service = new SystemService({ native: () => native, executable: 'service.exe' });
    expect(service.status).toBe('not-installed');
    expect(await service.change('install')).toEqual({ result: 'done', status: 'running' });
    expect(native.runElevatedAndWait).toHaveBeenCalledWith('service.exe', 'install');
    expect(await service.change('remove')).toEqual({ result: 'done', status: 'not-installed' });
    expect(native.runElevatedAndWait).toHaveBeenLastCalledWith('service.exe', 'uninstall');
  });

  it('waits for the service to start before it tells the status', async () => {
    const native = system(0);
    const states = ['stopped', 'stopped', 'running'] as const;
    let read = 0;
    native.serviceState = () => states[Math.min(read++, states.length - 1)]!;
    const service = new SystemService({ native: () => native, executable: 'service.exe' });
    expect(await service.change('install')).toEqual({ result: 'done', status: 'running' });
  });

  it('tells a refused prompt from a failure', async () => {
    const declined = new SystemService({ native: () => system(null), executable: 'service.exe' });
    expect((await declined.change('install')).result).toBe('declined');
    const failed = new SystemService({ native: () => system(2), executable: 'service.exe' });
    expect((await failed.change('install')).result).toBe('failed');
  });

  it('is unavailable without the addon or the program', async () => {
    expect(new SystemService({ native: () => null, executable: 'service.exe' }).status).toBe(
      'unavailable',
    );
    const service = new SystemService({ native: () => system(0), executable: null });
    expect(service.status).toBe('unavailable');
    expect((await service.change('install')).result).toBe('failed');
  });
});
