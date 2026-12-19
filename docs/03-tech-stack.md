# 03. Технологический стек

> Обоснование: [ADR-0001](adr/0001-stack.md). Язык кода, комментариев и коммитов — **английский**.

## Итоговый стек

| Слой | Технология |
|------|-----------|
| Desktop-оболочка | **Electron** (последний stable) + TypeScript |
| UI | **Angular** (последний stable): standalone components, signals, zoneless, если стабилен |
| UI-кит | **Angular Material** (+ CDK) |
| i18n | **Transloco**: переключение языка без пересборки; `en` (по умолчанию), `ru`, `uk` |
| Сборка renderer | Angular CLI (esbuild/Vite builder) |
| Сборка main/preload | esbuild / tsup |
| Нативный ввод | **Rust + napi-rs** (`packages/native`): Windows `SendInput` (crate `windows`), macOS CGEvent |
| Windows-служба (этап 2) | **Rust** (crates `windows`, `windows-service`) |
| Захват экрана | `getDisplayMedia()` в renderer; источник выбирает и разрешает main process (`setDisplayMediaRequestHandler` + `desktopCapturer`); на этапе 2 для Secure Desktop — Rust-helper |
| Транспорт | WebRTC (встроенный в Chromium) |
| Server | **Node.js LTS + Fastify + ws** + TypeScript |
| Валидация протокола | **zod** (общий пакет `packages/protocol`) |
| БД сервера | **SQLite** через встроенный `node:sqlite` (Node ≥ 22.13): только реестр устройств. Без нативных npm-модулей, которые блокирует Smart App Control |
| TURN | **coturn** (свой) |
| Reverse proxy / TLS | Caddy |
| Упаковка | electron-builder: Windows NSIS (x64, arm64 опционально), macOS dmg (ad-hoc) |
| Автообновление | electron-updater + GitHub Releases (только Windows, см. ADR-0003) |
| Подпись Windows | SignPath Foundation (бесплатно для OSS), см. [ADR-0003](adr/0003-code-signing.md) |
| Монорепо | pnpm 12 workspaces (+ Turborepo, если сборка станет медленной). Разрешённые install-скрипты — `allowBuilds` в `pnpm-workspace.yaml` |
| TypeScript | **6.0.x**: Angular 22 и typescript-eslint пока не поддерживают TS 7 |
| Тесты | Vitest (TS), `cargo test` (Rust), Playwright for Electron (UI e2e) |
| Линт | ESLint (angular-eslint) + Prettier, `clippy` + `rustfmt` |
| CI | GitHub Actions: lint/test, сборка Windows + macOS, подпись, релиз |

### Почему Rust для ввода, а не robotjs/nut.js

- Служба Windows всё равно будет на Rust (этап 2), поэтому нативный код будет на одном языке.
- Полный контроль над scan codes, DPI, `KEYEVENTF_UNICODE`, мульти-мониторными координатами.
- Готовые prebuilt-бинарники через napi-rs и CI, без node-gyp у пользователя.
- Существующие JS-модули либо заброшены (robotjs), либо стали платными (nut.js prebuilt).

### Angular внутри Electron — заметки

- Renderer — обычное Angular-приложение. Доступ к ОС только через **типизированный preload API**
  (`window.remoteDesk.*`), без `nodeIntegration`.
- WebRTC работает в renderer. Захват, ввод, файлы, буфер и трей — в main process. Связь через IPC.
- Один Angular-проект с двумя «оболочками» (routes `student/*`, `teacher/*`).

## Монорепо

```
remote-desk/
├── apps/
│   ├── desktop/
│   │   ├── main/             # Electron main: windows, tray, IPC, capture sources, files, clipboard
│   │   ├── preload/          # typed contextBridge API
│   │   └── renderer/         # Angular app (student & teacher modes)
│   └── server/               # Fastify + ws signaling, SQLite device registry, TURN creds
├── packages/
│   ├── protocol/             # zod schemas + TS types (signaling & data channels), PROTOCOL_VERSION
│   ├── webrtc-core/          # peer connection wrapper, channels, file transfer engine (framework-agnostic TS)
│   ├── native/               # Rust napi-rs addon: input injection, display info, elevation helpers
│   └── i18n/                 # translation files en/ru/uk (+ key check script)
├── native/
│   └── service/              # (phase 2) Rust Windows service + secure-desktop helper
├── infra/
│   ├── docker-compose.yml    # server + coturn + caddy
│   ├── docker-compose.dev.yml
│   ├── coturn/turnserver.conf
│   └── caddy/Caddyfile
├── docs/
│   └── adr/
├── .claude/
│   ├── agents/
│   └── skills/
├── LICENSE                   # MIT
└── CLAUDE.md
```

## Тестирование

- Unit: протокол (round-trip), маппинг координат и клавиш, файловый движок (chunking, манифест папок, санитизация путей).
- Rust: таблицы keycodes, преобразование координат.
- Интеграция: сервер + два headless WebRTC-клиента (`@roamhq/wrtc`), сценарии signaling.
- E2E: Playwright for Electron — два экземпляра приложения (student/teacher) локально.
- Сеть: TURN-only режим (`iceTransportPolicy: 'relay'`), эмуляция потерь (clumsy на Windows).
- Ручные чек-листы на реальных машинах: Windows 10, Windows 11, macOS. Мультимонитор, разные DPI, UAC.
