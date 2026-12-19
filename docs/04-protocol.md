# 04. Протокол (черновик)

Все сообщения — JSON (кроме бинарных кадров файлов), описаны zod-схемами в `packages/protocol`.
Формат: `{ "type": string, ...payload }`. Версия протокола передаётся в `hello.protocolVersion`.

## 1. Signaling (WebSocket, клиент ↔ сервер)

| type | Направление | Payload | Описание |
|------|-------------|---------|----------|
| `hello` | Student → S | `{role:'student', deviceId, deviceSecret, protocolVersion, appVersion, os}` | Первый запуск: сервер регистрирует ID. Последующие: проверяет secret |
| `hello` | Teacher → S | `{role:'teacher', teacherKey, teacherName, protocolVersion, appVersion, os}` | teacherKey сверяется с env сервера |
| `hello.ok` | S → C | `{}` | |
| `device.status` | Teacher → S | `{deviceIds: string[]}` | Запрос онлайн-статуса для адресной книги |
| `device.status.result` | S → Teacher | `{statuses: {deviceId, online}[]}` | |
| `session.request` | Teacher → S | `{deviceId}` | |
| `session.incoming` | S → Student | `{sessionId, teacherName}` | |
| `session.ready` | S → оба | `{sessionId, iceServers}` | Можно начинать WebRTC. До фазы 5 `iceServers` пуст (только локальная сеть) |
| `rtc.offer` / `rtc.answer` | C ↔ S ↔ C | `{sessionId, sdp}` | Пересылка |
| `rtc.ice` | C ↔ S ↔ C | `{sessionId, candidate}` | Пересылка |
| `session.end` | любой | `{sessionId, reason}` | |
| `error` | S → C | `{code, message}` | `DEVICE_OFFLINE`, `DEVICE_BUSY`, `BAD_TEACHER_KEY`, `ID_TAKEN`, `VERSION_MISMATCH`, `RATE_LIMITED`… |

Путь WebSocket — `/ws`. Правила:

- **Offer всегда отправляет teacher**, студент только отвечает, поэтому perfect negotiation не нужен.
  Teacher сразу предлагает `recvonly`-видео и канал `control`. Студент отвечает с пустым sender
  и после согласия подставляет трек через `replaceTrack`, без повторного согласования.
- `session.end.reason`: `declined`, `student-ended`, `teacher-ended`, `peer-disconnected`,
  `consent-timeout` (60 с без ответа), `connection-failed`, `capture-failed`.
- Обрыв signaling у любой стороны завершает сессию (`peer-disconnected`).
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

Реализовано в фазе 1: `auth.pending-consent` и `auth.ok` (пока без `elevated`). Отказ студента передаётся через
`session.end {reason: 'declined'}`. `auth.otp` и `auth.fail` появятся в фазе 5.

```jsonc
{ "type": "auth.otp", "otp": "7K3P9X" }                         // T → S
{ "type": "auth.pending-consent" }                               // S → T: OTP верный, ждём студента
{ "type": "auth.ok", "studentName": "Ivan", "os": "windows", "elevated": false } // S → T
{ "type": "auth.fail", "reason": "bad-otp" | "declined" | "too-many-attempts" }
```

Агент студента **не включает видео и не обрабатывает ввод**, пока не отправил `auth.ok`.
После 3 неверных OTP агент закрывает соединение и меняет OTP.

### control: экраны, режимы, состояния

```jsonc
{ "type": "screens.list", "screens": [
  { "id": "2779098405", "name": "Display 1", "x": 0, "y": 0, "width": 2560, "height": 1440, "scaleFactor": 1.5, "primary": true }
]}
{ "type": "screens.select", "screenId": "2779098405" }              // T → S
{ "type": "control.mode", "mode": "view-only" | "control" }         // T → S
{ "type": "elevation.request" }                                      // T → S: попросить перезапуск с правами админа
{ "type": "elevation.state", "elevated": true }                      // S → T
{ "type": "secure-desktop.active", "active": true }                  // S → T: открыт UAC / блокировка
{ "type": "clipboard.set", "text": "...", "seq": 17 }                // оба направления
{ "type": "clipboard.sync", "enabled": true }                         // T → S
```

### input-pointer / input-keys

```jsonc
{ "t": "pm", "s": "<screenId>", "x": 0.4231, "y": 0.1170 }   // pointer move
{ "t": "pd", "b": 0 }  { "t": "pu", "b": 0 }                   // button down/up (0 L, 1 M, 2 R)
{ "t": "wh", "dx": 0, "dy": -120 }                             // wheel
{ "t": "kd", "code": "KeyA", "key": "a", "mods": 1 }           // key down (mods: bitmask shift|ctrl|alt|meta)
{ "t": "ku", "code": "KeyA", "key": "a", "mods": 1 }           // key up
{ "t": "release-all" }
{ "t": "sas" }                                                  // Ctrl+Alt+Del (этап 2)
```

### files

```jsonc
// предложение передачи (файл или папка)
{ "type": "transfer.offer", "transferId": "uuid", "kind": "file" | "folder", "name": "project",
  "totalSize": 734003200, "fileCount": 152 }
{ "type": "transfer.accept", "transferId": "uuid" }
{ "type": "transfer.reject", "transferId": "uuid", "reason": "user-declined" | "no-space" }
// манифест (для папки; для файла — одна запись)
{ "type": "transfer.manifest", "transferId": "uuid",
  "entries": [{ "fileIndex": 0, "path": "src/index.ts", "size": 1234 }, { "path": "assets/", "dir": true }] }
// бинарные кадры: [16 B transferId][4 B fileIndex][8 B offset][payload ≤ 64 KB]
{ "type": "file.done", "transferId": "uuid", "fileIndex": 0, "sha256": "..." }
{ "type": "transfer.progress", "transferId": "uuid", "bytes": 52428800 }   // от получателя
{ "type": "transfer.done", "transferId": "uuid" }
{ "type": "transfer.cancel", "transferId": "uuid" }
```

Манифест большой папки (например `node_modules`) может содержать десятки тысяч записей, поэтому он
отправляется частями. В UI показываем предупреждение: «Папка содержит 40 000 файлов — может, лучше архивом?»

## Правила эволюции

- Любое изменение начинается с `packages/protocol` (skill `protocol-change`).
- Неизвестные `type` игнорируются с логом.
- Ломающее изменение → `PROTOCOL_VERSION++`. Сервер отклоняет несовместимые клиенты (`VERSION_MISMATCH`) с сообщением «обновите приложение».
