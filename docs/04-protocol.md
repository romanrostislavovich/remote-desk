# 04. Protocol (draft)

All messages are JSON (except the binary file frames), described by zod schemas in `packages/protocol`.
Format: `{ "type": string, ...payload }`. The protocol version is sent in `hello.protocolVersion`.

## 1. Signaling (WebSocket, client ↔ server)

| type | Direction | Payload | Description |
|------|-------------|---------|----------|
| `hello` | Student → S | `{role:'student', deviceId, deviceSecret, protocolVersion, appVersion, os}` | First start: the server registers the ID. Later: it checks the secret |
| `hello` | Teacher → S | `{role:'teacher', teacherKey, teacherName, protocolVersion, appVersion, os}` | teacherKey is compared with the env of the server |
| `hello.ok` | S → C | `{}` | |
| `device.status` | Teacher → S | `{deviceIds: string[]}` (up to 1000) | Asks for the online status for the address book, every 10 s |
| `device.status.result` | S → Teacher | `{online: string[]}` | Those of them that are online |
| `session.request` | Teacher → S | `{deviceId}` | |
| `session.incoming` | S → Student | `{sessionId, teacherName}` | |
| `session.ready` | S → both | `{sessionId, iceServers, resumeToken}` | WebRTC can start. `iceServers` is STUN/TURN with temporary credentials (12 h); empty if the server has no `TURN_URLS`. `resumeToken` is 32 random bytes (base64url), a different one for each side |
| `session.resume` | C → S | `{sessionId, resumeToken}` | After reconnecting: take back a session that waits for this side |
| `session.resumed` | S → both | `{sessionId}` | The side is back; the teacher restores P2P (ICE restart) if it was lost |
| `rtc.offer` / `rtc.answer` | C ↔ S ↔ C | `{sessionId, sdp}` | Forwarded |
| `rtc.ice` | C ↔ S ↔ C | `{sessionId, candidate}` | Forwarded |
| `session.end` | any | `{sessionId, reason, detail?}` | `detail` only explains `capture-failed` |
| `error` | S → C | `{code, message}` | `DEVICE_OFFLINE`, `DEVICE_BUSY`, `BAD_TEACHER_KEY`, `ID_TAKEN`, `VERSION_MISMATCH`, `RATE_LIMITED`… |

The WebSocket path is `/ws`. Rules:

- **The teacher always sends the offer**, the student only answers, so perfect negotiation is not needed.
  The teacher offers `recvonly` video and the `control` channel at once. The student answers with an empty sender and
  after the consent puts the track in with `replaceTrack`, without a new negotiation.
- `session.end.reason`: `declined`, `student-ended`, `teacher-ended`, `peer-disconnected`,
  `consent-timeout` (60 s without an answer), `otp-timeout` (2 min without the right password), `too-many-attempts`,
  `restarting` (a restart with administrator rights), `connection-failed`, `capture-failed`.
- `session.end.detail` with `capture-failed`: `no-permission` (macOS), `indicators`, `no-sources`, `monitor-not-found`,
  `not-started`. The other side shows it and the server logs it. It is optional and an unknown value is ignored, so the
  protocol version stays the same.
