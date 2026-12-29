# RemoteDesk

Open-source remote control for one-to-one programming lessons: the teacher sees the student's screen and helps with the
mouse, keyboard and files. Every session needs a one-time password and the student's consent.

**[Download](https://github.com/romanrostislavovich/remote-desk/releases)** · Install:
[English](docs/install/en.md) · [Русский](docs/install/ru.md) · [Українська](docs/install/uk.md) ·
[Code signing policy](docs/code-signing-policy.md) · [Privacy policy](docs/privacy.md)

> Never let in anyone you do not know: banks and "technical support" do not ask you to install this program.

---

Лёгкий open-source аналог TeamViewer / AnyDesk для **обучения программированию**: преподаватель
подключается к компьютеру студента по ID + одноразовому паролю. Он видит экран (с переключением между мониторами),
управляет мышью и клавиатурой, передаёт файлы и папки, синхронизирует буфер обмена.
Звук и камера идут через сторонние платформы.

> Статус: **вышла версия 0.2.0** (предварительная), идёт проверка в виртуальной машине. Сервер в интернете ещё не развёрнут, подписи пока нет. Просмотр, управление, файлы и буфер обмена работают с согласия студента. Лицензия: MIT.

## Документация

| #   | Документ                                         | О чём                                                             |
| --- | ------------------------------------------------ | ----------------------------------------------------------------- |
| 01  | [Видение и границы](docs/01-vision-and-scope.md) | Цели, роли, MVP, вне скоупа                                       |
| 02  | [Архитектура](docs/02-architecture.md)           | Компоненты, потоки, мониторы, ввод, файлы, буфер, UAC, macOS      |
| 03  | [Стек](docs/03-tech-stack.md)                    | Electron + Angular + Rust + Fastify, монорепо                     |
| 04  | [Протокол](docs/04-protocol.md)                  | Signaling и data channel сообщения                                |
| 05  | [Хостинг](docs/05-hosting-and-infra.md)          | VPS, coturn, трафик, распространение                              |
| 06  | [Безопасность](docs/06-security-and-privacy.md)  | Угрозы, согласие студента, чек-лист                               |
| 07  | [Роадмап](docs/07-roadmap.md)                    | Фазы 0–9, риски                                                   |
| 08  | [Skills и агенты](docs/08-skills-and-agents.md)  | `.claude/agents` и `.claude/skills`                               |
| 09  | [Открытые вопросы](docs/09-open-questions.md)    | Что решить до реализации                                          |
| 10  | [Ручная проверка](docs/10-manual-testing.md)     | Студент в VM, чек-листы Windows и macOS                           |
| —   | [Бренд](docs/design/brand.md)                    | Логотип, палитра, индикатор сессии                                |
| ADR | [Решения](docs/adr/)                             | 0001 стек · 0002 права администратора Windows · 0003 подпись кода |

## Попробовать

На одном компьютере (сервер слушает только localhost, ключ преподавателя — `dev-teacher-key-local-only`):

```bash
pnpm install
pnpm dev                                        # сервер + первый экземпляр (студент)
pnpm --filter @remote-desk/desktop dev:second   # второй экземпляр: Connection settings → I am a teacher
```

На двух компьютерах в одной сети: запустите сервер со своим ключом и укажите в обоих приложениях
адрес `ws://<IP сервера>:8080` (Connection settings). Порт 8080 должен быть открыт в файрволе.

```powershell
$env:HOST='0.0.0.0'; $env:TEACHER_KEY='<свой ключ, от 16 символов>'; pnpm dev
```

Управление требует нативного модуля. Без Rust используйте готовую сборку из CI:
[docs/10-manual-testing.md](docs/10-manual-testing.md).

## Кратко

- **Одно десктоп-приложение** (Electron + Angular) с режимами Student и Teacher. Windows — основная ОС, macOS — вторичная.
- **Ввод**: нативный модуль на Rust (napi-rs). **Служба Windows** на Rust (позже) — для UAC и Secure Desktop.
- **Транспорт**: WebRTC P2P; через сервер видео не идёт.
- **Сервер**: Fastify + WebSocket signaling + SQLite (реестр устройств) + свой coturn на одном VPS.
- **UI**: EN / RU / UK.
