import type { AddressInfo } from 'node:net';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { PROTOCOL_VERSION, ServerMessageSchema, type ServerMessage } from '@remote-desk/protocol';
import { buildApp } from '../src/app.js';

const TEACHER_KEY = 'test-teacher-key-123';
const SECRET = 's'.repeat(64);
const clientInfo = { protocolVersion: PROTOCOL_VERSION, appVersion: '0.0.0', os: 'windows' };

/** WebSocket client with an awaitable inbox. */
class TestClient {
  private readonly inbox: ServerMessage[] = [];
  private readonly waiters: ((m: ServerMessage) => void)[] = [];
  readonly closed: Promise<number>;

  private constructor(private readonly socket: WebSocket) {
    socket.on('message', (data) => {
      const message = ServerMessageSchema.parse(JSON.parse(data.toString()));
      const waiter = this.waiters.shift();
      if (waiter) waiter(message);
      else this.inbox.push(message);
    });
    this.closed = new Promise((resolve) => socket.on('close', resolve));
  }

  static async open(url: string): Promise<TestClient> {
    const socket = new WebSocket(url);
    const client = new TestClient(socket);
    await new Promise((resolve, reject) => {
      socket.once('open', resolve);
      socket.once('error', reject);
    });
    return client;
  }

  send(message: object): void {
    this.socket.send(JSON.stringify(message));
  }

  next(): Promise<ServerMessage> {
    const message = this.inbox.shift();
    if (message) return Promise.resolve(message);
    return new Promise((resolve) => this.waiters.push(resolve));
  }

  close(): void {
    this.socket.close();
  }
}

