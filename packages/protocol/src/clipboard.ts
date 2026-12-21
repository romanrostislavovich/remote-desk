import { z } from 'zod';

/** In UTF-16 units. Together with `CLIPBOARD_MAX_BYTES` keeps the message below the SCTP limit. */
const MAX_LENGTH = 200_000;
export const CLIPBOARD_MAX_BYTES = 200_000;

/** Both directions: text that has just been copied. */
export const ClipboardSetSchema = z.object({
  type: z.literal('clipboard.set'),
  text: z.string().min(1).max(MAX_LENGTH),
});

/** Both directions: the switch of this side. The clipboard is shared while both are on. */
export const ClipboardSyncSchema = z.object({
  type: z.literal('clipboard.sync'),
  enabled: z.boolean(),
});

/**
 * Reliable, ordered data channel for copied images, so that they do not hold up the `control`
 * channel. A text message is a `ClipboardImageMessage`; a binary one is a piece of the PNG: 4 bytes
 * of the image id (uint32, big endian) and then the data.
 */
export const CLIPBOARD_IMAGE_CHANNEL = 'clipboard-image';
export const CLIPBOARD_IMAGE_MAX_BYTES = 10 * 1024 * 1024;
export const CLIPBOARD_IMAGE_MAX_SIDE = 16_384;
export const CLIPBOARD_IMAGE_MAX_PIXELS = 40_000_000;
export const CLIPBOARD_IMAGE_CHUNK_SIZE = 64 * 1024;

const ImageIdSchema = z.number().int().nonnegative().max(0xffff_ffff);

/** Both directions. A newer image replaces one that has not arrived in full yet. */
export const ClipboardImageMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('image.start'),
    id: ImageIdSchema,
    bytes: z.number().int().positive().max(CLIPBOARD_IMAGE_MAX_BYTES),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
  }),
  z.object({ type: z.literal('image.end'), id: ImageIdSchema }),
]);
export type ClipboardImageMessage = z.infer<typeof ClipboardImageMessageSchema>;
