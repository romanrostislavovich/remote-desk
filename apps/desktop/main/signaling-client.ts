import {
  ServerMessageSchema,
  type ClientMessage,
  type ErrorCode,
  type Hello,
  type ServerMessage,
} from '@remote-desk/protocol';

const HELLO_TIMEOUT_MS = 10_000;
const MAX_RETRY_DELAY_MS = 30_000;
/** Sent by the server when the same device has connected again (see signaling-hub.ts). */
const CLOSE_REPLACED = 4001;

export type SignalingStatus = 'connecting' | 'online' | 'offline' | 'rejected';

export interface SignalingClientOptions {
  url: string;
  /** Called for every attempt, so it can return fresh credentials. */
  hello: () => Promise<Hello>;
  onStatus: (status: SignalingStatus, error: ErrorCode | null) => void;
  onMessage: (message: ServerMessage) => void;
  /** The server refused the hello. `retry` reconnects with backoff, `stop` gives up. */
  onRejected: (code: ErrorCode) => Promise<'retry' | 'stop'>;
  createSocket?: (url: string) => WebSocket;
}

/** Delay before reconnect attempt number `attempt` (from 0), with jitter in [0, 1). */
export function retryDelay(attempt: number, jitter: number): number {
  const base = Math.min(1000 * 2 ** attempt, MAX_RETRY_DELAY_MS);
  return base / 2 + (base / 2) * jitter;
}

/** WebSocket to the signaling server: authenticates and reconnects by itself. */
export class SignalingClient {
  private socket: WebSocket | null = null;
  private online = false;
  private stopped = false;
  private attempt = 0;
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly options: SignalingClientOptions) {}

  start(): void {
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    this.drop();
  }

  /** Reconnects right away, e.g. after the computer wakes up with a dead connection. */
  reconnect(): void {
    if (this.stopped) return;
    this.drop();
    this.options.onStatus('offline', null);
    this.attempt = 0;
    this.connect();
  }

  send(message: ClientMessage): boolean {
    if (!this.online || !this.socket) return false;
    this.socket.send(JSON.stringify(message));
    return true;
  }

  private drop(): void {
    clearTimeout(this.timer);
    const socket = this.socket;
    this.socket = null;
    this.online = false;
    socket?.close();
  }

  private connect(): void {
    this.options.onStatus('connecting', null);
    const create = this.options.createSocket ?? ((url: string) => new WebSocket(url));
    const socket = create(this.options.url);
    this.socket = socket;

    // Callbacks of a socket that is no longer current are ignored.
    const isCurrent = (): boolean => this.socket === socket;

    this.timer = setTimeout(() => {
      if (isCurrent()) this.lost(null);
    }, HELLO_TIMEOUT_MS);

    socket.addEventListener('open', () => {
      void this.options.hello().then((hello) => {
        if (isCurrent()) socket.send(JSON.stringify(hello));
      });
    });
    socket.addEventListener('message', (event) => {
      if (isCurrent()) this.onMessage(event.data);
    });
    socket.addEventListener('error', () => {
      if (isCurrent()) this.lost(null);
    });
    socket.addEventListener('close', (event) => {
      if (!isCurrent()) return;
      if (event.code === CLOSE_REPLACED) {
        this.stop();
        this.options.onStatus('offline', null);
      } else {
        this.lost(null);
      }
    });
  }

  private onMessage(data: unknown): void {
    let json: unknown;
    try {
      json = JSON.parse(String(data));
    } catch {
      return;
    }
    const parsed = ServerMessageSchema.safeParse(json);
    if (!parsed.success) {
      console.warn('Ignored an unknown signaling message');
      return;
    }
    const message = parsed.data;

    if (this.online) {
      this.options.onMessage(message);
    } else if (message.type === 'hello.ok') {
      clearTimeout(this.timer);
      this.online = true;
      this.attempt = 0;
      this.options.onStatus('online', null);
    } else if (message.type === 'error') {
      void this.rejected(message.code);
    }
  }

  private async rejected(code: ErrorCode): Promise<void> {
    this.drop();
    const decision = await this.options.onRejected(code);
    if (this.stopped) return;
    if (decision === 'stop') {
      this.stop();
      this.options.onStatus('rejected', code);
    } else {
      this.lost(code);
    }
  }

  private lost(error: ErrorCode | null): void {
    this.drop();
    this.options.onStatus('offline', error);
    this.timer = setTimeout(() => this.connect(), retryDelay(this.attempt++, Math.random()));
  }
}