describe('signaling', () => {
  let app: FastifyInstance;
  let url: string;

  beforeEach(async () => {
    app = buildApp({ teacherKey: TEACHER_KEY, dbPath: ':memory:' });
    await app.listen({ host: '127.0.0.1', port: 0 });
    url = `ws://127.0.0.1:${(app.server.address() as AddressInfo).port}/ws`;
  });
  afterEach(() => app.close());

  const hello = async (message: object): Promise<[TestClient, ServerMessage]> => {
    const client = await TestClient.open(url);
    client.send({ type: 'hello', ...clientInfo, ...message });
    return [client, await client.next()];
  };
  const student = async (): Promise<TestClient> => {
    const [client, reply] = await hello({
      role: 'student',
      deviceId: '123456789',
      deviceSecret: SECRET,
    });
    expect(reply).toEqual({ type: 'hello.ok' });
    return client;
  };
  const teacher = async (): Promise<TestClient> => {
    const [client, reply] = await hello({
      role: 'teacher',
      teacherKey: TEACHER_KEY,
      teacherName: 'Anna',
    });
    expect(reply).toEqual({ type: 'hello.ok' });
    return client;
  };
  const startSession = async (t: TestClient, s: TestClient): Promise<string> => {
    t.send({ type: 'session.request', deviceId: '123456789' });
    const incoming = await s.next();
    if (incoming.type !== 'session.incoming') throw new Error(`unexpected ${incoming.type}`);
    expect(incoming.teacherName).toBe('Anna');
    const ready = { type: 'session.ready', sessionId: incoming.sessionId, iceServers: [] };
    expect(await s.next()).toEqual(ready);
    expect(await t.next()).toEqual(ready);
    return incoming.sessionId;
  };

  it('relays negotiation between the teacher and the student', async () => {
    const s = await student();
    const t = await teacher();
    const sessionId = await startSession(t, s);

    const offer = { type: 'rtc.offer', sessionId, sdp: 'offer' };
    t.send(offer);
    expect(await s.next()).toEqual(offer);
    const answer = { type: 'rtc.answer', sessionId, sdp: 'answer' };
    s.send(answer);
    expect(await t.next()).toEqual(answer);
    const ice = { type: 'rtc.ice', sessionId, candidate: { candidate: 'c', sdpMid: '0' } };
    s.send(ice);
    expect(await t.next()).toEqual(ice);

    s.send({ type: 'session.end', sessionId, reason: 'student-ended' });
    expect(await t.next()).toEqual({ type: 'session.end', sessionId, reason: 'student-ended' });
    // Both sides are free again.
    await startSession(t, s);
  });

  it('tells only the teacher which devices are online', async () => {
    const s = await student();
    const t = await teacher();
    const request = { type: 'device.status', deviceIds: ['123456789', '987654321'] };
    t.send(request);
    expect(await t.next()).toEqual({ type: 'device.status.result', online: ['123456789'] });
    s.send(request);
    expect(await s.next()).toMatchObject({ type: 'error', code: 'BAD_REQUEST' });
  });

  it('ends the session when a side disconnects', async () => {
    const s = await student();
    const t = await teacher();
    const sessionId = await startSession(t, s);
    s.close();
    expect(await t.next()).toEqual({ type: 'session.end', sessionId, reason: 'peer-disconnected' });
    t.send({ type: 'session.request', deviceId: '123456789' });
    expect(await t.next()).toMatchObject({ type: 'error', code: 'DEVICE_OFFLINE' });
  });

  it('reports a busy device', async () => {
    const s = await student();
    await startSession(await teacher(), s);
    const other = await teacher();
    other.send({ type: 'session.request', deviceId: '123456789' });
    expect(await other.next()).toMatchObject({ type: 'error', code: 'DEVICE_BUSY' });
  });

  it('rejects a wrong teacher key and then rate-limits the attempts', async () => {
    const bad = { role: 'teacher', teacherKey: 'wrong', teacherName: 'Eve' };
    for (let i = 0; i < 10; i++) {
      const [client, reply] = await hello(bad);
      expect(reply).toMatchObject({ type: 'error', code: 'BAD_TEACHER_KEY' });
      expect(await client.closed).toBe(4000);
    }
    const [, reply] = await hello({ ...bad, teacherKey: TEACHER_KEY });
    expect(reply).toMatchObject({ type: 'error', code: 'RATE_LIMITED' });
  });

  it('does not let another device take an id', async () => {
    await student();
    const [, reply] = await hello({
      role: 'student',
      deviceId: '123456789',
      deviceSecret: 'x'.repeat(64),
    });
    expect(reply).toMatchObject({ type: 'error', code: 'ID_TAKEN' });
  });

  it('replaces the old connection of the same device', async () => {
    const old = await student();
    const current = await student();
    expect(await old.closed).toBe(4001);
    await startSession(await teacher(), current);
  });

  it('rejects an incompatible protocol version', async () => {
    const [, reply] = await hello({
      role: 'student',
      deviceId: '123456789',
      deviceSecret: SECRET,
      protocolVersion: PROTOCOL_VERSION + 1,
    });
    expect(reply).toMatchObject({ type: 'error', code: 'VERSION_MISMATCH' });
  });

  it('requires hello first', async () => {
    const client = await TestClient.open(url);
    client.send({ type: 'session.request', deviceId: '123456789' });
    expect(await client.next()).toMatchObject({ type: 'error', code: 'BAD_REQUEST' });
    expect(await client.closed).toBe(4000);
  });

  it('does not let a student request sessions or send offers', async () => {
    const s = await student();
    s.send({ type: 'session.request', deviceId: '987654321' });
    expect(await s.next()).toMatchObject({ type: 'error', code: 'BAD_REQUEST' });
    const sessionId = await startSession(await teacher(), s);
    s.send({ type: 'rtc.offer', sessionId, sdp: 'offer' });
    expect(await s.next()).toMatchObject({ type: 'error', code: 'BAD_REQUEST' });
  });

  it('ignores session messages from outsiders', async () => {
    const s = await student();
    const t = await teacher();
    const sessionId = await startSession(t, s);
    const outsider = await teacher();
    outsider.send({ type: 'rtc.offer', sessionId, sdp: 'evil' });
    outsider.send({ type: 'session.end', sessionId, reason: 'teacher-ended' });
    outsider.send({ type: 'session.request', deviceId: '000000000' });
    await outsider.next(); // the server has processed everything above
    t.send({ type: 'rtc.offer', sessionId, sdp: 'good' });
    expect(await s.next()).toMatchObject({ type: 'rtc.offer', sdp: 'good' });
  });
});
