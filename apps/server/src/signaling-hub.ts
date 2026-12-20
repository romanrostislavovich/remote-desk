import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import type { FastifyBaseLogger } from 'fastify';
import { WebSocket, type RawData } from 'ws';
import {
  ClientMessageSchema,
  PROTOCOL_VERSION,
  type ClientMessage,
  type ErrorCode,
  type Hello,
  type RtcMessage,
  type ServerMessage,
  type SessionEnd,
  type SessionEndReason,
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
  identity: { role: 'student'; deviceId: string } | { role: 'teacher'; name: string } | null;
  session: Session | null;
}

interface Session {
  id: string;
  teacher: Client;
  student: Client;
}

export interface SignalingHubOptions {
  registry: DeviceRegistry;
  teacherKey: string;
  turn: TurnConfig | null;
  log: FastifyBaseLogger;
}

const digest = (value: string): Buffer => createHash('sha256').update(value).digest();

/** Tracks online devices and relays negotiation between the two sides of a session. */
export class SignalingHub {
  private readonly clients = new Set<Client>();
  private readonly students = new Map<string, Client>();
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
    const client: Client = { socket, ip, alive: true, identity: null, session: null };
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
        this.endSession(previous, 'peer-disconnected');
        previous.socket.close(CLOSE_REPLACED, 'replaced');
      }
    }
    this.options.log.info({ role: hello.role }, 'client online');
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
    if (student.session) {
      this.sendError(teacher, 'DEVICE_BUSY', 'The device is in another session');
      return;
    }

    const session: Session = { id: randomUUID(), teacher, student };
    teacher.session = session;
    student.session = session;
    this.options.log.info({ sessionId: session.id }, 'session created');

    this.send(student, {
      type: 'session.incoming',
      sessionId: session.id,
      teacherName: teacher.identity.name,
    });
    const ready: ServerMessage = {
      type: 'session.ready',
      sessionId: session.id,
      iceServers: createIceServers(this.options.turn, session.id),
    };
    this.send(student, ready);
    this.send(teacher, ready);
  }

  private onSessionEnd(client: Client, message: SessionEnd): void {
    // Both sides may end the session at the same moment: a late message is not an error.
    if (client.session?.id === message.sessionId) this.endSession(client, message.reason);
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

  /** Ends the client's session, if any, and tells the other side why. */
  private endSession(client: Client, reason: SessionEndReason): void {
    const session = client.session;
    if (!session) return;
    session.teacher.session = null;
    session.student.session = null;
    const peer = session.teacher === client ? session.student : session.teacher;
    this.send(peer, { type: 'session.end', sessionId: session.id, reason });
    this.options.log.info({ sessionId: session.id, reason }, 'session ended');
  }

  private onClose(client: Client): void {
    this.clients.delete(client);
    this.endSession(client, 'peer-disconnected');
    if (client.identity?.role === 'student') {
      const { deviceId } = client.identity;
      if (this.students.get(deviceId) === client) this.students.delete(deviceId);
    }
  }

  private pingAll(): void {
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
