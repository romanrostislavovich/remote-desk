import { describe, expect, it } from 'vitest';
import {
  CLIPBOARD_IMAGE_MAX_BYTES,
  ClipboardImageMessageSchema,
  ClientMessageSchema,
  ControlMessageSchema,
  FilesMessageSchema,
  InputEventSchema,
  KeysChannelEventSchema,
  ServerMessageSchema,
  type ClientMessage,
  type ClipboardImageMessage,
  type ControlMessage,
  type FilesMessage,
  type InputEvent,
  type ServerMessage,
} from '../src/index.js';

const roundTrip = <T>(value: T): unknown => JSON.parse(JSON.stringify(value));
const sessionId = '6f1c0f0e-7a53-4d0a-9d0e-0f6b1f2a3c4d';
const resumeToken = 'A'.repeat(42) + '_';

describe('session schemas', () => {
  it('round-trips client messages', () => {
    const messages: ClientMessage[] = [
      { type: 'session.request', deviceId: '123456789' },
      { type: 'session.end', sessionId, reason: 'declined' },
      { type: 'session.resume', sessionId, resumeToken },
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
        resumeToken,
      },
      { type: 'session.resumed', sessionId },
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
      { type: 'session.resume', sessionId, resumeToken: 'short' },
      { type: 'session.resume', sessionId, resumeToken: resumeToken.slice(1) + '=' },
    ];
    for (const msg of invalid) expect(ClientMessageSchema.safeParse(msg).success).toBe(false);
  });

  it('only lets ICE server urls through', () => {
    const iceServers = [{ urls: ['https://evil.test'] }];
    const msg = { type: 'session.ready', sessionId, iceServers, resumeToken };
    expect(ServerMessageSchema.safeParse(msg).success).toBe(false);
  });
});

describe('control channel schemas', () => {
  it('round-trips messages', () => {
    const messages: ControlMessage[] = [
      { type: 'auth.pending-consent' },
      {
        type: 'auth.ok',
        studentName: '',
        os: 'windows',
        access: 'view-only',
        elevation: 'elevated',
      },
      { type: 'system.obstacle', obstacle: 'secure-desktop', assisted: true },
      { type: 'system.obstacle', obstacle: null, assisted: false },
      { type: 'elevation.request' },
      { type: 'elevation.declined' },
      { type: 'control.mode', mode: 'control' },
      {
        type: 'screens.list',
        screens: [{ id: '1', number: 1, label: '', width: 1920, height: 1080, primary: true }],
        activeId: '1',
      },
      { type: 'screens.select', screenId: '1' },
      { type: 'screens.get-thumbnails' },
      { type: 'clipboard.set', text: 'const a = 1;' },
      { type: 'clipboard.sync', enabled: false },
      { type: 'video.quality', quality: 'sharp' },
      { type: 'pointer.laser', screenId: '1', x: 0.5, y: 1 },
      { type: 'pointer.stroke', screenId: '1', stroke: 3, points: [{ x: 0, y: 0.25 }], end: true },
      { type: 'pointer.hide' },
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
    const quality = { type: 'video.quality', quality: 'ultra' };
    expect(ControlMessageSchema.safeParse(quality).success).toBe(false);
    const outside = { type: 'pointer.laser', screenId: '1', x: 1.5, y: 0 };
    expect(ControlMessageSchema.safeParse(outside).success).toBe(false);
    const points = Array.from({ length: 65 }, () => ({ x: 0, y: 0 }));
    const long = { type: 'pointer.stroke', screenId: '1', stroke: 1, points, end: false };
    expect(ControlMessageSchema.safeParse(long).success).toBe(false);
  });
});

describe('clipboard image schemas', () => {
  it('round-trips messages', () => {
    const messages: ClipboardImageMessage[] = [
      { type: 'image.start', id: 1, bytes: 1000, sha256: 'a'.repeat(64) },
      { type: 'image.end', id: 1 },
    ];
    for (const msg of messages) {
      expect(ClipboardImageMessageSchema.parse(roundTrip(msg))).toEqual(msg);
    }
  });

  it('rejects images that are too large and broken hashes', () => {
    const invalid = [
      { type: 'image.start', id: 1, bytes: CLIPBOARD_IMAGE_MAX_BYTES + 1, sha256: 'a'.repeat(64) },
      { type: 'image.start', id: 1, bytes: 0, sha256: 'a'.repeat(64) },
      { type: 'image.start', id: 1, bytes: 10, sha256: 'A'.repeat(64) },
      { type: 'image.end', id: -1 },
    ];
    for (const msg of invalid)
      expect(ClipboardImageMessageSchema.safeParse(msg).success).toBe(false);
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

describe('files channel schemas', () => {
  it('round-trips messages', () => {
    const entry = { name: 'a.ts', kind: 'file', link: false, size: 1, modified: 1.5 } as const;
    const messages: FilesMessage[] = [
      { type: 'fs.request', id: 1, request: { op: 'list', path: '' } },
      { type: 'fs.request', id: 2, request: { op: 'rename', path: 'C:\\a', name: 'b' } },
      { type: 'fs.request', id: 3, request: { op: 'trash', paths: ['/a', '/b'] } },
      {
        type: 'fs.response',
        id: 1,
        listing: { path: '/', parent: '', separator: '/', entries: [entry] },
        more: false,
      },
      { type: 'fs.error', id: 1, code: 'not-found' },
      { type: 'transfer.download', id: 4, sources: ['/a'] },
      { type: 'transfer.upload', id: 5, targetFolder: '/a', conflict: 'replace' },
      { type: 'transfer.total', id: 5, total: { files: 1, bytes: 5e12 } },
      { type: 'transfer.item', id: 5, item: { type: 'folder', path: ['a', 'b'] } },
      { type: 'transfer.item', id: 5, item: { type: 'file-end', sha256: 'a'.repeat(64) } },
      { type: 'transfer.ack', id: 5, bytes: 10, files: 0 },
      {
        type: 'transfer.finished',
        id: 5,
        files: 1,
        skippedCount: 1,
        skipped: [{ path: 'a/b', code: 'in-use' }],
      },
      { type: 'transfer.cancel', id: 5 },
    ];
    for (const msg of messages) expect(FilesMessageSchema.parse(roundTrip(msg))).toEqual(msg);
  });

  it('rejects unknown operations and empty paths', () => {
    const invalid = [
      { type: 'fs.request', id: 1, request: { op: 'execute', path: '/a' } },
      { type: 'fs.request', id: -1, request: { op: 'list', path: '' } },
      { type: 'transfer.download', id: 1, sources: [] },
      { type: 'transfer.item', id: 1, item: { type: 'folder', path: [] } },
    ];
    for (const msg of invalid) expect(FilesMessageSchema.safeParse(msg).success).toBe(false);
  });
});
