import { Injectable } from '@angular/core';
import type { Translation, TranslocoLoader } from '@jsverse/transloco';
import { from, type Observable } from 'rxjs';

/**
 * Translations are bundled into the app (no HTTP): the renderer is loaded from file://
 * in production, where fetching JSON is not allowed.
 */
const LOADERS: Record<string, () => Promise<{ default: Translation }>> = {
  en: () => import('@remote-desk/i18n/locales/en.json'),
  ru: () => import('@remote-desk/i18n/locales/ru.json'),
  uk: () => import('@remote-desk/i18n/locales/uk.json'),
};

@Injectable({ providedIn: 'root' })
export class BundledTranslocoLoader implements TranslocoLoader {
  getTranslation(lang: string): Observable<Translation> {
    const load = LOADERS[lang] ?? LOADERS['en']!;
    return from(load().then((m) => m.default));
  }
}
