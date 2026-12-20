import type {
  FileConflict,
  FileListing,
  FileOperation,
  TransferTotal,
} from '@remote-desk/protocol';
import type { FileActivity, FileResult, TransferPart, TransferResult } from '../../shared/api';
import type { FileSystem } from './file-system';
import { errorCode, FileError } from './names';
import { TransferReader } from './transfer-reader';
import { TransferWriter } from './transfer-writer';

/** The app needs one at a time; this only stops a misbehaving other side. */
const MAX_TRANSFERS = 4;

export interface FileServiceOptions {
  fileSystem: FileSystem;
  /** Asked before and after every operation. */
  isAllowed: () => boolean;
  /** Everything that the other side does with files, except looking at folders. */
  onActivity: (activity: FileActivity) => void;
}

/** The only way to the files of this computer. Nothing works without the permission. */
export class FileService {
  private readonly readers = new Map<number, TransferReader>();
  private readonly writers = new Map<number, TransferWriter>();

  constructor(private readonly options: FileServiceOptions) {}

  run(operation: FileOperation): Promise<FileResult<FileListing | null>> {
    const { fileSystem } = this.options;
    return this.guard(async () => {
      switch (operation.op) {
        case 'list':
          return fileSystem.list(operation.path);
        case 'create-folder':
          await fileSystem.createFolder(operation.parent, operation.name);
          this.report('created', [`${operation.name} (${operation.parent})`]);
          return null;
        case 'rename':
          await fileSystem.rename(operation.path, operation.name);
          this.report('renamed', [`${operation.path} → ${operation.name}`]);
          return null;
        case 'trash':
          // Reported first: some of them may be gone even if a later one fails.
          this.report('deleted', operation.paths);
          await fileSystem.trash(operation.paths);
          return null;
      }
    });
  }

  openReader(id: number, sources: string[]): Promise<FileResult<TransferTotal>> {
    return this.guard(async () => {
      this.checkNew(id);
      const reader = new TransferReader(sources);
      this.readers.set(id, reader);
      this.report('sent', sources);
      return reader.open();
    });
  }

  read(id: number): Promise<FileResult<TransferPart[]>> {
    return this.guard(() => existing(this.readers, id).read());
  }

  openWriter(
    id: number,
    options: { targetFolder: string; conflict: FileConflict; bytes: number },
  ): Promise<FileResult<null>> {
    return this.guard(async () => {
      this.checkNew(id);
      const writer = new TransferWriter(options.targetFolder, options.conflict, (path) =>
        this.report('received', [path]),
      );
      this.writers.set(id, writer);
      await writer.open(options.bytes);
      return null;
    });
  }

  write(id: number, parts: TransferPart[]): Promise<FileResult<TransferResult>> {
    return this.guard(() => existing(this.writers, id).write(parts));
  }

  /** Always possible: it only cleans up. */
  async close(id: number): Promise<void> {
    const transfers = [this.readers.get(id), this.writers.get(id)];
    this.readers.delete(id);
    this.writers.delete(id);
    await Promise.all(transfers.map((transfer) => transfer?.close()));
  }

  /** The permission is gone. */
  async closeAll(): Promise<void> {
    await Promise.all([...this.readers.keys(), ...this.writers.keys()].map((id) => this.close(id)));
  }

  private checkNew(id: number): void {
    const busy = this.readers.size + this.writers.size >= MAX_TRANSFERS;
    if (busy || this.readers.has(id) || this.writers.has(id)) throw new FileError('not-allowed');
  }

  private report(action: FileActivity['action'], paths: string[]): void {
    for (const path of paths) this.options.onActivity({ action, path, time: Date.now() });
  }

  private async guard<T>(action: () => Promise<T>): Promise<FileResult<T>> {
    try {
      this.checkAllowed();
      const value = await action();
      this.checkAllowed(); // it may have been withdrawn while the disk was working
      return { ok: true, value };
    } catch (err) {
      const code = errorCode(err);
      if (code === 'unknown') console.error('File operation failed', err);
      return { ok: false, code };
    }
  }

  private checkAllowed(): void {
    if (!this.options.isAllowed()) throw new FileError('not-allowed');
  }
}

function existing<T>(transfers: Map<number, T>, id: number): T {
  const transfer = transfers.get(id);
  if (!transfer) throw new FileError('not-allowed');
  return transfer;
}
