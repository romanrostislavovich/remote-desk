import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';

const TEACHER_KEY = 'a-long-enough-teacher-key';

describe('loadConfig', () => {
  it('uses defaults', () => {
    expect(loadConfig({ TEACHER_KEY })).toMatchObject({ host: '0.0.0.0', port: 8080 });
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
