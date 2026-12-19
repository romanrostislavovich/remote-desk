import { z } from 'zod';
import { ScreenIdSchema } from './screens.js';

/** Pointer moves only: unordered and without retransmits, a late move is useless. */
export const INPUT_POINTER_CHANNEL = 'input-pointer';
/** Everything that must not be lost: buttons, wheel, keys. */
export const INPUT_KEYS_CHANNEL = 'input-keys';

const position = {
  /** Monitor in the teacher's picture. Dropped if the student already shows another one. */
  s: ScreenIdSchema,
  /** Position on that monitor: 0 is the left / top edge, 1 is the right / bottom one. */
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  /** Grows with every pointer event, so that a move that arrives late can be dropped. */
  n: z.number().int().nonnegative(),
};

export const PointerMoveSchema = z.object({ t: z.literal('pm'), ...position });

/** DOM numbering: 0 left, 1 middle, 2 right, 3 back, 4 forward. */
const button = z.number().int().min(0).max(4);
/** 120 is one wheel notch; positive is right / down. */
const wheelDelta = z.number().int().min(-12_000).max(12_000);
/** `KeyboardEvent.code`: the physical key. The student's keyboard layout gives it a meaning. */
const code = z.string().min(1).max(32);

export const KeysChannelEventSchema = z.discriminatedUnion('t', [
  z.object({ t: z.literal('pd'), b: button, ...position }),
  z.object({ t: z.literal('pu'), b: button, ...position }),
  z.object({ t: z.literal('wh'), dx: wheelDelta, dy: wheelDelta }),
  z.object({ t: z.literal('kd'), code }),
  z.object({ t: z.literal('ku'), code }),
  /** The teacher's window lost the focus: nothing may stay pressed. */
  z.object({ t: z.literal('release-all') }),
]);

export const InputEventSchema = z.union([PointerMoveSchema, KeysChannelEventSchema]);

export type PointerMove = z.infer<typeof PointerMoveSchema>;
export type KeysChannelEvent = z.infer<typeof KeysChannelEventSchema>;
export type InputEvent = z.infer<typeof InputEventSchema>;
