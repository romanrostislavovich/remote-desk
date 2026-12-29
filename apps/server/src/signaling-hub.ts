import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { FastifyBaseLogger } from 'fastify';
import { WebSocket, type RawData } from 'ws';
import {
  ClientMessageSchema,
  PROTOCOL_VERSION,
  type CaptureFailure,
  type ClientMessage,
  type ErrorCode,
  type Hello,
  type RtcMessage,
  type ServerMessage,
  type SessionEnd,
  type SessionEndReason,
  type SessionResume,
} from '@remote-desk/protocol';
import type { DeviceRegistry } from './device-registry.js';
import { createIceServers, type TurnConfig } from './ice-servers.js';
import { RateLimiter } from './rate-limiter.js';

const HELLO_TIMEOUT_MS = 10_000;
const PING_INTERVAL_MS = 20_000;
const MINUTE = 60_000;

const CLOSE_REJECTED = 4000;
/** Tells a student app that the same device has connected again elsewhere. */
const CLOSE_REPLACED = 4001;

interface Client {
  socket: WebSocket;
  ip: string;
  alive: boolean;
  /** What the app says about itself; only for the log. */
  app: { os: Hello['os']; appVersion: string } | null;
  identity: { role: 'student'; deviceId: string } | { role: 'teacher'; name: string } | null;
  session: Session | null;
}

type Side = 'teacher' | 'student';

interface Ending {
  reason: SessionEndReason;
  detail?: CaptureFailure | undefined;
}

interface Session {
  id: string;
  teacher: Client;
  student: Client;
  /** Digests of the resume tokens. */
  tokens: Record<Side, Buffer>;
  /** Sides that have lost the connection and may take the session back. */
  detached: Set<Side>;
  recoveryTimer: NodeJS.Timeout | undefined;
}

export interface SignalingHubOptions {
  registry: DeviceRegistry;
  teacherKey: string;
  turn: TurnConfig | null;
  /** How long a session waits for a side that has lost the connection. */
  sessionRecoveryMs: number;
  log: FastifyBaseLogger;
}

const digest = (value: string | Buffer): Buffer => createHash('sha256').update(value).digest();

/** Tracks online devices and relays negotiation between the two sides of a session. */
export class SignalingHub {
  private readonly clients = new Set<Client>();
  private readonly students = new Map<string, Client>();
  private readonly sessions = new Map<string, Session>();
  /** Why recent sessions ended, for a side that comes back too late. Cleared with the pings. */
  private readonly ended = new Map<string, Ending & { at: number }>();
  private readonly teacherKeyDigest: Buffer;
  private readonly failedAuth = new RateLimiter(10, MINUTE);
  private readonly registrations = new RateLimiter(20, 60 * MINUTE);
  private readonly sessionRequests = new RateLimiter(20, MINUTE);
  private readonly pingTimer: NodeJS.Timeout;

  constructor(private readonly options: SignalingHubOptions) {
    this.teacherKeyDigest = digest(options.teacherKey);
    this.pingTimer = setInterval(() => this.pingAll(), PING_INTERVAL_MS);
    this.pingTimer.unref();
  }

  accept(socket: WebSocket, ip: string): void {
    const client: Client = { socket, ip, alive: true, app: null, identity: null, session: null };
    this.clients.add(client);

    const helloTimer = setTimeout(() => {
      if (!client.identity) socket.terminate();
    }, HELLO_TIMEOUT_MS);

    socket.on('pong', () => (client.alive = true));
    socket.on('message', (data) => this.onMessage(client, data));
    socket.on('error', (err) => this.options.log.debug({ err }, 'socket error'));
    socket.on('close', () => {
      clearTimeout(helloTimer);
      this.onClose(client);
    });
  }

  close(): void {
    clearInterval(this.pingTimer);
    for (const session of this.sessions.values()) clearTimeout(session.recoveryTimer);
    for (const client of this.clients) client.socket.terminate();
  }

  private onMessage(client: Client, data: RawData): void {
    // A rejected or replaced socket may still deliver frames that were already in flight.
    if (client.socket.readyState !== WebSocket.OPEN) return;

    let message: ClientMessage;
    try {
      message = ClientMessageSchema.parse(JSON.parse(data.toString()));
    } catch {
      this.options.log.debug('invalid message');
      if (client.identity) this.sendError(client, 'BAD_REQUEST', 'Invalid message');
      else this.reject(client, 'BAD_REQUEST', 'Invalid message');
      return;
    }

    if (message.type === 'hello') {
      if (client.identity) this.sendError(client, 'BAD_REQUEST', 'Already authenticated');
      else this.onHello(client, message);
      return;
    }
    if (!client.identity) {
      this.reject(client, 'BAD_REQUEST', 'Expected hello');
      return;
    }

    switch (message.type) {
      case 'device.status':
        this.onDeviceStatus(client, message.deviceIds);
        break;
      case 'session.request':
        this.onSessionRequest(client, message.deviceId);
        break;
      case 'session.end':
        this.onSessionEnd(client, message);
        break;
      case 'session.resume':
        this.onSessionResume(client, message);
        break;
      default:
        this.relay(client, message);
    }
  }

