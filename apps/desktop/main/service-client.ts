import type { Duplex } from 'node:stream';
import type { Rect } from './banner-position';
import type { NativeInput } from './native';
import {
  encodeCommand,
  MessageReader,
  type ServiceCommand,
  type ServiceDesktop,
} from './service-protocol';

export interface ServiceFrame {
  width: number;
  height: number;
  /** BGRA rows from the top. */
  pixels: Buffer;
}

export interface ServiceClientOptions {
  /** A new connection to the service's pipe. */
  connect: () => Duplex;
  /**
   * Asked once the other end is ready, before any input goes there: false if the RemoteDesk
   * service is not running, so the pipe could belong to another program.
   */
  verify: () => boolean;
  onReady: (ready: boolean) => void;
  /** The student pressed the disconnect hotkey on a secure desktop, where the app cannot see it. */
  onStop: () => void;
  /** The input desktop has changed; see `promptOpen`. */
  onDesktop: () => void;
  onFrame: (frame: ServiceFrame) => void;
}

/**
 * The connection to the RemoteDesk service. Open only while the student allows control: the
 * service starts its helper for it and ends the helper when the connection closes. While it is
 * ready, the teacher's input goes this way, so that it also reaches a UAC prompt and windows of
 * administrators.
 */
export class ServiceClient implements NativeInput {
  private socket: Duplex | null = null;
  private isReady = false;
  private desktop: ServiceDesktop = 'usual';

  constructor(private readonly options: ServiceClientOptions) {}

  get ready(): boolean {
    return this.isReady;
  }

  /** A UAC prompt is open: the helper passes the input there and sends its pictures. */
  get promptOpen(): boolean {
    return this.isReady && this.desktop === 'uac-prompt';
  }

  open(): void {
    if (this.socket) return;
    const socket = this.options.connect();
    this.socket = socket;
    const reader = new MessageReader();
    socket.on('data', (chunk: Buffer) => {
      try {
        for (const message of reader.push(chunk)) {
          if (this.socket !== socket) return;
          if (message.type === 'ready') {
            if (!this.options.verify()) throw new Error('The RemoteDesk service is not running');
            this.setReady(true);
          } else if (!this.isReady) {
            throw new Error('A message before ready');
          } else if (message.type === 'stop') {
            this.options.onStop();
          } else if (message.type === 'desktop') {
            this.desktop = message.desktop;
            this.options.onDesktop();
          } else {
            this.options.onFrame(message);
          }
        }
      } catch (err) {
        console.error('The service sent something wrong', err);
        socket.destroy();
      }
    });
    // Not installed, not running, or it did not accept this app: the addon is used instead.
    socket.on('error', (err) => console.error('The service is not available:', err.message));
    socket.on('close', () => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.setReady(false);
    });
  }

  /** The helper releases what the teacher holds down and quits. */
  close(): void {
    const socket = this.socket;
    this.socket = null;
    socket?.end();
    this.setReady(false);
  }

  watch(rect: Rect | null): void {
    if (this.isReady) this.send({ t: 'watch', rect });
  }

  pointerMove(x: number, y: number): void {
    this.send({ t: 'move', x, y });
  }

  pointerButton(button: number, down: boolean, x: number, y: number): void {
    this.send({ t: 'button', button, down, x, y });
  }

  wheel(dx: number, dy: number): void {
    this.send({ t: 'wheel', dx, dy });
  }

  /** Keys that Windows does not have are skipped by the helper. */
  key(code: string, down: boolean): boolean {
    this.send({ t: 'key', code, down });
    return true;
  }

  private send(command: ServiceCommand): void {
    if (!this.isReady || !this.socket) throw new Error('The service is not connected');
    this.socket.write(encodeCommand(command));
  }

  private setReady(ready: boolean): void {
    if (ready === this.isReady) return;
    this.isReady = ready;
    this.desktop = 'usual';
    this.options.onReady(ready);
  }
}
