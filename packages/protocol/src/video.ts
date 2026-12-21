import { z } from 'zod';

/**
 * How the student's side spends the bandwidth on the screen video.
 * - `auto`: up to 30 FPS; on a slow network the frame rate goes down first, so text stays sharp.
 * - `sharp`: fewer frames (up to 10 FPS), each of them as sharp as the network allows.
 * - `smooth`: keeps the frame rate; on a slow network the resolution goes down.
 */
export const VideoQualitySchema = z.enum(['auto', 'sharp', 'smooth']);
export type VideoQuality = z.infer<typeof VideoQualitySchema>;

/** Teacher -> student: how to send the video. Allowed in any mode: it changes only the picture. */
export const VideoQualityMessageSchema = z.object({
  type: z.literal('video.quality'),
  quality: VideoQualitySchema,
});