  private onHello(client: Client, hello: Hello): void {
    if (hello.protocolVersion !== PROTOCOL_VERSION) {
      this.reject(client, 'VERSION_MISMATCH', 'Please update the app');
      return;
    }
    if (this.failedAuth.isBlocked(client.ip)) {
      this.reject(client, 'RATE_LIMITED', 'Too many attempts, try again later');
      return;
    }

    if (hello.role === 'teacher') {
      if (!timingSafeEqual(digest(hello.teacherKey), this.teacherKeyDigest)) {
        this.failedAuth.hit(client.ip);
        this.reject(client, 'BAD_TEACHER_KEY', 'Wrong teacher key');
        return;
      }
      client.identity = { role: 'teacher', name: hello.teacherName };
    } else {
      if (!this.authenticateStudent(client, hello.deviceId, hello.deviceSecret)) return;
      client.identity = { role: 'student', deviceId: hello.deviceId };
      const previous = this.students.get(hello.deviceId);
      this.students.set(hello.deviceId, client);
      if (previous) {
        // The new connection may take the session back with `session.resume`.
        this.detach(previous);
        previous.socket.close(CLOSE_REPLACED, 'replaced');
      }
    }
    client.app = { os: hello.os, appVersion: hello.appVersion.slice(0, 32) };
    this.options.log.info({ role: hello.role, ...client.app }, 'client online');
    this.send(client, { type: 'hello.ok' });
  }

  private authenticateStudent(client: Client, deviceId: string, secret: string): boolean {
    const { registry } = this.options;
    switch (registry.check(deviceId, secret)) {
      case 'known':
        registry.touch(deviceId);
        return true;
      case 'wrong-secret':
        this.failedAuth.hit(client.ip);
        this.reject(client, 'ID_TAKEN', 'Device id belongs to another device');
        return false;
      case 'unknown':
        if (this.registrations.isBlocked(client.ip)) {
          this.reject(client, 'RATE_LIMITED', 'Too many new devices, try again later');
          return false;
        }
        this.registrations.hit(client.ip);
        registry.register(deviceId, secret);
        return true;
    }
  }

  private onDeviceStatus(teacher: Client, deviceIds: string[]): void {
    if (teacher.identity?.role !== 'teacher') {
      this.sendError(teacher, 'BAD_REQUEST', 'Only for the teacher');
      return;
    }
    const online = deviceIds.filter((id) => this.students.has(id));
    this.send(teacher, { type: 'device.status.result', online });
  }

  private onSessionRequest(teacher: Client, deviceId: string): void {
    if (teacher.identity?.role !== 'teacher' || teacher.session) {
      this.sendError(teacher, 'BAD_REQUEST', 'Cannot request a session now');
      return;
    }
    if (this.sessionRequests.isBlocked(teacher.ip)) {
      this.sendError(teacher, 'RATE_LIMITED', 'Too many session requests');
      return;
    }
    this.sessionRequests.hit(teacher.ip);

    const student = this.students.get(deviceId);
    if (!student) {
      this.sendError(teacher, 'DEVICE_OFFLINE', 'The device is offline');
      return;
    }
    if (student.session || this.waitsForDevice(deviceId)) {
      this.sendError(teacher, 'DEVICE_BUSY', 'The device is in another session');
      return;
    }

    const tokens = { teacher: randomBytes(32), student: randomBytes(32) };
    const session: Session = {
      id: randomUUID(),
      teacher,
      student,
      tokens: { teacher: digest(tokens.teacher), student: digest(tokens.student) },
      detached: new Set(),
      recoveryTimer: undefined,
    };
    teacher.session = session;
    student.session = session;
    this.sessions.set(session.id, session);
    this.options.log.info(
      { sessionId: session.id, student: student.app, teacher: teacher.app },
      'session created',
    );

    this.send(student, {
      type: 'session.incoming',
      sessionId: session.id,
      teacherName: teacher.identity.name,
    });
    const iceServers = createIceServers(this.options.turn, session.id);
    for (const side of ['student', 'teacher'] as const) {
      this.send(session[side], {
        type: 'session.ready',
        sessionId: session.id,
        iceServers,
        resumeToken: tokens[side].toString('base64url'),
      });
    }
  }

