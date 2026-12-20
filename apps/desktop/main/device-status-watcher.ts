import type { ClientMessage } from '@remote-desk/protocol';

export const DEVICE_STATUS_INTERVAL_MS = 10_000;

export interface DeviceStatusWatcherOptions {
  /** Devices of the address book; empty if there is nobody to ask or this is not a teacher. */
  deviceIds: () => Promise<string[]>;
  send: (message: ClientMessage) => boolean;
  onChange: (online: string[]) => void;
}

/** Asks the server which students are online. */
export class DeviceStatusWatcher {
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly options: DeviceStatusWatcherOptions) {}

  /** The teacher is connected to the server. */
  start(): void {
    clearInterval(this.timer);
    this.timer = setInterval(() => void this.refresh(), DEVICE_STATUS_INTERVAL_MS);
    void this.refresh();
  }

  stop(): void {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = undefined;
    this.options.onChange([]);
  }

  /** Also right after the address book has changed. */
  async refresh(): Promise<void> {
    if (!this.timer) return;
    try {
      const deviceIds = await this.options.deviceIds();
      if (this.timer && deviceIds.length) this.options.send({ type: 'device.status', deviceIds });
    } catch (err) {
      console.warn('Online status is not available', err);
    }
  }

  onResult(online: string[]): void {
    if (this.timer) this.options.onChange(online);
  }
}
