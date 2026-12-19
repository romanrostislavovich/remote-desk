import { z } from 'zod';

/** 9-digit device id, stored without spaces (UI formats it as `123 456 789`). */
export const DeviceIdSchema = z.string().regex(/^\d{9}$/, 'Device id must be 9 digits');
export type DeviceId = z.infer<typeof DeviceIdSchema>;

export const OsSchema = z.enum(['windows', 'macos', 'linux']);
export type Os = z.infer<typeof OsSchema>;

export const ErrorCodeSchema = z.enum([
  'BAD_REQUEST',
  'BAD_TEACHER_KEY',
  'DEVICE_OFFLINE',
  'DEVICE_BUSY',
  'ID_TAKEN',
  'VERSION_MISMATCH',
  'RATE_LIMITED',
  'INTERNAL',
]);
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;
