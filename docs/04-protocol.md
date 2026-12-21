# 04. Протокол (черновик)

Все сообщения — JSON (кроме бинарных кадров файлов), описаны zod-схемами в `packages/protocol`.
Формат: `{ "type": string, ...payload }`. Версия протокола передаётся в `hello.protocolVersion`.

## 1. Signaling (WebSocket, клиент ↔ сервер)

| type | Направление | Payload | Описание |
|------|-------------|---------|----------|
| `hello` | Student → S | `{role:'student', deviceId, deviceSecret, protocolVersion, appVersion, os}` | Первый запуск: сервер регистрирует ID. Последующие: проверяет secret |
| `hello` | Teacher → S | `{role:'teacher', teacherKey, teacherName, protocolVersion, appVersion, os}` | teacherKey сверяется с env сервера |
| `hello.ok` | S → C | `{}` | |
| `device.status` | Teacher → S | `{deviceIds: string[]}` (до 1000) | Запрос онлайн-статуса для адресной книги, раз в 10 с |
| `device.status.result` | S → Teacher | `{online: string[]}` | Те из них, кто в сети |
| `session.request` | Teacher → S | `{deviceId}` | |
| `session.incoming` | S → Student | `{sessionId, teacherName}` | |
| `session.ready` | S → оба | `{sessionId, iceServers, resumeToken}` | Можно начинать WebRTC. `iceServers` — STUN/TURN с временными учётными данными (12 ч); пусто, если на сервере не задан `TURN_URLS`. `resumeToken` — 32 случайных байта (base64url), у каждой стороны свой |
| `session.resume` | C → S | `{sessionId, resumeToken}` | После переподключения: вернуть себе сеанс, который ждёт эту сторону |
| `session.resumed` | S → оба | `{sessionId}` | Сторона вернулась; преподаватель восстанавливает P2P (ICE restart), если оно оборвалось |
| `rtc.offer` / `rtc.answer` | C ↔ S ↔ C | `{sessionId, sdp}` | Пересылка |
| `rtc.ice` | C ↔ S ↔ C | `{sessionId, candidate}` | Пересылка |
| `session.end` | любой | `{sessionId, reason}` | |
| `error` | S → C | `{code, message}` | `DEVICE_OFFLINE`, `DEVICE_BUSY`, `BAD_TEACHER_KEY`, `ID_TAKEN`, `VERSION_MISMATCH`, `RATE_LIMITED`… |

Путь WebSocket — `/ws`. Правила:

- **Offer всегда отправляет teacher**, студент только отвечает, поэтому perfect negotiation не нужен.
  Teacher сразу предлагает `recvonly`-видео и канал `control`. Студент отвечает с пустым sender
  и после согласия подставляет трек через `replaceTrack`, без повторного согласования.
- `session.end.reason`: `declined`, `student-ended`, `teacher-ended`, `peer-disconnected`,
  `consent-timeout` (60 с без ответа), `otp-timeout` (2 мин без верного пароля), `too-many-attempts`, `restarting` (перезапуск с правами администратора), `connection-failed`, `capture-failed`.
