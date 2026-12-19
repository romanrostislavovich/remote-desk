import { afterAll, describe, expect, it } from 'vitest';
import { HealthResponseSchema, PROTOCOL_VERSION } from '@remote-desk/protocol';
import { buildApp } from '../src/app.js';

describe('GET /health', () => {
  const app = buildApp({ teacherKey: 'test-teacher-key', dbPath: ':memory:' });
  afterAll(() => app.close());

  it('returns ok with protocol version', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    const body = HealthResponseSchema.parse(res.json());
    expect(body.protocolVersion).toBe(PROTOCOL_VERSION);
  });
});
