import { isAbsolute } from 'node:path';
import type { FileErrorCode } from '@remote-desk/protocol';

/** The only kind of error whose reason is shown to the user. */
export class FileError extends Error {
  constructor(readonly code: FileErrorCode) {
    super(code);
  }
}

const SYSTEM_CODES: Record<string, FileErrorCode> = {
  ENOENT: 'not-found',
  ENOTDIR: 'not-found',
  EACCES: 'no-access',
  EPERM: 'no-access',
  EROFS: 'no-access',
  EEXIST: 'exists',
  ENOTEMPTY: 'exists',
  EISDIR: 'exists',
  EBUSY: 'in-use',
  ENOSPC: 'no-space',
  EDQUOT: 'no-space',
  ENAMETOOLONG: 'invalid-name',
  EINVAL: 'invalid-name',
};

export function errorCode(err: unknown): FileErrorCode {
  if (err instanceof FileError) return err.code;
  const code = (err as NodeJS.ErrnoException | null)?.code;
  return (code && SYSTEM_CODES[code]) || 'unknown';
}

const RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)(\.|$)/i;

/**
 * Accepts a single name, never a path. Every name that comes from the other computer goes through
 * this before it becomes a part of a path here.
 */
export function checkName(name: string, platform: NodeJS.Platform = process.platform): string {
  const invalid =
    name === '' ||
    name === '.' ||
    name === '..' ||
    name.length > 255 ||
    /[/\\\0]/.test(name) ||
    (platform === 'win32' &&
      // eslint-disable-next-line no-control-regex
      (/[<>:"|?*\x00-\x1f]/.test(name) || /[. ]$/.test(name) || RESERVED.test(name.trimEnd())));
  if (invalid) throw new FileError('invalid-name');
  return name;
}

/**
 * Absolute paths only. Network and device paths are refused on Windows: opening one would send the
 * user's credentials to a server of the other side's choice. Mapped drives work.
 */
export function checkPath(path: string, platform: NodeJS.Platform = process.platform): string {
  const invalid =
    path.includes('\0') ||
    (platform === 'win32' ? !/^[a-z]:[\\/]/i.test(path) : !isAbsolute(path) && path[0] !== '/');
  if (invalid) throw new FileError('not-found');
  return path;
}

/** `notes.txt` -> `notes (2).txt`, `project` -> `project (2)`. */
export function numberedName(name: string, number: number, isFolder: boolean): string {
  const dot = isFolder ? -1 : name.lastIndexOf('.');
  return dot > 0 ? `${name.slice(0, dot)} (${number})${name.slice(dot)}` : `${name} (${number})`;
}