- **Recovery** (phase 9, [round 13](09-open-questions.md#round-13-before-phase-9-)): when a side loses signaling, the
  session does not end at once. The server waits for this side for `SESSION_RECOVERY_MS` (2 min), and the device stays
  busy all this time (`DEVICE_BUSY`). The side that is back sends `session.resume` with the token of its side (the student
  also needs the same Device ID); with a wrong token or after the wait it gets `session.end` with the real reason if it
  is still known, otherwise `peer-disconnected`. A side that ended the session while offline sends `session.resume` and
  `session.end` after it connects. Only active sessions wait: before the student's consent a lost connection ends them.
- A P2P loss (`disconnected`/`failed` after the connection was established) does not end the session: after 2 s both
  sides show "Restoring the connection", the student's side releases the pressed keys, the teacher sends no input and
  does an ICE restart (a new offer; at once, then every 8 s, and also on `session.resumed`). Data channels survive an ICE
  restart, so a file transfer goes on where it stopped. Not restored within 2 min: `connection-failed`. The hotkey and
  the disconnect button work all this time.
- The first message is `hello` (within 10 s). When the server refuses, it sends `error` and closes the socket with the
  code `4000`. The code `4001` means that the same device has connected again and the old connection was replaced.
- On `ID_TAKEN` the client generates a new ID and connects again.
- Limits per IP: 10 failed `hello` a minute, 20 new devices an hour, 20 `session.request` a minute.

The server **does not see the OTP**: it is checked over the P2P channel (see below).

## 2. Data channels (P2P)

| Channel | Settings | Purpose |
|-------|-----------|-----------|
| `control` | reliable, ordered | Authorization of the session, screens, modes, clipboard, states |
| `input-pointer` | `ordered: false, maxRetransmits: 0` | Mouse moves |
| `input-keys` | reliable, ordered | Clicks, keys, wheel |
| `files` | reliable, ordered, binary frames | Files and folders |

### control: authorization of the session

```jsonc
{ "type": "auth.otp", "otp": "7K3P9X" }                         // T → S: the first message
{ "type": "auth.fail", "attemptsLeft": 2 }                       // S → T: wrong, may be sent again
{ "type": "auth.pending-consent" }                               // S → T: the password is right, waiting for the student
{ "type": "auth.ok", "studentName": "Ivan", "os": "windows", "access": "control",
  "elevation": "available" }                                     // S → T
```

- `auth.ok.access` is what the student has allowed: `"view-only"` or `"control"`; the session starts in the same mode.
- `auth.ok.elevation` is about the administrator rights of the student's app: `"elevated"` (it has them), `"available"`
  (it can restart with them), `"unavailable"` (not Windows, or the account is not an administrator).
- The student's agent **does not turn on the video and does not handle input** until it has sent `auth.ok`. Its main
  process checks the password, and the student sees no request before the right password.
- After 3 wrong passwords the agent ends the session (`session.end {reason: 'too-many-attempts'}`) and changes the
  password. A refusal by the student is `session.end {reason: 'declined'}`.

### control: screens, modes, states

```jsonc
{ "type": "screens.list", "activeId": "2779098405", "screens": [     // S → T: only those the student has allowed
  { "id": "2779098405", "number": 1, "label": "DELL U2720Q", "width": 2560, "height": 1440, "primary": true }
]}
{ "type": "screens.select", "screenId": "2779098405" }              // T → S: the answer is a new screens.list
{ "type": "screens.get-thumbnails" }                                 // T → S: when the list of monitors is open
{ "type": "screens.thumbnail", "screenId": "…", "image": "data:image/jpeg;base64,…" } // S → T, one per monitor
{ "type": "control.mode", "mode": "view-only" | "control" }         // T → S: not above the access the student gave
{ "type": "elevation.request" }                                      // T → S: ask for a restart with administrator rights
{ "type": "elevation.declined" }                                     // S → T: refused; if agreed, session.end "restarting"
{ "type": "system.obstacle", "obstacle": "secure-desktop" | "administrator-window" | null, "assisted": false } // S → T
// assisted: the RemoteDesk service passes the input there, a UAC prompt comes in the ordinary video; an administrator window is then not sent
{ "type": "clipboard.set", "text": "..." }                           // both directions, up to 200 KB; longer text is not sent
{ "type": "clipboard.sync", "enabled": true }                         // both directions: each side has its own switch
{ "type": "video.quality", "quality": "auto" | "sharp" | "smooth" }   // T → S: in any mode, changes only the video
{ "type": "pointer.laser", "screenId": "…", "x": 0.42, "y": 0.17 }  // T → S: the dot of the pointer, x/y from 0 to 1, up to 30 a second
{ "type": "pointer.stroke", "screenId": "…", "stroke": 3, "points": [{ "x": 0.4, "y": 0.2 }], "end": false } // T → S: up to 64 points
{ "type": "pointer.hide" }                                           // T → S: the dot disappears
// pointer (phase 9): only in the control mode and only on the monitor the teacher sees; it is not input:
// it is drawn in the transparent window of the frame, clicks pass through it. A stroke disappears 3 s after end
// auto: up to 30 FPS, a bad network lowers the FPS; sharp: up to 10 FPS, sharper frames; smooth: keeps the FPS, lowers the resolution
```

### clipboard-image

A reliable ordered channel for copied images (phase 9), so that they do not hold up `control`. The teacher creates it.
An image is a PNG of up to 10 MB, no more than 16,384 pixels on a side and 40 million pixels.

```jsonc
{ "type": "image.start", "id": 7, "bytes": 1048576, "sha256": "…" } // both directions
// then binary messages: 4 bytes of the id (uint32, big endian) and up to 64 KB of the PNG
{ "type": "image.end", "id": 7 }
```

- The same rules as for text: only while the shared clipboard is on at both sides and control is allowed; only what was
  copied after that is sent, and nothing marked by a password manager.
- A new image replaces one that has not arrived yet. If the size or the SHA-256 differs, the image is dropped.
- The receiver decodes the PNG in the renderer (sandbox) and gives only the pixels to the main process, which does not
  parse the PNG itself.

### input-pointer / input-keys

```jsonc
{ "t": "pm", "s": "<screenId>", "x": 0.4231, "y": 0.1170, "n": 41 }              // pointer move, the only event of input-pointer
{ "t": "pd", "b": 0, "s": "<screenId>", "x": 0.42, "y": 0.11, "n": 42 }           // button down (0 L, 1 M, 2 R, 3 back, 4 forward)
{ "t": "pu", "b": 0, "s": "<screenId>", "x": 0.42, "y": 0.11, "n": 43 }           // button up
{ "t": "wh", "dx": 0, "dy": -120 }                             // wheel: 120 = one notch, plus is down/right
{ "t": "kd", "code": "KeyA" }  { "t": "ku", "code": "KeyA" }   // physical key; auto-repeat is repeated kd
{ "t": "release-all" }                                          // the teacher's window has lost the focus
{ "t": "sas" }                                                  // Ctrl+Alt+Del (stage 2)
```

- `n` grows with every pointer event. A move that arrives after a newer event is dropped.
- The character and the modifiers are not sent: the student's layout and the pressed keys decide them.
- `s` is the monitor the teacher saw at the moment of the event. If the student already shows another one, the event is
  dropped: a click on the old picture must not land on the new monitor.
- `screens.list` comes after `auth.ok`, after every switch and when the monitors change. `number` is the order from left
  to right among all monitors of the student, the same on both sides.
- Cmd ↔ Ctrl is swapped by the **teacher** before sending.

### files

Only the teacher sends requests. The student carries them out if they have allowed control and the `control` mode is on,
otherwise the answer is `not-allowed`. `id` is the number of a request or a transfer, assigned by the teacher.

```jsonc
// file manager
{ "type": "fs.request", "id": 1, "request": { "op": "list", "path": "C:\\work" } }   // "" is the drives, "~" is the home folder
{ "type": "fs.request", "id": 2, "request": { "op": "create-folder", "parent": "C:\\work", "name": "task" } }
{ "type": "fs.request", "id": 3, "request": { "op": "rename", "path": "C:\\work\\a", "name": "b" } }
{ "type": "fs.request", "id": 4, "request": { "op": "trash", "paths": ["C:\\work\\b"] } }
{ "type": "fs.response", "id": 1, "more": false, "listing": { "path": "C:\\work", "parent": "C:\\", "separator": "\\",
  "entries": [{ "name": "a.ts", "kind": "file", "link": false, "size": 1234, "modified": 1766000000000 }] } }
{ "type": "fs.error", "id": 3, "code": "exists" }

// transfer: T → S, which side sends the files
{ "type": "transfer.download", "id": 5, "sources": ["C:\\work\\task"] }                        // the student sends
{ "type": "transfer.upload", "id": 6, "targetFolder": "C:\\work", "conflict": "keep-both" }     // the teacher sends
// sender → receiver
{ "type": "transfer.total", "id": 5, "total": { "files": 152, "bytes": 734003200 } }
{ "type": "transfer.item", "id": 5, "item": { "type": "folder", "path": ["task"] } }
{ "type": "transfer.item", "id": 5, "item": { "type": "file", "path": ["task", "a.ts"], "size": 1234, "modified": 1766000000000 } }
// … binary frames: [4 B id, big endian][data ≤ 64 KB], they belong to the last file
{ "type": "transfer.item", "id": 5, "item": { "type": "file-end", "sha256": "…" } }
{ "type": "transfer.item", "id": 5, "item": { "type": "done" } }                               // also: file-failed, skipped
// receiver → sender
{ "type": "transfer.ack", "id": 5, "bytes": 52428800, "files": 12 }                            // written to the disk
{ "type": "transfer.finished", "id": 5, "files": 152, "skippedCount": 0, "skipped": [] }
// either side
{ "type": "transfer.cancel", "id": 5 }
{ "type": "transfer.error", "id": 5, "code": "no-space" }
```

- A long folder listing comes in several `fs.response` with `more: true`.
- There is no manifest: folders and files are streamed, only the count and the total size are known in advance.
- `conflict` (`replace` | `keep-both` | `skip`) applies to the chosen files and folders.
- The sender keeps no more than 8 MB of unacknowledged data and about 1 MB in `bufferedAmount`: mouse and keyboard input
  uses the same connection.
- Transfers go one at a time. A file that could not be read is skipped and listed in `skipped` (up to 50 names).
- Error codes: `not-allowed`, `not-found`, `no-access`, `exists`, `in-use`, `no-space`, `invalid-name`, `damaged`, `unknown`.

## 3. App ↔ RemoteDesk service (Windows, local only)

Named pipe `\\.\pipe\RemoteDeskService`. The service passes the bytes between the app and its helper unchanged.
Each message: a little-endian `u32` with the length of the rest, then a byte with the kind and its fields (numbers are
`i32`/`u32` LE). The two sides: `apps/desktop/main/service-protocol.ts` and `native/service/src/protocol.rs`.

| Direction | Kind | Fields |
|-------------|-----|------|
| app → helper | 1 move | `x`, `y`: pixels of the virtual desktop |
| | 2 button | `u8` button (0–4, as in the DOM), `u8` pressed, `x`, `y` |
| | 3 wheel | `dx`, `dy` (120 is a notch, plus is down/right) |
| | 4 key | `u8` pressed, then `KeyboardEvent.code` in UTF-8 (up to 32 bytes) |
| | 5 watch | `x`, `y`, `width`, `height` of the monitor the teacher sees; width 0 means none |
| helper → app | 1 ready | — |
| | 2 frame | `u32` width, `u32` height (up to 1920), BGRA rows from top to bottom; only while a UAC prompt is open |
| | 3 desktop | `u8`: 0 is the ordinary desktop, 1 a UAC prompt, 2 another secure one (lock screen, Ctrl+Alt+Del) |
| | 4 stop | — the student has pressed the disconnect hotkey on the secure desktop; the app ends the session |

An unknown kind is skipped. A length of 0 or above the possible one, and any message before `ready`, close the connection.

## Rules of evolution

- Every change starts in `packages/protocol` (skill `protocol-change`).
- An unknown `type` is ignored and logged.
- A breaking change → `PROTOCOL_VERSION++`. The server refuses incompatible clients (`VERSION_MISMATCH`) with the message "update the app".
