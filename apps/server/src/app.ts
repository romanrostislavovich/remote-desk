import type { IncomingMessage } from 'node:http';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { WebSocketServer } from 'ws';
import { PROTOCOL_VERSION, SESSION_RECOVERY_MS, type HealthResponse } from '@remote-desk/protocol';
import { DeviceRegistry } from './device-registry.js';
import type { TurnConfig } from './ice-servers.js';
import { SignalingHub } from './signaling-hub.js';
import { APP_VERSION } from './version.js';

export interface AppConfig {
  teacherKey: string;
  dbPath: string;
  trustProxy?: boolean;
  turn?: TurnConfig | null;
  sessionRecoveryMs?: number;
}

const MAX_MESSAGE_BYTES = 256 * 1024;

export function buildApp(config: AppConfig, options: FastifyServerOptions = {}): FastifyInstance {
  const app = Fastify(options);

  app.get('/health', async (): Promise<HealthResponse> => ({
    status: 'ok',
    version: APP_VERSION,
    protocolVersion: PROTOCOL_VERSION,
  }));

  const registry = new DeviceRegistry(config.dbPath);
  const hub = new SignalingHub({
    registry,
    teacherKey: config.teacherKey,
    turn: config.turn ?? null,
    sessionRecoveryMs: config.sessionRecoveryMs ?? SESSION_RECOVERY_MS,
    log: app.log,
  });
  const wss = new WebSocketServer({
    server: app.server,
    path: '/ws',
    maxPayload: MAX_MESSAGE_BYTES,
  });
  wss.on('connection', (socket, request) =>
    hub.accept(socket, clientAddress(request, config.trustProxy ?? false)),
  );
  // ws re-emits HTTP server errors (e.g. a busy port); `listen` already reports them.
  wss.on('error', () => undefined);

  // Open sockets would keep the HTTP server from closing, so drop them first.
  app.addHook('preClose', async () => {
    hub.close();
    wss.close();
  });
  app.addHook('onClose', async () => registry.close());

  return app;
}

/** The last address in the header is the one our own proxy has seen; the others can be made up. */
function clientAddress(request: IncomingMessage, trustProxy: boolean): string {
  const forwarded = trustProxy ? String(request.headers['x-forwarded-for'] ?? '') : '';
  return forwarded.split(',').at(-1)?.trim() || (request.socket.remoteAddress ?? 'unknown');
}
