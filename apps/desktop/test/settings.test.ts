import { describe, expect, it } from 'vitest';
import { parseSettings, SettingsPatchSchema } from '../shared/settings';
import { parseDevUrl, parseProfile } from '../main/profile';

const DEFAULTS = { serverUrl: 'ws://localhost:8080', displayName: '', modifierMapping: 'auto' };

describe('parseSettings', () => {
  it('falls back to defaults for garbage', () => {
    expect(parseSettings(null)).toEqual({ ...DEFAULTS, mode: 'student', language: 'en' });
    expect(parseSettings({ mode: 'admin', language: 'de' })).toEqual({
      ...DEFAULTS,
      mode: 'student',
      language: 'en',
    });
  });

  it('keeps valid values', () => {
    expect(parseSettings({ mode: 'teacher', language: 'uk' })).toEqual({
      ...DEFAULTS,
      mode: 'teacher',
      language: 'uk',
    });
  });

  it('does not add defaults to a partial patch', () => {
    expect(SettingsPatchSchema.parse({ mode: 'teacher' })).toEqual({ mode: 'teacher' });
  });

  it('rejects unknown keys in a patch', () => {
    expect(SettingsPatchSchema.safeParse({ evil: true }).success).toBe(false);
  });
});

describe('argv parsing', () => {
  it('parses a safe profile name only', () => {
    expect(parseProfile(['--profile=second'])).toBe('second');
    expect(parseProfile(['--profile=../../etc'])).toBeNull();
    expect(parseProfile([])).toBeNull();
  });

  it('accepts only localhost dev urls', () => {
    expect(parseDevUrl(['--dev-url=http://localhost:4200'])).toBe('http://localhost:4200/');
    expect(parseDevUrl(['--dev-url=https://evil.example.com'])).toBeNull();
  });
});
