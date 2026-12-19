import { describe, expect, it } from 'vitest';
import {
  ClientMessageSchema,
  ControlMessageSchema,
  InputEventSchema,
  KeysChannelEventSchema,
  ServerMessageSchema,
  type ClientMessage,
  type ControlMessage,
  type InputEvent,
  type ServerMessage,
} from '../src/index.js';

const roundTrip = <T>(value: T): unknown => JSON.parse(JSON.stringify(value));
const sessionId = '6f1c0f0e-7a53-4d0a-9d0e-0f6b1f2a3c4d';

describe('session schemas', () => {
  it('round-trips client messages', () => {
    const messages: ClientMessage[] = [
      { type: 'session.request', deviceId: '123456789' },
      { type: 'session.end', sessionId, reason: 'declined' },
      { type: 'rtc.offer', sessionId, sdp: 'v=0' },
      { type: 'rtc.answer', sessionId, sdp: 'v=0' },
      {
        type: 'rtc.ice',
        sessionId,
        candidate: { candidate: 'candidate:1', sdpMid: '0', sdpMLineIndex: 0 },
      },
    ];
    for (const msg of messages) expect(ClientMessageSchema.parse(roundTrip(msg))).toEqual(msg);
  });

  it('round-trips server messages', () => {
    const messages: ServerMessage[] = [
      { type: 'session.incoming', sessionId, teacherName: 'Anna' },
      {
        type: 'session.ready',
        sessionId,
        iceServers: [{ urls: ['turn:example.com:3478'], username: 'u', credential: 'c' }],
      },
      { type: 'session.end', sessionId, reason: 'peer-disconnected' },
    ];
    for (const msg of messages) expect(ServerMessageSchema.parse(roundTrip(msg))).toEqual(msg);
  });

  it('rejects invalid session messages', () => {
    const invalid = [
      { type: 'session.request', deviceId: '123' },
      { type: 'session.end', sessionId, reason: 'because' },
      { type: 'rtc.offer', sessionId: 'nope', sdp: 'v=0' },
      { type: 'rtc.offer', sessionId, sdp: 'x'.repeat(200_001) },
    ];
    for (const msg of invalid) expect(ClientMessageSchema.safeParse(msg).success).toBe(false);
  });

  it('only lets ICE server urls through', () => {
    const msg = { type: 'session.ready', sessionId, iceServers: [{ urls: ['https://evil.test'] }] };
    expect(ServerMessageSchema.safeParse(msg).success).toBe(false);
  });
});

describe('control channel schemas', () => {
  it('round-trips messages', () => {
    const messages: ControlMessage[] = [
      { type: 'auth.pending-consent' },
      { type: 'auth.ok', studentName: '', os: 'windows', access: 'view-only' },
      { type: 'control.mode', mode: 'control' },
      {
        type: 'screens.list',
        screens: [{ id: '1', number: 1, label: '', width: 1920, height: 1080, primary: true }],
        activeId: '1',
      },
      { type: 'screens.select', screenId: '1' },
      { type: 'screens.get-thumbnails' },
      { type: 'screens.thumbnail', screenId: '1', image: 'data:image/jpeg;base64,/9j/4A==' },
    ];
    for (const msg of messages) expect(ControlMessageSchema.parse(roundTrip(msg))).toEqual(msg);
  });

  it('accepts only small JPEG thumbnails', () => {
    const images = [
      'https://evil.test/track.jpg',
      'data:image/svg+xml;base64,AAAA',
      'data:image/jpeg;base64,"><script>',
      `data:image/jpeg;base64,${'A'.repeat(100_000)}`,
    ];
    for (const image of images) {
      const message = { type: 'screens.thumbnail', screenId: '1', image };
      expect(ControlMessageSchema.safeParse(message).success).toBe(false);
    }
  });

  it('rejects unknown types', () => {
    expect(ControlMessageSchema.safeParse({ type: 'auth.skip' }).success).toBe(false);
  });
});

describe('input schemas', () => {
  it('round-trips events', () => {
    const events: InputEvent[] = [
      { t: 'pm', s: '1', x: 0, y: 1, n: 0 },
      { t: 'pd', s: '1', b: 0, x: 0.5, y: 0.25, n: 1 },
      { t: 'pu', s: '1', b: 4, x: 0.5, y: 0.25, n: 2 },
      { t: 'wh', dx: 0, dy: -120 },
      { t: 'kd', code: 'KeyA' },
      { t: 'ku', code: 'KeyA' },
      { t: 'release-all' },
    ];
    for (const event of events) expect(InputEventSchema.parse(roundTrip(event))).toEqual(event);
  });

  it('rejects values outside of the screen and unknown buttons', () => {
    const invalid = [
      { t: 'pm', s: '1', x: 1.01, y: 0, n: 0 },
      { t: 'pm', s: '1', x: 0, y: -0.1, n: 0 },
      { t: 'pd', s: '1', b: 5, x: 0, y: 0, n: 0 },
      { t: 'wh', dx: 0, dy: 1e9 },
      { t: 'kd', code: '' },
    ];
    for (const event of invalid) expect(InputEventSchema.safeParse(event).success).toBe(false);
  });

  it('does not accept moves on the reliable channel', () => {
    expect(KeysChannelEventSchema.safeParse({ t: 'pm', s: '1', x: 0, y: 0, n: 0 }).success).toBe(
      false,
    );
  });
});