- **Восстановление** (фаза 9, [раунд 13](09-open-questions.md#раунд-13--перед-фазой-9-)): обрыв signaling у стороны
  не завершает сессию сразу. Сервер ждёт эту сторону `SESSION_RECOVERY_MS` (2 мин), устройство всё это время
  занято (`DEVICE_BUSY`). Вернувшаяся сторона шлёт `session.resume` с токеном своей стороны (студент — ещё и с
  тем же Device ID); при неверном токене или после ожидания — `session.end` с настоящей причиной, если она ещё
  известна, иначе `peer-disconnected`. Сторона, которая завершила сессию без связи, после подключения шлёт
  `session.resume` и `session.end`. Ожидаются только активные сессии: до согласия студента обрыв завершает их.
- P2P-обрыв (`disconnected`/`failed` после установленного соединения) не завершает сессию: через 2 с обе стороны
  показывают «Восстанавливаем соединение», студент отпускает зажатые клавиши, преподаватель не шлёт ввод и делает
  ICE restart (новый offer; сразу и затем каждые 8 с, а также по `session.resumed`). Каналы данных переживают
  ICE restart, поэтому передача файлов продолжается с места обрыва. Не восстановилось за 2 мин —
  `connection-failed`. Хоткей и кнопка отключения работают всё это время.
- Первое сообщение — `hello` (не позже 10 с). При отказе сервер шлёт `error` и закрывает сокет с кодом
  `4000`. Код `4001` — то же устройство подключилось повторно, старое соединение заменено.
- На `ID_TAKEN` клиент генерирует новый ID и подключается снова.
- Лимиты на IP: 10 неудачных `hello` в минуту, 20 новых устройств в час, 20 `session.request` в минуту.

Сервер **не видит OTP**: проверка идёт по P2P-каналу (см. ниже).

## 2. Data channels (P2P)

| Канал | Настройки | Назначение |
|-------|-----------|-----------|
| `control` | reliable, ordered | Авторизация сессии, экраны, режимы, буфер обмена, состояния |
| `input-pointer` | `ordered: false, maxRetransmits: 0` | Движения мыши |
| `input-keys` | reliable, ordered | Клики, клавиши, колесо |
| `files` | reliable, ordered, бинарные кадры | Файлы и папки |

### control: авторизация сессии

```jsonc
{ "type": "auth.otp", "otp": "7K3P9X" }                         // T → S: первое сообщение
{ "type": "auth.fail", "attemptsLeft": 2 }                       // S → T: неверно, можно прислать ещё раз
{ "type": "auth.pending-consent" }                               // S → T: пароль верный, ждём студента
{ "type": "auth.ok", "studentName": "Ivan", "os": "windows", "access": "control",
  "elevation": "available" }                                     // S → T
```

- `auth.ok.access` — то, что разрешил студент: `"view-only"` или `"control"`; в этом же режиме сессия начинается.
- `auth.ok.elevation` — права администратора у приложения студента: `"elevated"` (есть), `"available"` (можно
  перезапустить с ними), `"unavailable"` (не Windows или учётная запись не администратор).
- Агент студента **не включает видео и не обрабатывает ввод**, пока не отправил `auth.ok`. Пароль проверяет его
  main process, и до верного пароля студент запроса не видит.
- После 3 неверных паролей агент завершает сессию (`session.end {reason: 'too-many-attempts'}`) и меняет пароль.
  Отказ студента — `session.end {reason: 'declined'}`.

### control: экраны, режимы, состояния

```jsonc
{ "type": "screens.list", "activeId": "2779098405", "screens": [     // S → T: только разрешённые студентом
  { "id": "2779098405", "number": 1, "label": "DELL U2720Q", "width": 2560, "height": 1440, "primary": true }
]}
{ "type": "screens.select", "screenId": "2779098405" }              // T → S: ответ — новый screens.list
{ "type": "screens.get-thumbnails" }                                 // T → S: когда открыт список мониторов
{ "type": "screens.thumbnail", "screenId": "…", "image": "data:image/jpeg;base64,…" } // S → T, по одному на монитор
{ "type": "control.mode", "mode": "view-only" | "control" }         // T → S: не выше access, который дал студент
{ "type": "elevation.request" }                                      // T → S: попросить перезапуск с правами админа
{ "type": "elevation.declined" }                                     // S → T: отказ; при согласии — session.end "restarting"
{ "type": "system.obstacle", "obstacle": "secure-desktop" | "administrator-window" | null, "assisted": false } // S → T
// assisted: служба RemoteDesk передаёт ввод туда, запрос UAC приходит в обычном видео; окно администратора тогда не шлётся
{ "type": "clipboard.set", "text": "..." }                           // оба направления, до 200 КБ; больше — не отправляется
{ "type": "clipboard.sync", "enabled": true }                         // оба направления: свой переключатель стороны
{ "type": "video.quality", "quality": "auto" | "sharp" | "smooth" }   // T → S: в любом режиме, меняет только видео
{ "type": "pointer.laser", "screenId": "…", "x": 0.42, "y": 0.17 }  // T → S: точка указки, x/y от 0 до 1, до 30 в секунду
{ "type": "pointer.stroke", "screenId": "…", "stroke": 3, "points": [{ "x": 0.4, "y": 0.2 }], "end": false } // T → S: до 64 точек
{ "type": "pointer.hide" }                                           // T → S: точка указки исчезает
// указка (фаза 9): только в режиме управления и только на мониторе, который видит преподаватель; это не ввод —
// рисуется в прозрачном окне рамки, клики проходят сквозь него. Обводка исчезает через 3 с после end
// auto: до 30 FPS, при плохой сети снижается FPS; sharp: до 10 FPS, кадры чётче; smooth: держит FPS, снижается разрешение
```

### clipboard-image

Надёжный упорядоченный канал для скопированных картинок (фаза 9), чтобы они не задерживали `control`. Создаёт
преподаватель. Картинка — PNG до 10 МБ, не больше 16 384 пикселей по стороне и 40 млн пикселей.

```jsonc
{ "type": "image.start", "id": 7, "bytes": 1048576, "sha256": "…" } // оба направления
// затем двоичные сообщения: 4 байта id (uint32, big endian) и до 64 КБ PNG
{ "type": "image.end", "id": 7 }
```

- Действует то же, что для текста: только при включённом общем буфере у обоих и пока разрешено управление;
  уходит только скопированное после включения, отмеченное менеджером паролей не уходит.
- Новая картинка заменяет недошедшую. Не совпали размер или SHA-256 — картинка отбрасывается.
- Получатель раскодирует PNG в renderer (песочница) и передаёт main только пиксели; main сам PNG не разбирает.

### input-pointer / input-keys

```jsonc
{ "t": "pm", "s": "<screenId>", "x": 0.4231, "y": 0.1170, "n": 41 }              // pointer move — единственное событие input-pointer
{ "t": "pd", "b": 0, "s": "<screenId>", "x": 0.42, "y": 0.11, "n": 42 }           // button down (0 L, 1 M, 2 R, 3 назад, 4 вперёд)
{ "t": "pu", "b": 0, "s": "<screenId>", "x": 0.42, "y": 0.11, "n": 43 }           // button up
{ "t": "wh", "dx": 0, "dy": -120 }                             // wheel: 120 = один щелчок, плюс — вниз/вправо
{ "t": "kd", "code": "KeyA" }  { "t": "ku", "code": "KeyA" }   // физическая клавиша; автоповтор — повторные kd
{ "t": "release-all" }                                          // окно преподавателя потеряло фокус
{ "t": "sas" }                                                  // Ctrl+Alt+Del (этап 2)
```

- `n` растёт с каждым событием указателя. Движение, пришедшее позже более нового события, отбрасывается.
- Символ и модификаторы не передаются: их определяет раскладка студента и нажатые клавиши.
- `s` — монитор, который преподаватель видел в момент события. Если студент показывает уже другой, событие
  отбрасывается: клик по старой картинке не должен попасть на новый монитор.
- `screens.list` приходит после `auth.ok`, после каждого переключения и при изменении мониторов. `number` —
  порядок слева направо среди всех мониторов студента, одинаковый у обеих сторон.
- Cmd ↔ Ctrl меняет местами **teacher** до отправки.

### files

Запросы шлёт только teacher. Student выполняет их, если разрешил управление и включён режим `control`, иначе отвечает
`not-allowed`. `id` — номер запроса или передачи, его назначает teacher.

```jsonc
// файловый менеджер
{ "type": "fs.request", "id": 1, "request": { "op": "list", "path": "C:\\work" } }   // "" — диски, "~" — домашняя папка
{ "type": "fs.request", "id": 2, "request": { "op": "create-folder", "parent": "C:\\work", "name": "task" } }
{ "type": "fs.request", "id": 3, "request": { "op": "rename", "path": "C:\\work\\a", "name": "b" } }
{ "type": "fs.request", "id": 4, "request": { "op": "trash", "paths": ["C:\\work\\b"] } }
{ "type": "fs.response", "id": 1, "more": false, "listing": { "path": "C:\\work", "parent": "C:\\", "separator": "\\",
  "entries": [{ "name": "a.ts", "kind": "file", "link": false, "size": 1234, "modified": 1766000000000 }] } }
{ "type": "fs.error", "id": 3, "code": "exists" }

// передача: T → S, какая сторона отправляет файлы
{ "type": "transfer.download", "id": 5, "sources": ["C:\\work\\task"] }                        // отправляет student
{ "type": "transfer.upload", "id": 6, "targetFolder": "C:\\work", "conflict": "keep-both" }     // отправляет teacher
// отправитель → получатель
{ "type": "transfer.total", "id": 5, "total": { "files": 152, "bytes": 734003200 } }
{ "type": "transfer.item", "id": 5, "item": { "type": "folder", "path": ["task"] } }
{ "type": "transfer.item", "id": 5, "item": { "type": "file", "path": ["task", "a.ts"], "size": 1234, "modified": 1766000000000 } }
// … бинарные кадры: [4 B id, big endian][данные ≤ 64 КБ], относятся к последнему file
{ "type": "transfer.item", "id": 5, "item": { "type": "file-end", "sha256": "…" } }
{ "type": "transfer.item", "id": 5, "item": { "type": "done" } }                               // ещё: file-failed, skipped
// получатель → отправитель
{ "type": "transfer.ack", "id": 5, "bytes": 52428800, "files": 12 }                            // записано на диск
{ "type": "transfer.finished", "id": 5, "files": 152, "skippedCount": 0, "skipped": [] }
// любая сторона
{ "type": "transfer.cancel", "id": 5 }
{ "type": "transfer.error", "id": 5, "code": "no-space" }
```

- Длинный список папки приходит несколькими `fs.response` с `more: true`.
- Манифеста нет: папки и файлы идут потоком, заранее известны только количество и общий размер.
- `conflict` (`replace` | `keep-both` | `skip`) относится к выбранным файлам и папкам.
- Отправитель держит не больше 8 МБ неподтверждённых данных и около 1 МБ в `bufferedAmount`: ввод мыши и клавиатуры
  идёт по тому же соединению.
- Передачи идут по одной. Файл, который не удалось прочитать, пропускается и попадает в `skipped` (до 50 имён).
- Коды ошибок: `not-allowed`, `not-found`, `no-access`, `exists`, `in-use`, `no-space`, `invalid-name`, `damaged`, `unknown`.

## 3. Приложение ↔ служба RemoteDesk (Windows, только локально)

Named pipe `\\.\pipe\RemoteDeskService`. Служба передаёт байты между приложением и своим helper без изменений.
Каждое сообщение: `u32` little-endian — длина остального, затем байт вида и его поля (числа `i32`/`u32` LE).
Стороны: `apps/desktop/main/service-protocol.ts` и `native/service/src/protocol.rs`.

| Направление | Вид | Поля |
|-------------|-----|------|
| приложение → helper | 1 move | `x`, `y` — пиксели виртуального рабочего стола |
| | 2 button | `u8` кнопка (0–4, как в DOM), `u8` нажата, `x`, `y` |
| | 3 wheel | `dx`, `dy` (120 — щелчок, плюс — вниз/вправо) |
| | 4 key | `u8` нажата, затем `KeyboardEvent.code` в UTF-8 (до 32 байт) |
| | 5 watch | `x`, `y`, `width`, `height` монитора, который видит преподаватель; ширина 0 — ничего |
| helper → приложение | 1 ready | — |
| | 2 frame | `u32` ширина, `u32` высота (до 1920), строки BGRA сверху вниз; только пока открыт запрос UAC |
| | 3 desktop | `u8`: 0 — обычный рабочий стол, 1 — запрос UAC, 2 — другой защищённый (блокировка, Ctrl+Alt+Del) |
| | 4 stop | — студент нажал хоткей отключения на защищённом рабочем столе; приложение завершает сеанс |

Неизвестный вид пропускается. Длина 0 или больше возможной, а также любое сообщение до `ready` закрывают соединение.

## Правила эволюции

- Любое изменение начинается с `packages/protocol` (skill `protocol-change`).
- Неизвестные `type` игнорируются с логом.
- Ломающее изменение → `PROTOCOL_VERSION++`. Сервер отклоняет несовместимые клиенты (`VERSION_MISMATCH`) с сообщением «обновите приложение».
