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

  it('refuses to start without a strong teacher key', () => {
    expect(() => loadConfig({})).toThrow(/TEACHER_KEY/);
    expect(() => loadConfig({ TEACHER_KEY: 'short' })).toThrow(/TEACHER_KEY/);
  });
});
