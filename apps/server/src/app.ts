import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { WebSocketServer } from 'ws';
import { PROTOCOL_VERSION, type HealthResponse } from '@remote-desk/protocol';
import { DeviceRegistry } from './device-registry.js';
import { SignalingHub } from './signaling-hub.js';
import { APP_VERSION } from './version.js';

export interface AppConfig {
  teacherKey: string;
  dbPath: string;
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
  const hub = new SignalingHub({ registry, teacherKey: config.teacherKey, log: app.log });
  const wss = new WebSocketServer({
    server: app.server,
    path: '/ws',
    maxPayload: MAX_MESSAGE_BYTES,
  });
  wss.on('connection', (socket, request) =>
    hub.accept(socket, request.socket.remoteAddress ?? 'unknown'),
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
