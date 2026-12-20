import { z } from 'zod';
import { DeviceIdSchema } from './common.js';

export const SessionIdSchema = z.uuid();

/** Why a session is over. Set by the side that ends it and relayed to the other one. */
export const SessionEndReasonSchema = z.enum([
  'declined',
  'student-ended',
  'teacher-ended',
  'peer-disconnected',
  'consent-timeout',
  /** Nobody entered the one-time password. */
  'otp-timeout',
  'too-many-attempts',
  'connection-failed',
  'capture-failed',
  /** Every monitor the student has allowed was disconnected. */
  'screen-removed',
  /** The student's app restarts with administrator rights. */
  'restarting',
]);

export const SessionRequestSchema = z.object({
  type: z.literal('session.request'),
  deviceId: DeviceIdSchema,
});

export const SessionIncomingSchema = z.object({
  type: z.literal('session.incoming'),
  sessionId: SessionIdSchema,
  teacherName: z.string().min(1).max(100),
});

export const IceServerSchema = z.object({
  urls: z.array(z.string().regex(/^(stun|turns?):/)).min(1),
  username: z.string().optional(),
  credential: z.string().optional(),
});

export const SessionReadySchema = z.object({
  type: z.literal('session.ready'),
  sessionId: SessionIdSchema,
  iceServers: z.array(IceServerSchema),
});

export const SessionEndSchema = z.object({
  type: z.literal('session.end'),
  sessionId: SessionIdSchema,
  reason: SessionEndReasonSchema,
});

const sdp = z.string().min(1).max(200_000);

/** Always sent by the teacher: the student only answers, so there is no offer glare. */
export const RtcOfferSchema = z.object({
  type: z.literal('rtc.offer'),
  sessionId: SessionIdSchema,
  sdp,
});

export const RtcAnswerSchema = z.object({
  type: z.literal('rtc.answer'),
  sessionId: SessionIdSchema,
  sdp,
});

export const RtcIceSchema = z.object({
  type: z.literal('rtc.ice'),
  sessionId: SessionIdSchema,
  candidate: z.object({
    candidate: z.string().max(2_000),
    sdpMid: z.string().max(64).nullish(),
    sdpMLineIndex: z.number().int().nonnegative().nullish(),
    usernameFragment: z.string().max(256).nullish(),
  }),
});

/** WebRTC negotiation messages, relayed by the server without interpretation. */
export const RtcMessageSchema = z.discriminatedUnion('type', [
  RtcOfferSchema,
  RtcAnswerSchema,
  RtcIceSchema,
]);

export type SessionEndReason = z.infer<typeof SessionEndReasonSchema>;
export type SessionIncoming = z.infer<typeof SessionIncomingSchema>;
export type SessionReady = z.infer<typeof SessionReadySchema>;
export type SessionEnd = z.infer<typeof SessionEndSchema>;
export type IceServer = z.infer<typeof IceServerSchema>;
export type RtcMessage = z.infer<typeof RtcMessageSchema>;
