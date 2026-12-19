import { createHash, timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type DeviceCheck = 'known' | 'unknown' | 'wrong-secret';

// The secret is 256 bits of randomness, so a plain hash is enough (no password stretching).
const hash = (secret: string): Buffer => createHash('sha256').update(secret).digest();

/** Persistent registry that binds a device id to the secret of its first owner. */
export class DeviceRegistry {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS devices (
        device_id   TEXT PRIMARY KEY,
        secret_hash BLOB NOT NULL,
        created_at  INTEGER NOT NULL,
        last_seen   INTEGER NOT NULL
      ) STRICT
    `);
  }

  check(deviceId: string, secret: string): DeviceCheck {
    const row = this.db
      .prepare('SELECT secret_hash FROM devices WHERE device_id = ?')
      .get(deviceId) as { secret_hash: Uint8Array } | undefined;
    if (!row) return 'unknown';
    return timingSafeEqual(row.secret_hash, hash(secret)) ? 'known' : 'wrong-secret';
  }

  register(deviceId: string, secret: string, now = Date.now()): void {
    this.db
      .prepare(
        'INSERT INTO devices (device_id, secret_hash, created_at, last_seen) VALUES (?, ?, ?, ?)',
      )
      .run(deviceId, hash(secret), now, now);
  }

  touch(deviceId: string, now = Date.now()): void {
    this.db.prepare('UPDATE devices SET last_seen = ? WHERE device_id = ?').run(now, deviceId);
  }

  close(): void {
    this.db.close();
  }
}
