import { z } from 'zod';
import { DeviceIdSchema, ErrorCodeSchema, OsSchema } from './common.js';
import {
  RtcAnswerSchema,
  RtcIceSchema,
  RtcMessageSchema,
  RtcOfferSchema,
  SessionEndSchema,
  SessionIncomingSchema,
  SessionReadySchema,
  SessionRequestSchema,
  SessionResumedSchema,
  SessionResumeSchema,
} from './session.js';

/** Size of the address book. */
export const MAX_CONTACTS = 1000;

const clientInfo = {
  protocolVersion: z.number().int().positive(),
  appVersion: z.string().min(1),
  os: OsSchema,
};

export const StudentHelloSchema = z.object({
  type: z.literal('hello'),
  role: z.literal('student'),
  deviceId: DeviceIdSchema,
  deviceSecret: z.string().min(32),
  ...clientInfo,
});

export const TeacherHelloSchema = z.object({
  type: z.literal('hello'),
  role: z.literal('teacher'),
  teacherKey: z.string().min(1),
  teacherName: z.string().min(1).max(100),
  ...clientInfo,
});

export const HelloSchema = z.discriminatedUnion('role', [StudentHelloSchema, TeacherHelloSchema]);

export const HelloOkSchema = z.object({ type: z.literal('hello.ok') });

export const ErrorMessageSchema = z.object({
  type: z.literal('error'),
  code: ErrorCodeSchema,
  message: z.string(),
});

/** Teacher: which of these devices are online? */
export const DeviceStatusSchema = z.object({
  type: z.literal('device.status'),
  deviceIds: z.array(DeviceIdSchema).max(MAX_CONTACTS),
});

export const DeviceStatusResultSchema = z.object({
  type: z.literal('device.status.result'),
  online: z.array(DeviceIdSchema),
});

/** Messages a client may send to the server. Extended phase by phase. */
export const ClientMessageSchema = z.union([
  HelloSchema,
  DeviceStatusSchema,
  SessionRequestSchema,
  SessionEndSchema,
  SessionResumeSchema,
  RtcMessageSchema,
]);
/** Messages the server may send to a client. Extended phase by phase. */
export const ServerMessageSchema = z.discriminatedUnion('type', [
  HelloOkSchema,
  ErrorMessageSchema,
  DeviceStatusResultSchema,
  SessionIncomingSchema,
  SessionReadySchema,
  SessionEndSchema,
  SessionResumedSchema,
  RtcOfferSchema,
  RtcAnswerSchema,
  RtcIceSchema,
]);

export type StudentHello = z.infer<typeof StudentHelloSchema>;
export type TeacherHello = z.infer<typeof TeacherHelloSchema>;
export type Hello = z.infer<typeof HelloSchema>;
export type HelloOk = z.infer<typeof HelloOkSchema>;
export type ErrorMessage = z.infer<typeof ErrorMessageSchema>;
export type ClientMessage = z.infer<typeof ClientMessageSchema>;
export type ServerMessage = z.infer<typeof ServerMessageSchema>;
