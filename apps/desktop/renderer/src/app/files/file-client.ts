import type {
  FileConflict,
  FileErrorCode,
  FileListing,
  FileOperation,
  FilesMessage,
  TransferTotal,
} from '@remote-desk/protocol';
import type { FilesApi, TransferResult } from '../../../../shared/api';
import { FileChannel, FileFailure } from './file-channel';
import { TransferSink, TransferSource } from './transfers';

/** Long: moving a big folder to the recycle bin takes a while. */
const REQUEST_TIMEOUT_MS = 120_000;

export interface TransferRequest {
  direction: 'upload' | 'download';
  /** Absolute paths on the computer that sends. */
  sources: string[];
  /** Folder on the computer that receives. */
  targetFolder: string;
  conflict: FileConflict;
}

export interface TransferEvents {
  onTotal: (total: TransferTotal) => void;
  onProgress: (bytes: number, files: number) => void;
  onFinished: (result: TransferResult) => void;
  onFailed: (code: FileErrorCode) => void;
}

interface PendingRequest {
  listing: FileListing | null;
  resolve: (listing: FileListing | null) => void;
  reject: (err: FileFailure) => void;
  timer: ReturnType<typeof setTimeout>;
}

/** Teacher side of the file manager: the files of the student and the transfers. */
export class FileClient {
  private readonly channel: FileChannel;
  private readonly requests = new Map<number, PendingRequest>();
  private transfer: {
    id: number;
    events: TransferEvents;
    source: TransferSource | null;
    sink: TransferSink | null;
  } | null = null;
  private nextId = 1;

  constructor(
    channel: RTCDataChannel,
    private readonly files: FilesApi,
  ) {
    this.channel = new FileChannel(channel, {
      onMessage: (message) => this.onMessage(message),
      onChunk: (id, data) => {
        if (this.transfer?.id === id) this.transfer.sink?.push({ type: 'chunk', data });
      },
    });
  }

  run(request: FileOperation): Promise<FileListing | null> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => this.settle(id, (r) => r.reject(new FileFailure('unknown'))),
        REQUEST_TIMEOUT_MS,
      );
      this.requests.set(id, { listing: null, resolve, reject, timer });
      this.channel.send({ type: 'fs.request', id, request });
    });
  }

  /** One at a time. */
  start(request: TransferRequest, events: TransferEvents): void {
    const id = this.nextId++;
    const { direction, sources, targetFolder, conflict } = request;
    const onFailed = (code: FileErrorCode): void => {
      this.channel.send({ type: 'transfer.cancel', id });
      this.finish(id, (e) => e.onFailed(code));
    };
    if (direction === 'upload') {
      const source = new TransferSource(this.channel, this.files, id, sources, {
        onTotal: events.onTotal,
        onFailed,
      });
      this.transfer = { id, events, source, sink: null };
      this.channel.send({ type: 'transfer.upload', id, targetFolder, conflict });
      void source.run();
    } else {
      const sink = new TransferSink(
        this.channel,
        this.files,
        id,
        { targetFolder, conflict },
        {
          onTotal: events.onTotal,
          onProgress: events.onProgress,
          onFinished: (result) => this.finish(id, (e) => e.onFinished(result)),
          onFailed,
        },
      );
      this.transfer = { id, events, source: null, sink };
      this.channel.send({ type: 'transfer.download', id, sources });
    }
  }

  /** Without an event: the caller knows. */
  cancel(): void {
    if (!this.transfer) return;
    const { id } = this.transfer;
    this.channel.send({ type: 'transfer.cancel', id });
    this.finish(id, () => undefined);
  }

  close(): void {
    this.cancel();
    for (const id of [...this.requests.keys()]) {
      this.settle(id, (r) => r.reject(new FileFailure('not-allowed')));
    }
  }

  private finish(id: number, notify: (events: TransferEvents) => void): void {
    if (this.transfer?.id !== id) return;
    const { source, sink, events } = this.transfer;
    this.transfer = null;
    source?.stop();
    sink?.stop();
    notify(events);
  }

  private settle(id: number, action: (request: PendingRequest) => void): void {
    const request = this.requests.get(id);
    if (!request) return;
    this.requests.delete(id);
    clearTimeout(request.timer);
    action(request);
  }

  private onMessage(message: FilesMessage): void {
    const { id } = message;
    if (message.type === 'fs.error') {
      this.settle(id, (r) => r.reject(new FileFailure(message.code)));
      return;
    }
    if (message.type === 'fs.response') {
      const request = this.requests.get(id);
      if (!request) return;
      if (request.listing && message.listing) {
        request.listing.entries.push(...message.listing.entries);
      } else {
        request.listing = message.listing;
      }
      if (!message.more) this.settle(id, (r) => r.resolve(r.listing));
      return;
    }

    if (this.transfer?.id !== id) return;
    const { source, sink, events } = this.transfer;
    switch (message.type) {
      case 'transfer.total':
        sink?.start(message.total);
        break;
      case 'transfer.item':
        sink?.push(message.item);
        break;
      case 'transfer.ack':
        source?.onAcknowledged(message.bytes);
        if (source) events.onProgress(message.bytes, message.files);
        break;
      case 'transfer.finished':
        if (source) this.finish(id, (e) => e.onFinished(message));
        break;
      case 'transfer.error':
        this.finish(id, (e) => e.onFailed(message.code));
        break;
      default:
        break; // requests: the files of the teacher are never served to the student
    }
  }
}
