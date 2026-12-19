---
name: i18n-add-key
description: Use whenever a user-visible string is added or changed in the RemoteDesk UI — adds the key to en, ru and uk and validates.
---

1. Choose a key by feature: `<area>.<thing>` (e.g. `teacher.connect`, `status.displays`).
2. Add it to packages/i18n/locales/en.json (source), ru.json and uk.json in the same position.
   Ukrainian must be proper Ukrainian; keep placeholders like {{count}} identical.
3. Use it in templates via `*transloco="let t"` → `t('area.thing')`; never hard-code visible text.
4. Run `pnpm i18n:check`.
5. For larger text changes ask the i18n-reviewer agent to review tone and fit.
