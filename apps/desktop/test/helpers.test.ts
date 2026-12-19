import { describe, expect, it } from 'vitest';
import { clampBanner, initialBannerBounds } from '../main/banner-position';
import { formatDeviceId, parseDeviceId } from '../renderer/src/app/core/device-id';
import { isInsecureServerUrl, parseSettings, ServerUrlSchema } from '../shared/settings';

describe('device id', () => {
  it('formats and parses', () => {
    expect(formatDeviceId('123456789')).toBe('123 456 789');
    expect(parseDeviceId(' 123-456 789 ')).toBe('123456789');
    expect(parseDeviceId('12345678')).toBeNull();
    expect(parseDeviceId('12345678a')).toBeNull();
  });
});

describe('server url', () => {
  it('accepts only plain ws and wss addresses', () => {
    for (const url of ['ws://localhost:8080', 'wss://desk.example.com', 'ws://192.168.1.5:8080']) {
      expect(ServerUrlSchema.safeParse(url).success).toBe(true);
    }
    for (const url of ['', 'localhost:8080', 'https://a.test', 'ws://u:p@a.test', 'ws://a/?x=1']) {
      expect(ServerUrlSchema.safeParse(url).success).toBe(false);
    }
  });

  it('warns about unencrypted connections to other computers', () => {
    expect(isInsecureServerUrl('ws://192.168.1.5:8080')).toBe(true);
    expect(isInsecureServerUrl('ws://localhost:8080')).toBe(false);
    expect(isInsecureServerUrl('wss://desk.example.com')).toBe(false);
  });

  it('falls back to the default when the saved one is broken', () => {
    expect(parseSettings({ serverUrl: 'nope' }).serverUrl).toBe('ws://localhost:8080');
  });
});

describe('banner position', () => {
  const area = { x: -1920, y: 40, width: 1920, height: 1040 };
  it('starts at the top center, also on a monitor with negative coordinates', () => {
    expect(initialBannerBounds(area, { width: 680, height: 48 })).toEqual({
      x: -1300,
      y: 40,
      width: 680,
      height: 48,
    });
  });
  it('cannot be dragged off the screen', () => {
    const size = { width: 680, height: 48 };
    expect(clampBanner({ x: -5000, y: 900, ...size }, area)).toMatchObject({ x: -1920, y: 40 });
    expect(clampBanner({ x: 500, y: 0, ...size }, area)).toMatchObject({ x: -680, y: 40 });
  });
});
