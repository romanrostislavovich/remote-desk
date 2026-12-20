import { createHash } from 'node:crypto';
import { lstat, open, readdir } from 'node:fs/promises';
import { basename, join, normalize } from 'node:path';
import { FILE_CHUNK_SIZE, type TransferTotal } from '@remote-desk/protocol';
import type { TransferPart } from '../../shared/api';
import { checkPath, errorCode, FileError } from './names';

/** How much one `read()` returns at most. */
const BATCH_BYTES = 1024 * 1024;
const BATCH_PARTS = 200;

interface Found {
  absolute: string;
  path: string[];
  kind: 'folder' | 'file';
  size: number;
  modified: number;
}

/**
 * Reads files and folders to be sent. Never holds more than a batch of data in memory. Links are
 * not followed: they could lead to a loop or out of the chosen folder.
 */
export class TransferReader {
  private readonly found: Found[] = [];
  private readonly skipped: TransferPart[] = [];
  private parts: AsyncGenerator<TransferPart> | null = null;
  private closed = false;

  constructor(private readonly sources: string[]) {}

  /** Walks through the folders to learn the size. */
  async open(): Promise<TransferTotal> {
    for (const source of this.sources) {
      const path = normalize(checkPath(source));
      const name = basename(path);
      if (!name) throw new FileError('no-access'); // a whole disk
      await this.walk(path, [name]);
    }
    const files = this.found.filter((f) => f.kind === 'file');
    this.parts = this.generate();
    return { files: files.length, bytes: files.reduce((sum, f) => sum + f.size, 0) };
  }

  /** The next parts; the last one is `done`. */
  async read(): Promise<TransferPart[]> {
    const batch: TransferPart[] = [];
    let bytes = 0;
    while (bytes < BATCH_BYTES && batch.length < BATCH_PARTS) {
      this.checkOpen();
      const next = await this.parts?.next();
      if (!next || next.done) break;
      batch.push(next.value);
      if (next.value.type === 'chunk') bytes += next.value.data.length;
    }
    return batch;
  }

  async close(): Promise<void> {
    this.closed = true;
    await this.parts?.return(undefined);
  }

  private checkOpen(): void {
    if (this.closed) throw new FileError('not-allowed');
  }

  private skip(path: string[], err: unknown): void {
    this.skipped.push({ type: 'skipped', file: { path: shown(path), code: errorCode(err) } });
  }

  private async walk(absolute: string, path: string[]): Promise<void> {
    this.checkOpen();
    try {
      const info = await lstat(absolute);
      const modified = info.mtimeMs;
      if (info.isDirectory()) {
        const names = await readdir(absolute);
        this.found.push({ absolute, path, kind: 'folder', size: 0, modified });
        for (const name of names) await this.walk(join(absolute, name), [...path, name]);
      } else if (info.isFile()) {
        this.found.push({ absolute, path, kind: 'file', size: info.size, modified });
      } else {
        throw new FileError('no-access');
      }
    } catch (err) {
      this.checkOpen();
      this.skip(path, err);
    }
  }

  private async *generate(): AsyncGenerator<TransferPart> {
    yield* this.skipped;
    for (const item of this.found) {
      if (item.kind === 'folder') yield { type: 'folder', path: item.path };
      else yield* this.readFile(item);
    }
    yield { type: 'done' };
  }

  private async *readFile(item: Found): AsyncGenerator<TransferPart> {
    let file;
    try {
      file = await open(item.absolute, 'r');
    } catch (err) {
      yield { type: 'skipped', file: { path: shown(item.path), code: errorCode(err) } };
      return;
    }
    try {
      yield { type: 'file', path: item.path, size: item.size, modified: item.modified };
      const hash = createHash('sha256');
      // Up to the size at the start: a log file that keeps growing must not be endless.
      for (let left = item.size; left > 0;) {
        const buffer = Buffer.allocUnsafeSlow(Math.min(left, FILE_CHUNK_SIZE));
        let bytesRead: number;
        try {
          ({ bytesRead } = await file.read(buffer, 0, buffer.length));
        } catch (err) {
          yield { type: 'file-failed', code: errorCode(err) };
          return;
        }
        if (bytesRead === 0) break; // it has become shorter
        left -= bytesRead;
        const data = buffer.subarray(0, bytesRead);
        hash.update(data);
        yield { type: 'chunk', data };
      }
      yield { type: 'file-end', sha256: hash.digest('hex') };
    } finally {
      await file.close();
    }
  }
}

/** Only for messages to the user. */
export function shown(path: string[]): string {
  return path.join('/').slice(0, 4096);
}
