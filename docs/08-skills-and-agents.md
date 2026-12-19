# 08. Skills и агенты для Claude Code

Решение: **заводим все сразу** (фаза 0). Файлы:
- агенты → `.claude/agents/<name>.md`;
- skills → `.claude/skills/<name>/SKILL.md`.

Содержимое агентов и skills пишется **на английском** (как и код). Общение с пользователем — на русском.

---

## Агенты

| Агент | Экспертиза | Когда звать |
|-------|-----------|-------------|
| **`architect`** | Архитектура, декомпозиция фаз, ADR, согласованность `docs/` | Перед фазой, спорные решения |
| **`designer`** | Брендинг RemoteDesk (лого, иконки приложения/трея, палитра, типографика), UX-макеты экранов Student/Teacher, правила оформления для Angular | Фаза 0 (бренд), перед каждым новым экраном |
| **`webrtc-expert`** | PeerConnection, ICE/TURN, SDP, data channels, кодеки для screen content, `getStats()` | Соединение, качество, задержка, файловый движок |
| **`native-windows-expert`** | Win32: `SendInput`, scan codes, DPI, UIPI, UAC, Secure Desktop, службы, токены, named pipes; Rust crate `windows` | Ввод на Windows, повышение прав, служба (фаза 8) |
| **`native-macos-expert`** | CGEvent, ScreenCaptureKit, TCC-разрешения, ad-hoc подпись, keycodes | Ввод/захват/разрешения на macOS |
| **`rust-engineer`** | napi-rs, сборка prebuilds, кросс-компиляция, `clippy`, безопасный FFI | `packages/native`, `native/service` |
| **`electron-expert`** | main/preload/renderer, IPC, безопасность Electron, `desktopCapturer`, tray, electron-builder, updater | Desktop-оболочка, упаковка |
| **`angular-engineer`** | Angular (standalone, signals), Angular Material, Transloco, перехват ввода над `<video>`, доступность | UI обоих режимов |
| **`backend-engineer`** | Fastify, ws signaling, SQLite, rate limiting, TURN REST creds | `apps/server` |
| **`devops-engineer`** | Docker, coturn, Caddy, VPS, GitHub Actions, SignPath | Инфраструктура, CI/CD |
| **`security-reviewer`** | Угрозы remote-control ПО, Electron hardening, привилегированные компоненты Windows, path traversal | После изменений в auth/input/files/elevation, перед релизом (только чтение) |
| **`qa-tester`** | Тест-планы, Vitest, Playwright for Electron, сетевые сценарии, ручные чек-листы ОС | После каждой фичи |
| **`i18n-reviewer`** | Полнота и качество переводов en/ru/uk, плюрализация, длина строк в UI | После изменений в UI-текстах |

Пример — `.claude/agents/webrtc-expert.md`:

```markdown
---
name: webrtc-expert
description: Use for WebRTC work in RemoteDesk — peer connection and signaling flow, ICE/TURN failures, data channel design, file transfer engine, video quality and latency for screen content, getStats diagnostics.
tools: Read, Grep, Glob, Edit, Write, Bash
---
You are a WebRTC specialist on RemoteDesk (remote control for teaching programming).
Read first: docs/02-architecture.md, docs/04-protocol.md, docs/adr/.
Rules:
- Screen content is mostly code/text: prefer sharpness over FPS (contentHint 'text', degradationPreference 'maintain-resolution').
- Pointer moves: unreliable/unordered channel. Keys, clicks, files, control: reliable.
- Nothing (video, input) is enabled before auth.ok — never weaken this.
- Protocol changes go through packages/protocol first (skill protocol-change).
- A connectivity fix is done only after it works in TURN-only mode (iceTransportPolicy 'relay').
```

---

## Skills

| Skill | Что делает |
|-------|-----------|
| **`dev-stack`** | Поднять локальное окружение: `docker compose -f infra/docker-compose.dev.yml up` + два экземпляра приложения (Student/Teacher, разные `--user-data-dir`) |
| **`protocol-change`** | zod-схема в `packages/protocol` → `docs/04-protocol.md` → обработчики server/student/teacher → round-trip тест → `PROTOCOL_VERSION`, если ломающее |
| **`add-input-event`** | Новое событие ввода: протокол → перехват в Teacher → `packages/native` (Win + macOS) → тест → ручная проверка |
| **`keymap-update`** | Обновить таблицы `KeyboardEvent.code` → Windows scan code/VK и macOS CGKeyCode, прогнать тест покрытия |
| **`native-build`** | Собрать napi-rs addon для текущей платформы/всех таргетов, проверить загрузку в Electron |
| **`webrtc-debug`** | Диагностика: `getStats()`, тип кандидатов (host/srflx/relay), логи coturn, TURN-only прогон |
| **`multi-monitor-test`** | Чек-лист: 2+ мониторов, разные DPI, монитор слева/сверху, hot-plug, смена разрешения |
| **`file-transfer-test`** | 0 байт, >4 ГБ, юникод и эмодзи в именах, `..` и `CON` в путях, папка с 10k файлов, отмена, обрыв, нехватка места |
| **`elevation-test`** | Чистая Windows VM: установка Node.js/VS Code через RemoteDesk, UAC, окна админа, хоткей отключения поверх админ-окна |
| **`i18n-add-key`** | Добавить строку UI во все языки (en/ru/uk), проверить скриптом отсутствующие ключи |
| **`angular-feature`** | Сгенерировать standalone-компонент/сервис по конвенциям проекта (структура, signals, Transloco, стили бренда) |
| **`release`** | Bump версии, changelog, сборка CI, подпись (SignPath), GitHub Release, проверка автообновления |
| **`deploy-server`** | Сборка образа → VPS → `docker compose pull && up -d` → `/health` → smoke-тест signaling и TURN |
| **`adr`** | Новый ADR в `docs/adr/NNNN-title.md` + обновление ссылок и `09-open-questions.md` |

Пример — `.claude/skills/protocol-change/SKILL.md`:

```markdown
---
name: protocol-change
description: Use when adding or changing any signaling or data-channel message in RemoteDesk.
---
1. Edit or add the zod schema in packages/protocol/src/<area>.ts; export it from index.ts.
2. Update docs/04-protocol.md (table + example).
3. Update handlers: apps/server (signaling), apps/desktop/main (student side), apps/desktop/renderer (teacher side).
4. Add a round-trip parse test in packages/protocol/test.
5. Breaking change → bump PROTOCOL_VERSION and note it in CHANGELOG.md.
6. Run `pnpm -r typecheck && pnpm -r test`.
```

---

## Встроенные skills Claude Code

- `/code-review` — перед каждым PR.
- `/security-review` — auth, input, files, IPC, elevation.
- `/simplify` — после крупных фич.
- `/run` — запустить приложение и проверить вживую.

## Типовой цикл фичи

`architect` (план + вопросы пользователю) → профильный агент (реализация) → `qa-tester` →
`security-reviewer` (для чувствительных частей) → `/code-review` → PR.
Независимые части можно вести параллельно в отдельных worktree (например, `backend-engineer`
делает signaling, а `rust-engineer` — `packages/native`).
