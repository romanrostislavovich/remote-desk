import { z } from 'zod';

export const LANGUAGES = ['en', 'ru', 'uk'] as const;
export const DEFAULT_LANGUAGE = 'en';

export const AppModeSchema = z.enum(['student', 'teacher']);
export type AppMode = z.infer<typeof AppModeSchema>;

export const LanguageSchema = z.enum(LANGUAGES);
export type Language = z.infer<typeof LanguageSchema>;

export const SettingsSchema = z.object({
  mode: AppModeSchema,
  language: LanguageSchema,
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
  };
}
