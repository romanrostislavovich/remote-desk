import { z } from 'zod';

export const LANGUAGES = ['en', 'ru', 'uk'] as const;
export const DEFAULT_LANGUAGE = 'en';
export const DEFAULT_SERVER_URL = 'ws://localhost:8080';

export const AppModeSchema = z.enum(['student', 'teacher']);
export type AppMode = z.infer<typeof AppModeSchema>;

export const LanguageSchema = z.enum(LANGUAGES);
export type Language = z.infer<typeof LanguageSchema>;

/** Base address of the server, without the `/ws` path. */
export const ServerUrlSchema = z
  .string()
  .trim()
  .max(500)
  .refine((value) => {
    const url = URL.parse(value);
    return (
      url !== null &&
      (url.protocol === 'ws:' || url.protocol === 'wss:') &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
    );
  });

/** True when traffic to the server can be read on the network. */
export function isInsecureServerUrl(value: string): boolean {
  const url = URL.parse(value);
  return url?.protocol === 'ws:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
}

/** Name shown to the other side. */
export const DisplayNameSchema = z.string().trim().max(100);

/** Swap Cmd and Ctrl for the student; `auto` does it between a Mac and a PC. */
export const ModifierMappingSchema = z.enum(['auto', 'on', 'off']);
export type ModifierMapping = z.infer<typeof ModifierMappingSchema>;

export const SettingsSchema = z.object({
  mode: AppModeSchema,
  language: LanguageSchema,
  serverUrl: ServerUrlSchema,
  displayName: DisplayNameSchema,
  modifierMapping: ModifierMappingSchema,
});
export type Settings = z.infer<typeof SettingsSchema>;

// No `.default()` here: in zod 4 defaults are applied even inside `.partial()`,
// which would silently overwrite fields that the patch did not mention.
export const SettingsPatchSchema = SettingsSchema.partial().strict();
export type SettingsPatch = z.infer<typeof SettingsPatchSchema>;

/** Parses persisted settings; unknown or broken values fall back to defaults. */
export function parseSettings(raw: unknown): Settings {
  const obj = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    mode: AppModeSchema.safeParse(obj['mode']).data ?? 'student',
    language: LanguageSchema.safeParse(obj['language']).data ?? DEFAULT_LANGUAGE,
    serverUrl: ServerUrlSchema.safeParse(obj['serverUrl']).data ?? DEFAULT_SERVER_URL,
    displayName: DisplayNameSchema.safeParse(obj['displayName']).data ?? '',
    modifierMapping: ModifierMappingSchema.safeParse(obj['modifierMapping']).data ?? 'auto',
  };
}