  /** The device has lost the connection during a session that is still waiting for it. */
  private waitsForDevice(deviceId: string): boolean {
    for (const session of this.sessions.values()) {
      const { identity } = session.student;
      if (session.detached.has('student') && identity?.role === 'student') {
        if (identity.deviceId === deviceId) return true;
      }
    }
    return false;
  }

  /** A side that has connected again takes its session back. */
  private onSessionResume(client: Client, message: SessionResume): void {
    const { sessionId } = message;
    const session = this.sessions.get(sessionId);
    const identity = client.identity;
    const side: Side | undefined = identity?.role;
    const valid =
      session &&
      side &&
      !client.session &&
      timingSafeEqual(
        digest(Buffer.from(message.resumeToken, 'base64url')),
        session.tokens[side],
      ) &&
      // A device id is proven by its secret: the token alone does not move a session elsewhere.
      (identity?.role !== 'student' ||
        session.student.identity?.role !== 'student' ||
        session.student.identity.deviceId === identity.deviceId);
    if (!session || !side || !valid) {
      const { reason, detail } = this.ended.get(sessionId) ?? { reason: 'peer-disconnected' };
      this.send(client, { type: 'session.end', sessionId, reason, detail });
      return;
    }
    const previous = session[side];
    if (previous !== client) {
      // The server may not have noticed yet that the old connection is dead.
      previous.session = null;
      previous.socket.terminate();
    }
    session[side] = client;
    client.session = session;
    session.detached.delete(side);
    if (session.detached.size === 0) {
      clearTimeout(session.recoveryTimer);
      session.recoveryTimer = undefined;
    }
    this.options.log.info({ sessionId, side }, 'session resumed');
    const resumed: ServerMessage = { type: 'session.resumed', sessionId };
    this.send(session.teacher, resumed);
    this.send(session.student, resumed);
  }

  /** The client's connection is gone; its session waits for it a while. */
  private detach(client: Client): void {
    const session = client.session;
    if (!session) return;
    client.session = null;
    const side: Side = session.teacher === client ? 'teacher' : 'student';
    session.detached.add(side);
    this.options.log.info({ sessionId: session.id, side }, 'session waits for a side');
    session.recoveryTimer ??= setTimeout(
      () => this.finish(session, { reason: 'peer-disconnected' }, null),
      this.options.sessionRecoveryMs,
    );
  }

  private onSessionEnd(client: Client, message: SessionEnd): void {
    // Both sides may end the session at the same moment: a late message is not an error.
    const { session } = client;
    if (session?.id === message.sessionId) this.finish(session, message, client);
  }

  private relay(client: Client, message: RtcMessage): void {
    const session = client.session;
    if (session?.id !== message.sessionId) return;
    const fromTeacher = session.teacher === client;
    if (
      (message.type === 'rtc.offer' && !fromTeacher) ||
      (message.type === 'rtc.answer' && fromTeacher)
    ) {
      this.sendError(client, 'BAD_REQUEST', 'Unexpected message for this role');
      return;
    }
    this.send(fromTeacher ? session.student : session.teacher, message);
  }

  /** Tells every connected side of the session except `from` why it is over. */
  private finish(session: Session, { reason, detail }: Ending, from: Client | null): void {
    clearTimeout(session.recoveryTimer);
    this.sessions.delete(session.id);
    this.ended.set(session.id, { reason, detail, at: Date.now() });
    for (const side of ['teacher', 'student'] as const) {
      const client = session[side];
      if (client.session !== session) continue; // detached
      client.session = null;
      if (client !== from)
        this.send(client, { type: 'session.end', sessionId: session.id, reason, detail });
    }
    this.options.log.info({ sessionId: session.id, reason, detail }, 'session ended');
  }

  private onClose(client: Client): void {
    this.clients.delete(client);
    this.detach(client);
    if (client.identity?.role === 'student') {
      const { deviceId } = client.identity;
      if (this.students.get(deviceId) === client) this.students.delete(deviceId);
    }
  }

  private pingAll(): void {
    const old = Date.now() - this.options.sessionRecoveryMs;
    for (const [id, { at }] of this.ended) if (at < old) this.ended.delete(id);
    for (const client of this.clients) {
      if (!client.alive) {
        client.socket.terminate();
        continue;
      }
      client.alive = false;
      client.socket.ping();
    }
  }

  private send(client: Client, message: ServerMessage): void {
    if (client.socket.readyState === WebSocket.OPEN) client.socket.send(JSON.stringify(message));
  }

  private sendError(client: Client, code: ErrorCode, message: string): void {
    this.send(client, { type: 'error', code, message });
  }

  private reject(client: Client, code: ErrorCode, message: string): void {
    this.sendError(client, code, message);
    client.socket.close(CLOSE_REJECTED, code);
  }
}
