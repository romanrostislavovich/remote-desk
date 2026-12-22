import { z } from 'zod';
import { ScreenIdSchema } from './screens.js';

/** Points of a stroke in one message; the teacher sends a long stroke in several. */
export const POINTER_MAX_POINTS = 64;

/** Position on the monitor: 0 is the left / top edge, 1 is the right / bottom one. */
const PointSchema = z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) });

/**
 * Teacher -> student, only in control mode: the laser dot of the pointer. Shown over the student's
 * screen and not applied as input; the student's mouse stays where it is.
 */
export const PointerLaserSchema = z.object({
  type: z.literal('pointer.laser'),
  screenId: ScreenIdSchema,
  ...PointSchema.shape,
});

/** Teacher -> student: more of a stroke. It fades away a few seconds after `end`. */
export const PointerStrokeSchema = z.object({
  type: z.literal('pointer.stroke'),
  screenId: ScreenIdSchema,
  stroke: z.number().int().nonnegative().max(0xffff_ffff),
  points: z.array(PointSchema).min(1).max(POINTER_MAX_POINTS),
  end: z.boolean(),
});

/** Teacher -> student: the laser dot is gone (the pointer is off or outside the picture). */
export const PointerHideSchema = z.object({ type: z.literal('pointer.hide') });

export const PointerMessageSchema = z.discriminatedUnion('type', [
  PointerLaserSchema,
  PointerStrokeSchema,
  PointerHideSchema,
]);

export type PointerLaser = z.infer<typeof PointerLaserSchema>;
export type PointerStroke = z.infer<typeof PointerStrokeSchema>;
export type PointerMessage = z.infer<typeof PointerMessageSchema>;
