import { z } from 'zod';

export const HealthResponseSchema = z.object({
  status: z.literal('ok'),
  version: z.string(),
  protocolVersion: z.number().int(),
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;
