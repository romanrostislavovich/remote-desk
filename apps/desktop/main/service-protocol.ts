import type { Rect } from './banner-position';

/**
 * Messages between the app and the helper of the RemoteDesk service; the service passes them on.
 * Each is a little-endian u32 with the length of the rest, a kind byte and the fields of the kind.
 * The other side is native/service/src/protocol.rs; both are described in docs/04-protocol.md.
 */
export const SERVICE_PIPE = '\\\\.\\pipe\\RemoteDeskService';

/** Coordinates are virtual-desktop pixels, as for the addon. */
export type ServiceCommand =
  | { t: 'move'; x: number; y: number }
  | { t: 'button'; button: number; down: boolean; x: number; y: number }
  | { t: 'wheel'; dx: number; dy: number }
  | { t: 'key'; code: string; down: boolean }
  /** The monitor the teacher sees, for the pictures of a secure desktop. */
  | { t: 'watch'; rect: Rect | null };

/**
 * The desktop that gets the input. Only a UAC prompt is passed on: the lock screen and the
 * Ctrl+Alt+Del screen are the student's own (`other-secure`).
 */
export type ServiceDesktop = 'usual' | 'uac-prompt' | 'other-secure';
const DESKTOPS: readonly ServiceDesktop[] = ['usual', 'uac-prompt', 'other-secure'];

export type ServiceMessage =
  | { type: 'ready' }
  /** BGRA rows from the top. */
  | { type: 'frame'; width: number; height: number; pixels: Buffer }
  | { type: 'desktop'; desktop: ServiceDesktop }
  /** The student pressed the disconnect hotkey on a secure desktop. */
  | { type: 'stop' };

const MOVE = 1;
const BUTTON = 2;
const WHEEL = 3;
const KEY = 4;
const WATCH = 5;

const READY = 1;
const FRAME = 2;
const DESKTOP = 3;
const STOP = 4;

/** Longest side of a picture (native/service/src/capture.rs). */
export const MAX_SIDE = 1920;
const MAX_MESSAGE = 1 + 8 + MAX_SIDE * MAX_SIDE * 4;

function message(kind: number, fields: Buffer): Buffer {
  const out = Buffer.alloc(5 + fields.length);
  out.writeUInt32LE(1 + fields.length, 0);
  out[4] = kind;
  fields.copy(out, 5);
  return out;
}

function ints(...values: number[]): Buffer {
  const out = Buffer.alloc(values.length * 4);
  values.forEach((value, i) => out.writeInt32LE(value, i * 4));
  return out;
}

export function encodeCommand(command: ServiceCommand): Buffer {
  switch (command.t) {
    case 'move':
      return message(MOVE, ints(command.x, command.y));
    case 'button':
      return message(
        BUTTON,
        Buffer.concat([
          Buffer.from([command.button, command.down ? 1 : 0]),
          ints(command.x, command.y),
        ]),
      );
    case 'wheel':
      return message(WHEEL, ints(command.dx, command.dy));
    case 'key':
      return message(
        KEY,
        Buffer.concat([Buffer.from([command.down ? 1 : 0]), Buffer.from(command.code, 'utf8')]),
      );
    case 'watch': {
      const { rect } = command;
      return message(WATCH, ints(rect?.x ?? 0, rect?.y ?? 0, rect?.width ?? 0, rect?.height ?? 0));
    }
  }
}

/** Splits the stream from the helper into messages. Throws if it is broken. */
export class MessageReader {
  private length = Buffer.alloc(0);
  private body: Buffer | null = null;
  private filled = 0;

  push(chunk: Buffer): ServiceMessage[] {
    const messages: ServiceMessage[] = [];
    let offset = 0;
    while (offset < chunk.length) {
      if (!this.body) {
        const part = chunk.subarray(offset, offset + 4 - this.length.length);
        this.length = Buffer.concat([this.length, part]);
        offset += part.length;
        if (this.length.length < 4) break;
        const length = this.length.readUInt32LE(0);
        this.length = Buffer.alloc(0);
        if (length === 0 || length > MAX_MESSAGE) throw new Error('Broken stream from the service');
        // Pictures are large: copied once into their place instead of joining the chunks.
        this.body = Buffer.allocUnsafe(length);
        this.filled = 0;
      }
      const copied = chunk.copy(this.body, this.filled, offset);
      this.filled += copied;
      offset += copied;
      if (this.filled === this.body.length) {
        const message = parseMessage(this.body);
        this.body = null;
        if (message) messages.push(message);
      }
    }
    return messages;
  }
}

/** Null for a message this version does not know. */
function parseMessage(body: Buffer): ServiceMessage | null {
  switch (body[0]) {
    case READY:
      return { type: 'ready' };
    case FRAME: {
      if (body.length < 9) return null;
      const width = body.readUInt32LE(1);
      const height = body.readUInt32LE(5);
      const valid =
        width > 0 &&
        height > 0 &&
        width <= MAX_SIDE &&
        height <= MAX_SIDE &&
        body.length === 9 + width * height * 4;
      return valid ? { type: 'frame', width, height, pixels: body.subarray(9) } : null;
    }
    case STOP:
      return body.length === 1 ? { type: 'stop' } : null;
    case DESKTOP: {
      const desktop = body.length === 2 ? DESKTOPS[body[1] ?? -1] : undefined;
      return desktop ? { type: 'desktop', desktop } : null;
    }
    default:
      return null;
  }
}
