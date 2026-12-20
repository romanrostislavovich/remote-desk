import { z } from 'zod';
import { DeviceIdSchema, MAX_CONTACTS } from '@remote-desk/protocol';

/** A student in the address book of the teacher. Stored only on the teacher's computer. */
export const ContactSchema = z.object({
  deviceId: DeviceIdSchema,
  name: z.string().trim().max(100),
  note: z.string().trim().max(2000),
  /** Milliseconds since 1970; null if there has been no session yet. */
  lastConnected: z.number().int().nonnegative().nullable(),
});
export type Contact = z.infer<typeof ContactSchema>;

/** What the teacher can change. */
export const ContactEditSchema = ContactSchema.omit({ lastConnected: true });
export type ContactEdit = z.infer<typeof ContactEditSchema>;

/** The file on the disk and the exported file. */
export const AddressBookFileSchema = z.object({
  version: z.literal(1),
  contacts: z.array(ContactSchema).max(MAX_CONTACTS),
});
