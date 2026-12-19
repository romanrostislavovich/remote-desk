import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseSettings, SettingsPatchSchema, type Settings } from '../shared/settings';

export class SettingsStore {
  private readonly file: string;
  private cache: Settings | null = null;

  constructor(userDataDir: string) {
    this.file = join(userDataDir, 'settings.json');
  }

  async get(): Promise<Settings> {
    if (this.cache) return this.cache;
    try {
      this.cache = parseSettings(JSON.parse(await readFile(this.file, 'utf8')));
    } catch {
      this.cache = parseSettings({});
    }
    return this.cache;
  }

  async update(patch: unknown): Promise<Settings> {
    const valid = SettingsPatchSchema.parse(patch);
    const next = { ...(await this.get()), ...valid };
    const tmp = `${this.file}.tmp`;
    await writeFile(tmp, JSON.stringify(next, null, 2), 'utf8');
    await rename(tmp, this.file);
    this.cache = next;
    return next;
  }
}
