import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** The part of Electron's `safeStorage` we use (DPAPI on Windows, Keychain on macOS). */
export interface SecretCipher {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

/**
 * Secrets encrypted with the OS account key. If encryption is not available they live
 * in memory only: they are never written to disk as plain text.
 */
export class SecretStore {
  private readonly file: string;
  private secrets: Promise<Map<string, string>> | null = null;
  private pendingWrite: Promise<void> = Promise.resolve();

  constructor(
    userDataDir: string,
    private readonly cipher: SecretCipher,
  ) {
    this.file = join(userDataDir, 'secrets.json');
  }

  async get(name: string): Promise<string | null> {
    return (await this.load()).get(name) ?? null;
  }

  async set(name: string, value: string): Promise<void> {
    (await this.load()).set(name, value);
    this.pendingWrite = this.pendingWrite.catch(() => undefined).then(() => this.save());
    await this.pendingWrite;
  }

  private load(): Promise<Map<string, string>> {
    this.secrets ??= this.read();
    return this.secrets;
  }

  private async read(): Promise<Map<string, string>> {
    const result = new Map<string, string>();
    if (!this.cipher.isEncryptionAvailable()) return result;
    let raw: unknown;
    try {
      raw = JSON.parse(await readFile(this.file, 'utf8'));
    } catch {
      return result;
    }
    for (const [name, value] of Object.entries(raw ?? {})) {
      try {
        result.set(name, this.cipher.decryptString(Buffer.from(String(value), 'base64')));
      } catch {
        // Encrypted by another OS account or a lost key: treat the secret as missing.
      }
    }
    return result;
  }

  private async save(): Promise<void> {
    if (!this.cipher.isEncryptionAvailable()) return;
    const encrypted = Object.fromEntries(
      [...(await this.load())].map(([name, value]) => [
        name,
        this.cipher.encryptString(value).toString('base64'),
      ]),
    );
    const tmp = `${this.file}.tmp`;
    await writeFile(tmp, JSON.stringify(encrypted, null, 2), { encoding: 'utf8', mode: 0o600 });
    await rename(tmp, this.file);
  }
}
