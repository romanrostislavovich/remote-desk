import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FileConflict } from '@remote-desk/protocol';
import { FileService } from '../main/files/file-service';
import { FileSystem } from '../main/files/file-system';
import { checkName, checkPath, numberedName } from '../main/files/names';
import type { FileActivity, TransferPart } from '../shared/api';

let dir: string;
let source: string;
let target: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'rd-files-'));
  source = join(dir, 'source');
  target = join(dir, 'target');
  await mkdir(source);
  await mkdir(target);
});
afterEach(() => rm(dir, { recursive: true, force: true }));

function setup() {
  const permission = { granted: true };
  const activity: FileActivity[] = [];
  const trash = vi.fn(async (path: string) => rm(path, { recursive: true }));
  const service = new FileService({
    fileSystem: new FileSystem({ home: dir, places: () => [{ name: 'Home', path: dir }], trash }),
    isAllowed: () => permission.granted,
    onActivity: (a) => activity.push(a),
  });
  return { service, permission, activity, trash };
}

function value<T>(result: { ok: true; value: T } | { ok: false; code: string }): T {
  if (!result.ok) throw new Error(result.code);
  return result.value;
}

async function copy(
  service: FileService,
  sources: string[],
  conflict: FileConflict = 'keep-both',
  change: (part: TransferPart) => TransferPart = (part) => part,
) {
  const total = value(await service.openReader(1, sources));
  value(await service.openWriter(2, { targetFolder: target, conflict, bytes: total.bytes }));
  let result;
  for (let done = false; !done;) {
    const parts = value(await service.read(1));
    done = parts.some((p) => p.type === 'done');
    result = value(await service.write(2, parts.map(change)));
  }
  await service.close(1);
  await service.close(2);
  return { total, result: result! };
}

describe('names', () => {
  it.each([
    '',
    '.',
    '..',
    'a/b',
    'a\\b',
    'C:\\x',
    '\\\\server\\share',
    'a\0',
    'CON',
    'nul.txt',
    'com1',
    'LPT9.log',
    'name.',
    'name ',
    'a:stream',
    'what?',
    'x'.repeat(256),
  ])('refuses %j on Windows', (name) => {
    expect(() => checkName(name, 'win32')).toThrow('invalid-name');
  });

  it.each(['', '.', '..', 'a/b', 'a\\b', 'a\0'])('refuses %j on macOS', (name) => {
    expect(() => checkName(name, 'darwin')).toThrow('invalid-name');
  });

  it.each(['index.ts', '.gitignore', 'Домашнее задание', 'їжак 🦔.md', 'console.log', 'a..b'])(
    'accepts %j',
    (name) => {
      expect(checkName(name, 'win32')).toBe(name);
    },
  );

  it.each([
    'relative',
    '..\\x',
    '\\\\server\\share',
    '\\\\?\\C:\\x',
    '\\\\.\\PhysicalDrive0',
    'C:x',
  ])('refuses the path %j on Windows', (path) => {
    expect(() => checkPath(path, 'win32')).toThrow('not-found');
  });

  it('numbers copies', () => {
    expect(numberedName('notes.txt', 2, false)).toBe('notes (2).txt');
    expect(numberedName('.env', 2, false)).toBe('.env (2)');
    expect(numberedName('v1.0', 3, true)).toBe('v1.0 (3)');
  });
});

