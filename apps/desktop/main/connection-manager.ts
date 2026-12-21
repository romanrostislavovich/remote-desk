import { randomBytes, randomInt } from 'node:crypto';
import {
  PROTOCOL_VERSION,
  StudentHelloSchema,
  type ClientMessage,
  type Hello,
  type ServerMessage,
} from '@remote-desk/protocol';
import type { AppInfo, ConnectionState } from '../shared/api';
import type { SecretStore } from './secret-store';
import type { SettingsStore } from './settings-store';
import { SignalingClient } from './signaling-client';

const IDENTITY = 'identity';
const TEACHER_KEY = 'teacher-key';

const IdentitySchema = StudentHelloSchema.pick({ deviceId: true, deviceSecret: true });
type Identity = ReturnType<typeof IdentitySchema.parse>;

export interface ConnectionManagerOptions {
  settings: SettingsStore;
  secrets: SecretStore;
  app: AppInfo;
  onState: (state: ConnectionState) => void;
  onMessage: (message: ServerMessage) => void;
  /** The connection is gone; the server ends the session in this case, so must we. */
  /** `recoverable`: it is being restored; false when it was stopped or refused. */
  onLost: (recoverable: boolean) => void;
  /** Connected and accepted by the server, also after a lost connection. */
  onOnline: () => void;
  createSocket?: (url: string) => WebSocket;
}

/** Keeps the app connected to the server with the identity of the current mode. */
export class ConnectionManager {
  private client: SignalingClient | null = null;
  private generation = 0;
  private current: ConnectionState = {
    status: 'connecting',
    error: null,
    deviceId: null,
    hasTeacherKey: false,
  };

  constructor(private readonly options: ConnectionManagerOptions) {}

  get state(): ConnectionState {
    return this.current;
  }

  /** (Re)connects with the current settings. */
  async restart(): Promise<void> {
    const generation = ++this.generation;
    this.stop();
    const { settings: store, secrets, app } = this.options;
    const settings = await store.get();
    const teacherKey = await secrets.get(TEACHER_KEY);
    const identity = settings.mode === 'student' ? await this.loadIdentity() : null;
    if (generation !== this.generation) return;

    const base = { deviceId: identity?.deviceId ?? null, hasTeacherKey: teacherKey !== null };
    if (settings.mode === 'teacher' && (!teacherKey || !settings.displayName)) {
      this.update({ ...base, status: 'setup-required', error: null });
      return;
    }

    const clientInfo = {
      protocolVersion: PROTOCOL_VERSION,
      appVersion: app.version,
      os: app.platform,
    };
    const hello = async (): Promise<Hello> =>
      settings.mode === 'teacher'
        ? {
            type: 'hello',
            role: 'teacher',
            teacherKey: teacherKey!,
            teacherName: settings.displayName,
            ...clientInfo,
          }
        : { type: 'hello', role: 'student', ...(await this.loadIdentity()), ...clientInfo };

    this.current = { ...this.current, ...base };
    this.client = new SignalingClient({
      url: `${settings.serverUrl.replace(/\/+$/, '')}/ws`,
      hello,
      createSocket: this.options.createSocket,
      onStatus: (status, error) => {
        this.update({ ...this.current, status, error });
        if (status === 'online') this.options.onOnline();
        else this.options.onLost(status !== 'rejected');
      },
      onMessage: this.options.onMessage,
      onRejected: async (code) => {
        if (code === 'ID_TAKEN') {
          const renewed = await this.createIdentity();
          this.current = { ...this.current, deviceId: renewed.deviceId };
          return 'retry';
        }
        return code === 'RATE_LIMITED' || code === 'INTERNAL' ? 'retry' : 'stop';
      },
    });
    this.client.start();
  }

  stop(): void {
    if (!this.client) return;
    this.client.stop();
    this.client = null;
    this.options.onLost(false);
  }

  reconnect(): void {
    this.client?.reconnect();
  }

  send(message: ClientMessage): boolean {
    return this.client?.send(message) ?? false;
  }

  async setTeacherKey(key: string): Promise<void> {
    await this.options.secrets.set(TEACHER_KEY, key);
    await this.restart();
  }

  private update(state: ConnectionState): void {
    this.current = state;
    this.options.onState(state);
  }

  private async loadIdentity(): Promise<Identity> {
    const stored = await this.options.secrets.get(IDENTITY);
    if (stored) {
      try {
        return IdentitySchema.parse(JSON.parse(stored));
      } catch {
        // Corrupted: fall through and create a new one.
      }
    }
    return this.createIdentity();
  }

  private async createIdentity(): Promise<Identity> {
    const identity: Identity = {
      deviceId: String(randomInt(100_000_000, 1_000_000_000)),
      deviceSecret: randomBytes(32).toString('hex'),
    };
    await this.options.secrets.set(IDENTITY, JSON.stringify(identity));
    return identity;
  }
}
