import {
  FILE_CHUNK_HEADER_SIZE,
  FilesMessageSchema,
  type FileErrorCode,
  type FilesMessage,
} from '@remote-desk/protocol';
import type { FileResult } from '../../../../shared/api';

/** Small on purpose: the mouse and the keyboard share the connection with the files. */
const BUFFER_HIGH = 1024 * 1024;
const BUFFER_LOW = 256 * 1024;

export class FileFailure extends Error {
  constructor(readonly code: FileErrorCode) {
    super(code);
  }
}

export function failureCode(err: unknown): FileErrorCode {
  if (err instanceof FileFailure) return err.code;
  console.error('Unexpected file error', err);
  return 'unknown';
}

export function unwrap<T>(result: FileResult<T>): T {
  if (!result.ok) throw new FileFailure(result.code);
  return result.value;
}

/** Messages and pieces of files over the `files` data channel. */
export class FileChannel {
  constructor(
    private readonly channel: RTCDataChannel,
    handlers: {
      onMessage: (message: FilesMessage) => void;
      onChunk: (id: number, data: Uint8Array) => void;
      onClose?: () => void;
    },
  ) {
    channel.binaryType = 'arraybuffer';
    channel.bufferedAmountLowThreshold = BUFFER_LOW;
    channel.addEventListener('close', () => handlers.onClose?.());
    channel.addEventListener('message', ({ data }: MessageEvent<unknown>) => {
      if (data instanceof ArrayBuffer) {
        if (data.byteLength <= FILE_CHUNK_HEADER_SIZE) return;
        const id = new DataView(data).getUint32(0);
        handlers.onChunk(id, new Uint8Array(data, FILE_CHUNK_HEADER_SIZE));
        return;
      }
      const message = parse(data);
      if (message) handlers.onMessage(message);
    });
  }

  send(message: FilesMessage): void {
    if (this.channel.readyState === 'open') this.channel.send(JSON.stringify(message));
  }

  sendChunk(id: number, data: Uint8Array): void {
    if (this.channel.readyState !== 'open') return;
    const frame = new Uint8Array(FILE_CHUNK_HEADER_SIZE + data.length);
    new DataView(frame.buffer).setUint32(0, id);
    frame.set(data, FILE_CHUNK_HEADER_SIZE);
    this.channel.send(frame);
  }

  /** Resolves when more can be sent without piling it up in memory, or the channel is closed. */
  async ready(): Promise<void> {
    if (this.channel.readyState !== 'open' || this.channel.bufferedAmount < BUFFER_HIGH) return;
    await new Promise<void>((resolve) => {
      const done = (): void => {
        this.channel.removeEventListener('bufferedamountlow', done);
        this.channel.removeEventListener('close', done);
        resolve();
      };
      this.channel.addEventListener('bufferedamountlow', done);
      this.channel.addEventListener('close', done);
    });
  }
}

function parse(data: unknown): FilesMessage | null {
  if (typeof data !== 'string') return null;
  try {
    return FilesMessageSchema.parse(JSON.parse(data));
  } catch {
    console.warn('Ignored an unknown files message');
    return null;
  }
}
