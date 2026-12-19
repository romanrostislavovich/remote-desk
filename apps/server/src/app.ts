import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { PROTOCOL_VERSION, type HealthResponse } from '@remote-desk/protocol';
import { APP_VERSION } from './version.js';

export function buildApp(options: FastifyServerOptions = {}): FastifyInstance {
  const app = Fastify(options);

  app.get('/health', async (): Promise<HealthResponse> => ({
    status: 'ok',
    version: APP_VERSION,
    protocolVersion: PROTOCOL_VERSION,
  }));

  return app;
}
