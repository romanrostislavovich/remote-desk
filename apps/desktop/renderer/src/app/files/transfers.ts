import type { FileConflict, FileErrorCode, TransferTotal } from '@remote-desk/protocol';
import type { FilesApi, TransferPart, TransferResult } from '../../../../shared/api';
import { failureCode, unwrap, type FileChannel } from './file-channel';

/** Data on the way that the receiver has not written to the disk yet. */
const WINDOW_BYTES = 8 * 1024 * 1024;

/** Sends files of this computer. */
export class TransferSource {
  private sent = 0;
  private acknowledged = 0;
  private stopped = false;
  private wake: () => void = () => undefined;

  constructor(
    private readonly channel: FileChannel,
    private readonly files: FilesApi,
    private readonly id: number,
    private readonly sources: string[],
    private readonly events: {
      onTotal?: (total: TransferTotal) => void;
      onFailed: (code: FileErrorCode) => void;
    },
  ) {}

  async run(): Promise<void> {
    try {
      const total = unwrap(await this.files.openReader(this.id, this.sources));
      if (this.stopped) return;
      this.events.onTotal?.(total);
      this.channel.send({ type: 'transfer.total', id: this.id, total });
      for (let more = true; more && !this.stopped;) {
        const parts = unwrap(await this.files.read(this.id));
        more = parts.length > 0 && parts.at(-1)?.type !== 'done';
        for (const part of parts) await this.send(part);
      }
    } catch (err) {
      if (!this.stopped) this.events.onFailed(failureCode(err));
    } finally {
      await this.files.close(this.id);
    }
  }

  onAcknowledged(bytes: number): void {
    this.acknowledged = bytes;
    this.wake();
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.wake();
    void this.files.close(this.id);
  }

  private async send(part: TransferPart): Promise<void> {
    await this.channel.ready();
    while (!this.stopped && this.sent - this.acknowledged > WINDOW_BYTES) {
      await new Promise<void>((resolve) => (this.wake = resolve));
    }
    if (this.stopped) return;
    if (part.type === 'chunk') {
      this.channel.sendChunk(this.id, part.data);
      this.sent += part.data.length;
    } else {
      this.channel.send({ type: 'transfer.item', id: this.id, item: part });
    }
  }
}

/** Receives files to this computer. */
export class TransferSink {
  private queue: TransferPart[] = [];
  private total: TransferTotal | null = null;
  private opened = false;
  private writing = false;
  private stopped = false;
  private bytes = 0;

  constructor(
    private readonly channel: FileChannel,
    private readonly files: FilesApi,
    private readonly id: number,
    private readonly target: { targetFolder: string; conflict: FileConflict },
    private readonly events: {
      onTotal?: (total: TransferTotal) => void;
      onProgress?: (bytes: number, files: number) => void;
      onFinished: (result: TransferResult) => void;
      onFailed: (code: FileErrorCode) => void;
    },
  ) {}

  start(total: TransferTotal): void {
    if (this.total) return;
    this.total = total;
    this.events.onTotal?.(total);
    void this.write();
  }

  push(part: TransferPart): void {
    if (!this.total || this.stopped) return;
    this.queue.push(part);
    void this.write();
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.queue = [];
    void this.files.close(this.id);
  }

  private async write(): Promise<void> {
    if (this.writing || !this.total) return;
    this.writing = true;
    try {
      if (!this.opened) {
        this.opened = true;
        const options = { ...this.target, bytes: this.total.bytes };
        unwrap(await this.files.openWriter(this.id, options));
      }
      while (this.queue.length > 0 && !this.stopped) {
        const parts = this.queue;
        this.queue = [];
        const result = unwrap(await this.files.write(this.id, parts));
        if (this.stopped) return;
        for (const part of parts) if (part.type === 'chunk') this.bytes += part.data.length;
        const { bytes, id } = this;
        this.channel.send({ type: 'transfer.ack', id, bytes, files: result.files });
        this.events.onProgress?.(bytes, result.files);
        if (parts.at(-1)?.type === 'done') {
          this.stop();
          this.channel.send({ type: 'transfer.finished', id, ...result });
          this.events.onFinished(result);
        }
      }
    } catch (err) {
      if (this.stopped) return;
      this.stop();
      this.events.onFailed(failureCode(err));
    } finally {
      this.writing = false;
    }
  }
}
