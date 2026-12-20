import { Injectable, computed, inject, signal } from '@angular/core';
import type {
  FileErrorCode,
  FileListing,
  FileOperation,
  SkippedFile,
  TransferTotal,
} from '@remote-desk/protocol';
import { DesktopApi } from '../core/desktop-api';
import { FileFailure, unwrap } from './file-channel';
import { FileClient, type TransferRequest } from './file-client';

export type Side = 'local' | 'remote';

export interface TransferJob {
  id: number;
  request: TransferRequest;
  title: string;
  status: 'waiting' | 'counting' | 'running' | 'done' | 'failed' | 'cancelled';
  total: TransferTotal | null;
  bytes: number;
  files: number;
  /** Bytes per second. */
  speed: number;
  skippedCount: number;
  skipped: SkippedFile[];
  error: FileErrorCode | null;
}

const SPEED_INTERVAL_MS = 500;
const isFinished = ({ status }: TransferJob): boolean =>
  status === 'done' || status === 'failed' || status === 'cancelled';

/** Teacher: access to the files on both computers and the queue of transfers. */
@Injectable({ providedIn: 'root' })
export class FileTransfers {
  private readonly files = inject(DesktopApi).api.files;
  private readonly client = signal<FileClient | null>(null);
  private readonly list = signal<TransferJob[]>([]);
  readonly jobs = this.list.asReadonly();
  readonly hasFinished = computed(() => this.list().some(isFinished));
  /** Grows when a transfer has changed the files on that side. */
  readonly changes = { local: signal(0), remote: signal(0) };
  /** Where the panels were, to come back there when the file manager is opened again. */
  readonly folders: Record<Side, string> = { local: '~', remote: '~' };

  private nextId = 1;

  connect(channel: RTCDataChannel): void {
    this.disconnect();
    this.list.set([]);
    this.folders.remote = '~';
    this.client.set(new FileClient(channel, this.files));
  }

  disconnect(): void {
    this.cancelAll();
    this.client()?.close();
    this.client.set(null);
  }

  async run(side: Side, operation: FileOperation): Promise<FileListing | null> {
    if (side === 'local') return unwrap(await this.files.run(operation));
    const client = this.client();
    if (!client) throw new FileFailure('not-allowed');
    return client.run(operation);
  }

  add(request: TransferRequest, title: string): void {
    const job: TransferJob = {
      id: this.nextId++,
      request,
      title,
      status: 'waiting',
      total: null,
      bytes: 0,
      files: 0,
      speed: 0,
      skippedCount: 0,
      skipped: [],
      error: null,
    };
    this.list.update((jobs) => [...jobs, job]);
    this.startNext();
  }

  cancel(id: number): void {
    const job = this.list().find((j) => j.id === id);
    if (!job || isFinished(job)) return;
    if (job.status !== 'waiting') this.client()?.cancel();
    this.finish(job, { status: 'cancelled' });
  }

  cancelAll(): void {
    for (const job of this.list().filter((j) => j.status === 'waiting')) {
      this.update(job.id, { status: 'cancelled' });
    }
    for (const job of this.list()) this.cancel(job.id);
  }

  clearFinished(): void {
    this.list.update((jobs) => jobs.filter((job) => !isFinished(job)));
  }

  private startNext(): void {
    const client = this.client();
    const jobs = this.list();
    if (!client || jobs.some((j) => j.status === 'counting' || j.status === 'running')) return;
    const job = jobs.find((j) => j.status === 'waiting');
    if (!job) return;
    this.update(job.id, { status: 'counting' });

    let measured = { time: 0, bytes: 0, speed: 0 };
    client.start(job.request, {
      onTotal: (total) => {
        measured.time = performance.now();
        this.update(job.id, { status: 'running', total });
      },
      onProgress: (bytes, files) => {
        const time = performance.now();
        if (time - measured.time >= SPEED_INTERVAL_MS) {
          const current = ((bytes - measured.bytes) * 1000) / (time - measured.time);
          const speed = measured.speed ? measured.speed * 0.7 + current * 0.3 : current;
          measured = { time, bytes, speed };
        }
        this.update(job.id, { bytes, files, speed: measured.speed });
      },
      onFinished: ({ files, skippedCount, skipped }) =>
        this.finish(job, { status: 'done', files, skippedCount, skipped }),
      onFailed: (error) => this.finish(job, { status: 'failed', error }),
    });
  }

  private finish(job: TransferJob, result: Partial<TransferJob>): void {
    this.update(job.id, { ...result, speed: 0 });
    // Also after a failure: some of the files may have arrived.
    const side = job.request.direction === 'upload' ? 'remote' : 'local';
    this.changes[side].update((n) => n + 1);
    this.startNext();
  }

  private update(id: number, change: Partial<TransferJob>): void {
    this.list.update((jobs) => jobs.map((job) => (job.id === id ? { ...job, ...change } : job)));
  }
}