describe('file system', () => {
  it('lists a folder and the places', async () => {
    const { service } = setup();
    await writeFile(join(source, 'a.txt'), 'abc');
    const listing = value(await service.run({ op: 'list', path: dir }))!;
    expect(listing.entries.map((e) => [e.name, e.kind])).toEqual([
      ['source', 'folder'],
      ['target', 'folder'],
    ]);
    const inner = value(await service.run({ op: 'list', path: source }))!;
    expect(inner).toMatchObject({ path: source, parent: dir });
    expect(inner.entries).toMatchObject([{ name: 'a.txt', kind: 'file', size: 3, link: false }]);
    const places = value(await service.run({ op: 'list', path: '' }))!;
    expect(places.parent).toBeNull();
    expect(places.entries[0]).toMatchObject({ name: 'Home', path: dir });
    expect(places.entries.length).toBeGreaterThan(1);
  });

  it('creates, renames and deletes, and reports it', async () => {
    const { service, activity, trash } = setup();
    value(await service.run({ op: 'create-folder', parent: source, name: 'one' }));
    value(await service.run({ op: 'rename', path: join(source, 'one'), name: 'two' }));
    expect(await readdir(source)).toEqual(['two']);
    value(await service.run({ op: 'trash', paths: [join(source, 'two')] }));
    expect(trash).toHaveBeenCalledWith(join(source, 'two'));
    expect(activity.map((a) => a.action)).toEqual(['created', 'renamed', 'deleted']);
  });

  it('does not replace a file by renaming, but changes the case', async () => {
    const { service } = setup();
    await writeFile(join(source, 'a'), '1');
    await writeFile(join(source, 'b'), '2');
    const path = join(source, 'a');
    expect(await service.run({ op: 'rename', path, name: 'b' })).toEqual({
      ok: false,
      code: 'exists',
    });
    expect(await service.run({ op: 'rename', path, name: '../a' })).toMatchObject({ ok: false });
    value(await service.run({ op: 'rename', path, name: 'A' }));
    expect(await readdir(source)).toEqual(['A', 'b']);
  });

  it('does nothing without the permission', async () => {
    const { service, permission, trash } = setup();
    permission.granted = false;
    const refused = { ok: false, code: 'not-allowed' };
    expect(await service.run({ op: 'list', path: source })).toEqual(refused);
    expect(await service.run({ op: 'trash', paths: [source] })).toEqual(refused);
    expect(await service.openReader(1, [source])).toEqual(refused);
    const options = { targetFolder: target, conflict: 'replace', bytes: 0 } as const;
    expect(await service.openWriter(2, options)).toEqual(refused);
    expect(trash).not.toHaveBeenCalled();
  });
});

