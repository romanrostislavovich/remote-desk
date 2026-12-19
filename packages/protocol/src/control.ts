import { z } from 'zod';
import { OsSchema } from './common.js';

/** Label of the reliable, ordered data channel that carries `ControlMessage`s. */
export const CONTROL_CHANNEL = 'control';

/** Student -> teacher: connected, the student has not decided yet. */
export const AuthPendingConsentSchema = z.object({ type: z.literal('auth.pending-consent') });

/** Student -> teacher: the student allowed the session. No video or input before this message. */
export const AuthOkSchema = z.object({
  type: z.literal('auth.ok'),
  studentName: z.string().max(100),
  os: OsSchema,
});

/** Messages on the P2P `control` channel. Extended phase by phase. */
export const ControlMessageSchema = z.discriminatedUnion('type', [
  AuthPendingConsentSchema,
  AuthOkSchema,
]);

export type AuthOk = z.infer<typeof AuthOkSchema>;
export type ControlMessage = z.infer<typeof ControlMessageSchema>;
