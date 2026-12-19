import { describe, expect, it } from 'vitest';
import {
  ClientMessageSchema,
  PROTOCOL_VERSION,
  ServerMessageSchema,
  type ClientMessage,
  type ServerMessage,
} from '../src/index.js';

const roundTrip = <T>(value: T): unknown => JSON.parse(JSON.stringify(value));

describe('signaling schemas', () => {
  it('round-trips a student hello', () => {
    const msg: ClientMessage = {
      type: 'hello',
      role: 'student',
      deviceId: '123456789',
      deviceSecret: 'x'.repeat(32),
      protocolVersion: PROTOCOL_VERSION,
      appVersion: '0.0.0',
      os: 'windows',
    };
    expect(ClientMessageSchema.parse(roundTrip(msg))).toEqual(msg);
  });

  it('round-trips a teacher hello', () => {
    const msg: ClientMessage = {
      type: 'hello',
      role: 'teacher',
      teacherKey: 'secret',
      teacherName: 'Teacher',
      protocolVersion: PROTOCOL_VERSION,
      appVersion: '0.0.0',
      os: 'macos',
    };
    expect(ClientMessageSchema.parse(roundTrip(msg))).toEqual(msg);
  });

  it('rejects a malformed device id', () => {
    const result = ClientMessageSchema.safeParse({
      type: 'hello',
      role: 'student',
      deviceId: '12345',
      deviceSecret: 'x'.repeat(32),
      protocolVersion: PROTOCOL_VERSION,
      appVersion: '0.0.0',
      os: 'windows',
    });
    expect(result.success).toBe(false);
  });

  it('round-trips server messages', () => {
    const messages: ServerMessage[] = [
      { type: 'hello.ok' },
      { type: 'error', code: 'VERSION_MISMATCH', message: 'Please update the app' },
    ];
    for (const msg of messages) {
      expect(ServerMessageSchema.parse(roundTrip(msg))).toEqual(msg);
    }
  });
});
