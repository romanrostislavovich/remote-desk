import { z } from 'zod';
import { ClipboardSetSchema, ClipboardSyncSchema } from './clipboard.js';
import { OsSchema } from './common.js';
import { AuthFailSchema, AuthOtpSchema } from './otp.js';
import {
  ScreensGetThumbnailsSchema,
  ScreensListSchema,
  ScreensSelectSchema,
  ScreensThumbnailSchema,
} from './screens.js';
import {
  ElevationDeclinedSchema,
  ElevationRequestSchema,
  ElevationSchema,
  ObstacleMessageSchema,
} from './system.js';
import { PointerHideSchema, PointerLaserSchema, PointerStrokeSchema } from './pointer.js';
import { VideoQualityMessageSchema } from './video.js';

/** Label of the reliable, ordered data channel that carries `ControlMessage`s. */
export const CONTROL_CHANNEL = 'control';

/** What the teacher may do (as allowed by the student) or is doing right now. */
export const ControlModeSchema = z.enum(['view-only', 'control']);
export type ControlMode = z.infer<typeof ControlModeSchema>;

/** Student -> teacher: the password is right, the student has not decided yet. */
export const AuthPendingConsentSchema = z.object({ type: z.literal('auth.pending-consent') });

/** Student -> teacher: the student allowed the session. No video or input before this message. */
export const AuthOkSchema = z.object({
  type: z.literal('auth.ok'),
  studentName: z.string().max(100),
  os: OsSchema,
  /** The most the student has agreed to; it is also the mode the session starts in. */
  access: ControlModeSchema,
  elevation: ElevationSchema,
});

/** Teacher -> student: switch the mode. Has no effect beyond the access given by the student. */
export const ControlModeMessageSchema = z.object({
  type: z.literal('control.mode'),
  mode: ControlModeSchema,
});

/** Messages on the P2P `control` channel. Extended phase by phase. */
export const ControlMessageSchema = z.discriminatedUnion('type', [
  AuthOtpSchema,
  AuthFailSchema,
  AuthPendingConsentSchema,
  AuthOkSchema,
  ControlModeMessageSchema,
  ScreensListSchema,
  ScreensSelectSchema,
  ScreensGetThumbnailsSchema,
  ScreensThumbnailSchema,
  ClipboardSetSchema,
  ClipboardSyncSchema,
  ObstacleMessageSchema,
  ElevationRequestSchema,
  ElevationDeclinedSchema,
  VideoQualityMessageSchema,
  PointerLaserSchema,
  PointerStrokeSchema,
  PointerHideSchema,
]);

export type AuthOk = z.infer<typeof AuthOkSchema>;
export type ControlMessage = z.infer<typeof ControlMessageSchema>;
