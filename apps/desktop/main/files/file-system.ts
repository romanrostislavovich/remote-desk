import { lstat, mkdir, readdir, rename, stat } from 'node:fs/promises';
import { dirname, join, normalize, sep } from 'node:path';
import type { FileEntry, FileListing } from '@remote-desk/protocol';
import { checkName, checkPath, FileError } from './names';

/** Asking for the details of every file at once would exhaust the thread pool for a while. */
const PARALLEL = 64;
/** A disconnected network drive may take very long to answer. */
const PLACE_TIMEOUT_MS = 1500;

export interface Place {
  name: string;
  path: string;
}

/** Operations of the file manager on this computer. */
export class FileSystem {
  constructor(
    private readonly options: {
      home: string;
      /** The usual folders: home, desktop, documents, downloads. */
      places: () => Place[];
      trash: (path: string) => Promise<void>;
    },
  ) {}

  async list(path: string): Promise<FileListing> {
    if (path === '') return this.listPlaces();
    const folder = normalize(checkPath(path === '~' ? this.options.home : path));
    const items = await readdir(folder, { withFileTypes: true });
    const entries: FileEntry[] = [];
    for (let i = 0; i < items.length; i += PARALLEL) {
      const part = items.slice(i, i + PARALLEL);
      const described = await Promise.all(part.map((item) => describe(folder, item.name)));
      entries.push(...described.filter((entry) => entry !== null));
    }
    const parent = dirname(folder);
    return { path: folder, parent: parent === folder ? '' : parent, separator: sep, entries };
  }

  async createFolder(parent: string, name: string): Promise<void> {
    await mkdir(join(checkPath(parent), checkName(name)));
  }

  async rename(path: string, name: string): Promise<void> {
    const source = checkNotRoot(path);
    const target = join(dirname(source), checkName(name));
    // The OS would silently replace an existing file.
    const existing = await lstat(target).catch(() => null);
    if (existing) {
      const current = await lstat(source);
      // On a case-insensitive disk `Readme` -> `README` finds the file itself.
      if (existing.ino !== current.ino || existing.dev !== current.dev) {
        throw new FileError('exists');
      }
    }
    await rename(source, target);
  }

  async trash(paths: string[]): Promise<void> {
    const checked = paths.map(checkNotRoot);
    for (const path of checked) {
      await lstat(path);
      try {
        await this.options.trash(path);
      } catch {
        // No details from the OS; usually the file is open or the disk has no recycle bin.
        throw new FileError('in-use');
      }
    }
  }

  private async listPlaces(): Promise<FileListing> {
    const letters = process.platform === 'win32' ? 'CDEFGHIJKLMNOPQRSTUVWXYZAB' : '';
    const roots = letters ? [...letters].map((letter) => `${letter}:\\`) : ['/'];
    const disks = roots.map((path) => ({ name: path, path }));
    const found = await Promise.all(
      [...this.options.places(), ...disks].map(async (place) =>
        (await isFolder(place.path)) ? place : null,
      ),
    );
    const entries = found
      .filter((place) => place !== null)
      .map(({ name, path }): FileEntry => {
        return { name, path, kind: 'folder', link: false, size: 0, modified: 0 };
      });
    return { path: '', parent: null, separator: sep, entries };
  }
}

/** Null for something that has just disappeared or is neither a file nor a folder. */
async function describe(folder: string, name: string): Promise<FileEntry | null> {
  if (name.length > 1024) return null;
  const path = join(folder, name);
  try {
    const own = await lstat(path);
    const link = own.isSymbolicLink();
    const target = link ? await stat(path).catch(() => null) : own;
    if (!target || (!target.isFile() && !target.isDirectory())) return null;
    const isFolder = target.isDirectory();
    return {
      name,
      kind: isFolder ? 'folder' : 'file',
      link,
      size: isFolder ? 0 : target.size,
      modified: Math.round(target.mtimeMs),
    };
  } catch {
    // A system file that cannot even be looked at (pagefile.sys): nothing to do with it.
    return null;
  }
}

function checkNotRoot(path: string): string {
  const normalized = normalize(checkPath(path));
  if (dirname(normalized) === normalized) throw new FileError('no-access');
  return normalized;
}

async function isFolder(path: string): Promise<boolean> {
  const timeout = new Promise<false>((resolve) => {
    setTimeout(() => resolve(false), PLACE_TIMEOUT_MS).unref();
  });
  const check = stat(path).then(
    (s) => s.isDirectory(),
    () => false,
  );
  return Promise.race([check, timeout]);
}
