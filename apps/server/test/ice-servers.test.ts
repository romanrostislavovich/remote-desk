import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { IceServerSchema } from '@remote-desk/protocol';
import { createIceServers } from '../src/ice-servers.js';

describe('createIceServers', () => {
  it('offers nothing without TURN', () => {
    expect(createIceServers(null, 'id')).toEqual([]);
  });

  it('signs the expiry time with the shared secret', () => {
    const turn = { urls: ['turn:example.com:3478'], secret: 'secret' };
    const [server] = createIceServers(turn, 'id', 1_000_000_000_000);
    expect(IceServerSchema.parse(server)).toEqual(server);
    expect(server?.username).toBe(`${1_000_000_000 + 12 * 3600}:id`);
    const expected = createHmac('sha1', 'secret')
      .update(server?.username ?? '')
      .digest('base64');
    expect(server?.credential).toBe(expected);
  });
});
