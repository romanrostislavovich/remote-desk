import { z } from 'zod';

export const ScreenIdSchema = z.string().min(1).max(64);

/** A monitor of the student. */
export const ScreenInfoSchema = z.object({
  id: ScreenIdSchema,
  /** 1, 2, 3… from left to right among all monitors, so both sides call it the same. */
  number: z.number().int().positive(),
  /** Name given by the OS, often the model. May be empty. */
  label: z.string().max(100),
  /** Physical pixels. */
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  primary: z.boolean(),
});
export type ScreenInfo = z.infer<typeof ScreenInfoSchema>;

/**
 * Student -> teacher: the monitors the student has allowed and the one in the picture. Sent after
 * `auth.ok`, after every switch, and when a monitor is connected, removed or changed.
 */
export const ScreensListSchema = z.object({
  type: z.literal('screens.list'),
  screens: z.array(ScreenInfoSchema).min(1).max(32),
  activeId: ScreenIdSchema,
});

/** Teacher -> student: show another monitor. Ignored if the student has not allowed it. */
export const ScreensSelectSchema = z.object({
  type: z.literal('screens.select'),
  screenId: ScreenIdSchema,
});

/** Teacher -> student: send fresh thumbnails of the allowed monitors. */
export const ScreensGetThumbnailsSchema = z.object({
  type: z.literal('screens.get-thumbnails'),
});

/** One message per monitor: a data channel message has to stay small. */
export const ScreensThumbnailSchema = z.object({
  type: z.literal('screens.thumbnail'),
  screenId: ScreenIdSchema,
  image: z
    .string()
    .max(100_000)
    .regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/),
});
