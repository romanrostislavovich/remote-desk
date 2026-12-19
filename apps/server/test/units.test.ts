import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DeviceRegistry } from '../src/device-registry.js';
import { RateLimiter } from '../src/rate-limiter.js';

describe('DeviceRegistry', () => {
  it('keeps devices after reopening the database', () => {
    const dir = mkdtempSync(join(tmpdir(), 'remote-desk-'));
    const file = join(dir, 'nested', 'db.sqlite');
    try {
      const first = new DeviceRegistry(file);
      expect(first.check('123456789', 'secret')).toBe('unknown');
      first.register('123456789', 'secret');
      first.close();

      const second = new DeviceRegistry(file);
      expect(second.check('123456789', 'secret')).toBe('known');
      expect(second.check('123456789', 'other')).toBe('wrong-secret');
      second.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('RateLimiter', () => {
  it('blocks after the limit and recovers when the window is over', () => {
    let now = 0;
    const limiter = new RateLimiter(2, 1000, () => now);
    limiter.hit('a');
    expect(limiter.isBlocked('a')).toBe(false);
    limiter.hit('a');
    expect(limiter.isBlocked('a')).toBe(true);
    expect(limiter.isBlocked('b')).toBe(false);
    now = 1000;
    expect(limiter.isBlocked('a')).toBe(false);
  });
});
