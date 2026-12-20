import { z } from 'zod';

/**
 * Administrator rights of the student's app. `available`: it can be restarted with them, if the
 * student agrees. `unavailable`: not on Windows, or the account is not an administrator.
 */
export const ElevationSchema = z.enum(['elevated', 'available', 'unavailable']);
export type Elevation = z.infer<typeof ElevationSchema>;

/**
 * Why the teacher's input has no effect. `secure-desktop`: a UAC prompt or the lock screen, which is
 * not in the picture either. `administrator-window`: the active window has more rights than the app.
 */
export const ObstacleSchema = z.enum(['secure-desktop', 'administrator-window']);
export type Obstacle = z.infer<typeof ObstacleSchema>;

/**
 * Student -> teacher: sent whenever it changes. `assisted`: the RemoteDesk service on the student's
 * computer passes the input there, and the picture of a secure desktop comes in the usual video.
 * An administrator window is then no obstacle and is not reported.
 */
export const ObstacleMessageSchema = z.object({
  type: z.literal('system.obstacle'),
  obstacle: ObstacleSchema.nullable(),
  assisted: z.boolean(),
});

/** Teacher -> student: please restart the app with administrator rights. */
export const ElevationRequestSchema = z.object({ type: z.literal('elevation.request') });

/** Student -> teacher: not now. If the student agrees, the session ends with `restarting`. */
export const ElevationDeclinedSchema = z.object({ type: z.literal('elevation.declined') });
