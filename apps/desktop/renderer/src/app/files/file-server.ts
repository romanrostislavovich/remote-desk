import type { FileEntry, FileErrorCode, FileOperation, FilesMessage } from '@remote-desk/protocol';
import type { FilesApi } from '../../../../shared/api';
import { failureCode, FileChannel, unwrap } from './file-channel';
import { TransferSink, TransferSource } from './transfers';

/** A listing is sent in parts of about this size: a data channel message has to stay small. */
const LISTING_PART_LENGTH = 50_000;

/**
 * Student side of the file manager: answers the requests of the teacher. It decides nothing: the
 * main process checks the permission for every operation.
 */
export class FileServer {
  private readonly channel: FileChannel;
  private readonly sources = new Map<number, TransferSource>();
  private readonly sinks = new Map<number, TransferSink>();

  constructor(
    channel: RTCDataChannel,
    private readonly files: FilesApi,
  ) {
    this.channel = new FileChannel(channel, {
      onMessage: (message) => this.onMessage(message),
      onChunk: (id, data) => this.sinks.get(id)?.push({ type: 'chunk', data }),
      onClose: () => this.close(),
    });
  }

  close(): void {
    for (const transfer of [...this.sources.values(), ...this.sinks.values()]) transfer.stop();
    this.sources.clear();
    this.sinks.clear();
  }

  private onMessage(message: FilesMessage): void {
    const { id } = message;
    switch (message.type) {
      case 'fs.request':
        void this.run(id, message.request);
        break;
      case 'transfer.download': {
        if (this.isBusy(id)) return;
        const source = new TransferSource(this.channel, this.files, id, message.sources, {
          onFailed: (code) => this.fail(id, code),
        });
        this.sources.set(id, source);
        void source.run().finally(() => this.sources.delete(id));
        break;
      }
      case 'transfer.upload': {
        if (this.isBusy(id)) return;
        const { targetFolder, conflict } = message;
        const sink = new TransferSink(
          this.channel,
          this.files,
          id,
          { targetFolder, conflict },
          { onFinished: () => this.sinks.delete(id), onFailed: (code) => this.fail(id, code) },
        );
        this.sinks.set(id, sink);
        break;
      }
      case 'transfer.total':
        this.sinks.get(id)?.start(message.total);
        break;
      case 'transfer.item':
        this.sinks.get(id)?.push(message.item);
        break;
      case 'transfer.ack':
        this.sources.get(id)?.onAcknowledged(message.bytes);
        break;
      case 'transfer.cancel':
      case 'transfer.error':
        this.sources.get(id)?.stop();
        this.sinks.get(id)?.stop();
        this.sources.delete(id);
        this.sinks.delete(id);
        break;
      case 'transfer.finished':
      case 'fs.response':
      case 'fs.error':
        break;
    }
  }

  private isBusy(id: number): boolean {
    return this.sources.has(id) || this.sinks.has(id);
  }

  private fail(id: number, code: FileErrorCode): void {
    this.sinks.delete(id);
    this.channel.send({ type: 'transfer.error', id, code });
  }

  private async run(id: number, request: FileOperation): Promise<void> {
    try {
      const listing = unwrap(await this.files.run(request));
      if (!listing) {
        this.channel.send({ type: 'fs.response', id, listing: null, more: false });
        return;
      }
      const parts = split(listing.entries);
      for (const [index, entries] of parts.entries()) {
        await this.channel.ready();
        const more = index < parts.length - 1;
        this.channel.send({ type: 'fs.response', id, listing: { ...listing, entries }, more });
      }
    } catch (err) {
      this.channel.send({ type: 'fs.error', id, code: failureCode(err) });
    }
  }
}

function split(entries: FileEntry[]): FileEntry[][] {
  let part: FileEntry[] = [];
  const parts = [part];
  let length = 0;
  for (const entry of entries) {
    if (length > LISTING_PART_LENGTH) {
      part = [];
      parts.push(part);
      length = 0;
    }
    part.push(entry);
    length += entry.name.length + (entry.path?.length ?? 0) + 100;
  }
  return parts;
}
