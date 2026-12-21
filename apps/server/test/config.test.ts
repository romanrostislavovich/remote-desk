import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';

const TEACHER_KEY = 'a-long-enough-teacher-key';

describe('loadConfig', () => {
  it('uses defaults', () => {
    expect(loadConfig({ TEACHER_KEY })).toMatchObject({ host: '0.0.0.0', port: 8080 });
  });

  it('waits two minutes for a lost side, less only in tests', () => {
    expect(loadConfig({ TEACHER_KEY }).sessionRecoveryMs).toBe(120_000);
    expect(loadConfig({ TEACHER_KEY, SESSION_RECOVERY_SECONDS: '5' }).sessionRecoveryMs).toBe(5000);
    for (const value of ['0', '121', '1.5', 'x']) {
      expect(() => loadConfig({ TEACHER_KEY, SESSION_RECOVERY_SECONDS: value })).toThrow(
        /SESSION_RECOVERY_SECONDS/,
      );
    }
  });

  it('rejects an invalid port', () => {
    expect(() => loadConfig({ TEACHER_KEY, PORT: 'abc' })).toThrow(/Invalid PORT/);
  });

  it('needs a secret for TURN', () => {
    const TURN_URLS = 'stun:example.com:3478, turn:example.com:3478?transport=udp';
    const TURN_SECRET = 'a-long-enough-turn-secret';
    expect(loadConfig({ TEACHER_KEY }).turn).toBeNull();
    expect(loadConfig({ TEACHER_KEY, TURN_URLS, TURN_SECRET }).turn).toEqual({
      urls: ['stun:example.com:3478', 'turn:example.com:3478?transport=udp'],
      secret: TURN_SECRET,
    });
    expect(() => loadConfig({ TEACHER_KEY, TURN_URLS })).toThrow(/TURN_SECRET/);
    expect(() => loadConfig({ TEACHER_KEY, TURN_URLS: 'https://x', TURN_SECRET })).toThrow(
      /TURN_URLS/,
    );
  });

  it('refuses to start without a strong teacher key', () => {
    expect(() => loadConfig({})).toThrow(/TEACHER_KEY/);
    expect(() => loadConfig({ TEACHER_KEY: 'short' })).toThrow(/TEACHER_KEY/);
  });
});
