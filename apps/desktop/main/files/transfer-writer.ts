import { createHash, randomUUID, type Hash } from 'node:crypto';
import { lstat, mkdir, open, rename, rm, stat, statfs, type FileHandle } from 'node:fs/promises';
import { dirname, join, normalize } from 'node:path';
import type { FileConflict, SkippedFile } from '@remote-desk/protocol';
import type { TransferPart, TransferResult } from '../../shared/api';
import { checkName, checkPath, errorCode, FileError, numberedName } from './names';
import { shown } from './transfer-reader';

const MAX_REPORTED = 50;

interface CurrentFile {
  handle: FileHandle;
  temporary: string;
  target: string;
  path: string[];
  modified: number;
  hash: Hash;
}

/**
 * Writes received files and folders. A file gets its real name only when it is complete and its
 * checksum is right, so an interrupted transfer never leaves a file that looks fine but is not.
 */
export class TransferWriter {
  private readonly folder: string;
  private current: CurrentFile | null = null;
  /** Name in the target folder for every top-level name; null if it is to be skipped. */
  private readonly topLevel = new Map<string, string | null>();
  private files = 0;
  private skippedCount = 0;
  private readonly skipped: SkippedFile[] = [];
  private closed = false;

  constructor(
    targetFolder: string,
    private readonly conflict: FileConflict,
    /** Every new file or folder directly in the target folder. */
    private readonly onCreated: (path: string) => void = () => undefined,
  ) {
    this.folder = normalize(checkPath(targetFolder));
  }

  async open(bytes: number): Promise<void> {
    if (!(await stat(this.folder)).isDirectory()) throw new FileError('not-found');
    const disk = await statfs(this.folder);
    if (bytes > disk.bavail * disk.bsize) throw new FileError('no-space');
  }

  async write(parts: TransferPart[]): Promise<TransferResult> {
    for (const part of parts) {
      await this.checkOpen();
      try {
        await this.apply(part);
      } catch (err) {
        const path = this.current?.path ?? ('path' in part ? part.path : []);
        await this.dropCurrent();
        const code = errorCode(err);
        // Nothing else will fit either. Other errors concern this file only.
        if (code === 'no-space' || this.closed) throw err;
        this.skip({ path: shown(path), code });
      }
    }
    await this.checkOpen();
    return { files: this.files, skippedCount: this.skippedCount, skipped: this.skipped };
  }

  async close(): Promise<void> {
    this.closed = true;
    await this.dropCurrent();
  }

  /** `close()` may come while a part is being written, and that part may have opened a file. */
  private async checkOpen(): Promise<void> {
    if (!this.closed) return;
    await this.dropCurrent();
    throw new FileError('not-allowed');
  }

  private skip(file: SkippedFile): void {
    this.skippedCount++;
    if (this.skipped.length < MAX_REPORTED) this.skipped.push(file);
  }

  private async apply(part: TransferPart): Promise<void> {
    switch (part.type) {
      case 'folder': {
        const target = await this.resolve(part.path, true);
        if (target) await mkdir(target, { recursive: true });
        break;
      }
      case 'file':
        await this.startFile(part.path, part.modified);
        break;
      case 'chunk':
        if (!this.current) break; // the file is being skipped
        this.current.hash.update(part.data);
        await this.current.handle.writeFile(part.data);
        break;
      case 'file-end':
        await this.finishFile(part.sha256);
        break;
      case 'file-failed':
        if (this.current) throw new FileError(part.code);
        break;
      case 'skipped':
        this.skip(part.file);
        break;
      case 'done':
        break;
    }
  }

  private async startFile(path: string[], modified: number): Promise<void> {
    await this.dropCurrent();
    const target = await this.resolve(path, false);
    if (!target) return;
    const existing = await lstat(target).catch(() => null);
    if (existing && !existing.isFile()) throw new FileError('exists');
    await mkdir(dirname(target), { recursive: true });
    const temporary = join(dirname(target), `.${randomUUID()}.rdpart`);
    const handle = await open(temporary, 'wx');
    this.current = { handle, temporary, target, path, modified, hash: createHash('sha256') };
  }

  private async finishFile(sha256: string): Promise<void> {
    const file = this.current;
    if (!file) return;
    if (file.hash.digest('hex') !== sha256) throw new FileError('damaged');
    const modified = new Date(file.modified);
    await file.handle.utimes(modified, modified);
    await file.handle.close();
    await rename(file.temporary, file.target);
    this.current = null;
    this.files++;
  }

  private async dropCurrent(): Promise<void> {
    const file = this.current;
    if (!file) return;
    this.current = null;
    await file.handle.close().catch(() => undefined); // may be closed already
    await rm(file.temporary, { force: true }).catch(() => undefined);
  }

  /** Full path for something received, or null if it is to be skipped. */
  private async resolve(path: string[], isFolder: boolean): Promise<string | null> {
    const [top, ...rest] = path.map((name) => checkName(name));
    if (top === undefined) throw new FileError('invalid-name');
    let name = this.topLevel.get(top);
    if (name === undefined) {
      name = await this.chooseName(top, isFolder || rest.length > 0);
      this.topLevel.set(top, name);
      if (name === null) this.skip({ path: top, code: 'exists' });
      else this.onCreated(join(this.folder, name));
    }
    return name === null ? null : join(this.folder, name, ...rest);
  }

  private async chooseName(name: string, isFolder: boolean): Promise<string | null> {
    const exists = async (candidate: string): Promise<boolean> =>
      (await lstat(join(this.folder, candidate)).catch(() => null)) !== null;
    if (this.conflict === 'replace' || !(await exists(name))) return name;
    if (this.conflict === 'skip') return null;
    for (let number = 2; ; number++) {
      const candidate = numberedName(name, number, isFolder);
      if (!(await exists(candidate))) return candidate;
    }
  }
}
