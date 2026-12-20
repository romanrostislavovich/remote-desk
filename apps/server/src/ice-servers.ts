import { createHmac } from 'node:crypto';
import type { IceServer } from '@remote-desk/protocol';

export interface TurnConfig {
  /** `stun:`, `turn:` and `turns:` addresses as the clients see them. */
  urls: string[];
  /** Shared with coturn (`static-auth-secret`). */
  secret: string;
}

/** Longer than any lesson: coturn refuses to extend a relay once the credentials have expired. */
const TTL_SECONDS = 12 * 60 * 60;

/**
 * Time-limited credentials (TURN REST API): the user name is the expiry time and the password its
 * signature, so coturn can check them without asking us.
 */
export function createIceServers(
  turn: TurnConfig | null,
  sessionId: string,
  now: number = Date.now(),
): IceServer[] {
  if (!turn) return [];
  const username = `${Math.floor(now / 1000) + TTL_SECONDS}:${sessionId}`;
  const credential = createHmac('sha1', turn.secret).update(username).digest('base64');
  return [{ urls: turn.urls, username, credential }];
}
