import { DeviceIdSchema } from '@remote-desk/protocol';

/** `123456789` -> `123 456 789` */
export function formatDeviceId(id: string): string {
  return id.replace(/(\d{3})(?=\d)/g, '$1 ');
}

/** Accepts what people paste (spaces, dashes); null if it is not a device id. */
export function parseDeviceId(input: string): string | null {
  return DeviceIdSchema.safeParse(input.replace(/[\s-]/g, '')).data ?? null;
}
