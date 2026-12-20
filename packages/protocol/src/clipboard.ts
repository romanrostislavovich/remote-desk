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