describe('transfer', () => {
  it('copies a folder with everything in it', async () => {
    const { service, activity } = setup();
    const project = join(source, 'Проект 🦔');
    await mkdir(join(project, 'src', 'empty'), { recursive: true });
    const big = Buffer.alloc(3 * 1024 * 1024 + 17, 'remote');
    await writeFile(join(project, 'src', 'big.bin'), big);
    await writeFile(join(project, 'zero'), '');
    const { total, result } = await copy(service, [project]);
    expect(total).toEqual({ files: 2, bytes: big.length });
    expect(result).toEqual({ files: 2, skippedCount: 0, skipped: [] });

    const copied = join(target, 'Проект 🦔');
    expect((await readFile(join(copied, 'src', 'big.bin'))).equals(big)).toBe(true);
    expect((await stat(join(copied, 'zero'))).size).toBe(0);
    expect(await readdir(join(copied, 'src'))).toEqual(['big.bin', 'empty']);
    const times = await Promise.all(
      [project, copied].map(async (p) => (await stat(join(p, 'zero'))).mtimeMs),
    );
    expect(Math.abs(times[0]! - times[1]!)).toBeLessThan(5);
    expect(activity.map((a) => a.action)).toEqual(['sent', 'received']);
  });

  it.each([
    ['keep-both', ['a (2).txt', 'a.txt'], 'old'],
    ['skip', ['a.txt'], 'old'],
    ['replace', ['a.txt'], 'new'],
  ] as const)('%s: an existing file', async (conflict, names, content) => {
    const { service } = setup();
    await writeFile(join(source, 'a.txt'), 'new');
    await writeFile(join(target, 'a.txt'), 'old');
    await copy(service, [join(source, 'a.txt')], conflict);
    expect(await readdir(target)).toEqual(names);
    expect(await readFile(join(target, 'a.txt'), 'utf8')).toBe(content);
  });

  it('replace: merges folders and keeps other files', async () => {
    const { service } = setup();
    await mkdir(join(source, 'p'));
    await mkdir(join(target, 'p'));
    await writeFile(join(source, 'p', 'a'), 'new');
    await writeFile(join(target, 'p', 'a'), 'old');
    await writeFile(join(target, 'p', 'mine'), 'mine');
    await copy(service, [join(source, 'p')], 'replace');
    expect(await readdir(join(target, 'p'))).toEqual(['a', 'mine']);
    expect(await readFile(join(target, 'p', 'a'), 'utf8')).toBe('new');
  });

  it('throws away a damaged file', async () => {
    const { service } = setup();
    await writeFile(join(source, 'a'), 'abc');
    await writeFile(join(source, 'b'), 'abc');
    let damaged = false;
    const { result } = await copy(service, [join(source, 'a'), join(source, 'b')], 'skip', (p) => {
      if (p.type !== 'chunk' || damaged) return p;
      damaged = true;
      return { type: 'chunk', data: Buffer.from('abd') };
    });
    expect(result).toEqual({
      files: 1,
      skippedCount: 1,
      skipped: [{ path: 'a', code: 'damaged' }],
    });
    expect(await readdir(target)).toEqual(['b']);
  });

  it('never writes outside of the target folder', async () => {
    const { service } = setup();
    value(await service.openWriter(2, { targetFolder: target, conflict: 'replace', bytes: 0 }));
    const evil = [['..', 'evil'], ['a', '..', '..', 'evil'], ['/evil'], ['C:\\evil'], ['..\\evil']];
    const result = value(
      await service.write(
        2,
        evil.flatMap((path): TransferPart[] => [
          { type: 'folder', path },
          { type: 'file', path, size: 1, modified: 0 },
          { type: 'chunk', data: Buffer.from('x') },
        ]),
      ),
    );
    await service.close(2);
    expect(result.skippedCount).toBe(evil.length * 2);
    expect(await readdir(target)).toEqual([]);
    expect(await readdir(dir)).toEqual(['source', 'target']);
  });

  it('leaves nothing half-written when it is cancelled or forbidden', async () => {
    const { service, permission } = setup();
    value(await service.openWriter(2, { targetFolder: target, conflict: 'replace', bytes: 0 }));
    value(
      await service.write(2, [
        { type: 'file', path: ['a'], size: 100, modified: 0 },
        { type: 'chunk', data: Buffer.from('x') },
      ]),
    );
    expect(await readdir(target)).toHaveLength(1);
    permission.granted = false;
    expect(await service.write(2, [])).toEqual({ ok: false, code: 'not-allowed' });
    await service.closeAll();
    expect(await readdir(target)).toEqual([]);
  });

  it('leaves nothing when it is cancelled while a part is being written', async () => {
    const { service } = setup();
    value(await service.openWriter(2, { targetFolder: target, conflict: 'replace', bytes: 0 }));
    const writing = service.write(2, [
      { type: 'file', path: ['a'], size: 1, modified: 0 },
      { type: 'chunk', data: Buffer.from('x') },
    ]);
    await service.close(2);
    expect(await writing).toEqual({ ok: false, code: 'not-allowed' });
    expect(await readdir(target)).toEqual([]);
  });

  it('refuses when there is not enough space', async () => {
    const { service } = setup();
    const options = { targetFolder: target, conflict: 'replace', bytes: 1e18 } as const;
    expect(await service.openWriter(2, options)).toEqual({ ok: false, code: 'no-space' });
  });

  it('does not follow links', async () => {
    const { service } = setup();
    await mkdir(join(source, 'p'));
    await writeFile(join(dir, 'secret'), 'secret');
    await symlink(dir, join(source, 'p', 'loop'), 'junction');
    const { result } = await copy(service, [join(source, 'p')]);
    expect(result).toMatchObject({ files: 0, skippedCount: 1 });
    expect(await readdir(join(target, 'p'))).toEqual([]);
  });
});
