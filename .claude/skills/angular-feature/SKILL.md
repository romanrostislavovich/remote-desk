---
name: angular-feature
description: Use when creating a new screen, component or service in the RemoteDesk Angular renderer, following project conventions.
---

1. Place it in apps/desktop/renderer/src/app/<feature>/ (student, teacher, core, shared...).
2. Component: standalone, selector `rd-<name>`, class without "Component" suffix, OnPush,
   separate `<name>.html` and `<name>.scss`, signals/computed/resource for state, @if/@for control flow.
3. UI from Angular Material; styles only via `--mat-sys-*` tokens and layout CSS.
4. OS access only via DesktopApi (core/desktop-api.ts). New IPC → add to shared/api.ts (type + IPC const),
   preload/preload.ts, main/ handler with zod validation, and BrowserFallbackApi.
5. Text via Transloco (skill i18n-add-key).
6. Run `pnpm lint && pnpm typecheck && pnpm --filter @remote-desk/desktop build`.
7. Check it in the running app (skill dev-stack), in at least two languages.
