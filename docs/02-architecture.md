# 02. Architecture

> The decisions behind the architecture: [adr/](adr/).

## Overview

```
┌───────────────────────────┐                          ┌───────────────────────────────┐
│ RemoteDesk — Teacher mode │                          │ RemoteDesk — Student mode     │
│ (Electron + Angular)      │◄═══ WebRTC (P2P/TURN) ══►│ (Electron + Angular)          │
│ - video of the screen     │  video: chosen screen    │ - screen capture              │
│ - mouse/keyboard capture  │  data: input, clipboard, │ - input injection (Rust addon)│
│ - files and folders       │        files, control    │ - files/folders, clipboard    │
│ - address book (local)    │                          │ - consent, indicator, "Stop"  │
└────────────┬──────────────┘                          └──────────────┬────────────────┘
             │ WSS                                                    │ WSS     │ named pipe (stage 2)
             │              ┌──────────────────────────┐              │  ┌──────▼──────────────────┐
             └─────────────►│ Server (Fastify + ws)    │◄─────────────┘  │ RemoteDesk Service      │
                            │ - signaling              │                 │ (Rust, LocalSystem)     │
                            │ - device registry        │                 │ - UAC / Secure Desktop  │
                            │   (SQLite)               │                 │ - Ctrl+Alt+Del          │
                            │ - issues TURN creds      │                 └─────────────────────────┘
                            └──────────────────────────┘
                            ┌──────────────────────────┐
         if no P2P ────────►│ coturn (our own)         │
                            └──────────────────────────┘
```

**Key idea:** normally the server **does not carry the video**. It only introduces the two sides to each other
(signaling); after that they talk directly over WebRTC. If a direct connection is impossible (symmetric NAT, corporate
network), the traffic goes through our own TURN (coturn).

## Components

### 1. The RemoteDesk app (one app, two modes)

One Electron app. The mode is chosen in the settings: **Student** (default) or **Teacher** (turned on in the connection
settings with a name and the teacher key, see below). Target OSes: **Windows 10/11** (main), **macOS** (secondary).
Linux is out of scope.

#### Student mode (host)

- On the first start it generates and stores a **Device ID** (9 digits, like `123 456 789`) and a **device secret**, and
  registers the device on the server.
- Shows the ID and a **one-time password** (OTP: 6 characters, changes after every session, after 3 mistakes and with a button).
- **Checks the OTP itself**: the server neither knows nor stores the password.
- Consent window: "The teacher wants to connect. Allow / Decline". There is no connection without consent (no unattended access).
- **Screen capture**: a list of monitors (id, bounds, scaleFactor, primary), capture of the chosen one.
- **Input injection**: a native Rust module (napi-rs).
- **Files and folders**: carries out the requests of the teacher's file manager while control is allowed; keeps a log.
- **Clipboard**: text is synchronized in both directions (MVP).
- During a session: **a frame around all screens + a banner** "You are controlled by: <name>" with a "Disconnect" button,
  and a global disconnect hotkey.
- Tray icon, autostart (optional), auto-update (Windows).

#### Teacher mode (viewer/controller)

- **Address book (local)**: ID, name, note, date of the last connection.
  Connects by name or ID. Stored in userData (`address-book.json`), with export/import. A student is added after the first session.
  The server does not store the list of students.
- Enter ID + OTP → connect.
- Video: fit to window / 1:1, full screen, monitor switcher (with thumbnails).
- Captures the mouse/keyboard over the video, including system shortcuts (Alt+Tab, Win) in full screen.
  **Cmd ↔ Ctrl** mapping when the OSes of the teacher and the student differ.
- File manager with two panels (own computer and the student): drag&drop of files and **folders**, queue, progress, speed, cancelling.
- Toolbar: "view only", Ctrl+Alt+Del (stage 2), clipboard sync on/off, quality, statistics, disconnect.

### 2. Server

It is minimal on purpose, because one teacher uses the app (see [ADR-0001](adr/0001-stack.md)).

- **Signaling (WebSocket)**: online presence of devices, connection requests, forwarding of SDP/ICE.
- **Device registry** (SQLite): `deviceId`, a hash of the device secret, `lastSeen`. Protects an ID from being taken by somebody else.
- **Teacher key**: a secret set when the server is deployed (env). Only a client with this key can start sessions and get
  TURN credentials. This protects the server and TURN from strangers.
- **Temporary TURN credentials** (TURN REST API, a secret shared with coturn).
- There are no accounts and no login: "only for me for now". If more teachers are needed, we will add them.

### 3. coturn (our own)

On the same VPS. STUN is cheap. TURN uses the traffic of the server.

### 4. RemoteDesk Service (Windows, stage 2)

Needed to control **administrator windows and UAC prompts** (installing an IDE, Node.js and so on).
See the section below and [ADR-0002](adr/0002-windows-elevation.md).

## Flows

### Connecting

1. The student app starts → WSS → `hello {deviceId, deviceSecret}` → the server marks the device online.
2. The student tells the teacher the ID + OTP (over Zoom/Discord).
3. Teacher → server: `session.request {deviceId}` (authorized by the teacher key).
4. Server → student: `session.incoming {sessionId, teacherName}`.
5. WebRTC starts (offer/answer/ICE through the server). Over a data channel that is **not yet authorized** the teacher
   sends the OTP, and the student's agent checks it. Input and video stay off until **both the OTP and the student's
   consent** are there.
   The student sees the consent request only after the right OTP.
6. The student presses "Allow" → the agent turns on the video track and the input handling.
7. The teacher app saves/updates the entry in the address book.
8. Either side can end it: `session.end`. The student uses the button on the banner or the hotkey.
   After the end the OTP changes.

### Several monitors

- In the request window the student marks which monitors to show. The teacher does not see the others even in the list.
- The agent sends `screens.list`: the allowed monitors and the one that is shown now.
- The teacher picks a screen → `screens.select {id}` → the agent changes the source with
  `RTCRtpSender.replaceTrack()`, without a new connection.
- There is no "all screens at once" mode, only switching.
- Plugging/unplugging monitors and a change of the resolution → a new `screens.list`.

### Mouse coordinates

- The teacher sends **normalized** coordinates `x, y ∈ [0..1]` + `screenId`. An event for a monitor that is no longer
  shown is dropped.
- The agent: `absX = screen.x + x * screen.width`, taking into account DPI/scaleFactor and negative coordinates
  (a monitor to the left of or above the main one).

### Keyboard

- We send `KeyboardEvent.code` (the physical key) + `key` + modifiers.
- The agent maps `code` → Windows scan code / VK (`SendInput` with `KEYEVENTF_SCANCODE`) or macOS CGKeyCode.
- The layout (ru/en/ua) is decided on the student's side.
- Cmd ↔ Ctrl: a setting "auto" (by the OSes of the sides) / on / off.
- The teacher's window loses the focus → `release-all`, so that no keys stay stuck on the student's side.

### Clipboard (MVP)

- Text, in both directions, over the `control` channel. Works only while the teacher controls and neither side has
  turned the sync off (it is on by default).
- The main process polls the clipboard every 300 ms (`main/clipboard-sync.ts`) and sends `clipboard.set`. Echo
  protection: a value that came from the other side is not sent back.
- Not sent: text copied before the sync was on, text marked by a password manager, and text longer than 200 KB.
- Images (PNG up to 10 MB) go over a separate channel `clipboard-image` (phase 9, docs/04); the receiver's renderer
  decodes the image and encodes it again, the main process checks only the PNG header. Files through the clipboard: later.

### Files and folders

- A file manager with two panels. The student's panel shows their whole disk; the student's main process carries out the
  operations (`main/files/`), and it checks the permission before and after each one.
- The `files` channel (reliable, ordered). The size is **not limited**, therefore:
  - reading and writing are streamed, with no more than a few megabytes in memory;
  - the free space is checked before receiving;
  - backpressure through `bufferedAmount` and acknowledgements of what was written (`transfer.ack`);
  - sha256 is computed on the fly and checked at the end; until then the file has a temporary name.
- **Folders**: the sender walks the tree, reports the count and the size, then streams folders and files. Every name is
  checked (`..`, separators, names forbidden on Windows). Links are skipped.
- The student does not confirm anything: files are part of the permission to control. When names collide, the teacher
  decides: replace, keep both, skip.
- Resuming after a lost connection is a nice-to-have.

## Platform limits

### Windows: administrator rights and UAC

| Situation | Ordinary process | Agent run "as administrator" | RemoteDesk Service (SYSTEM) |
|----------|-----------------|-----------------------------------|-----------------------------|
| Ordinary windows | ✅ | ✅ | ✅ |
| Windows run as administrator (an installer after UAC) | ❌ visible, but UIPI blocks the input | ✅ | ✅ |
| The UAC prompt itself (Secure Desktop) | ❌ black screen | ❌ black screen | ✅ |
| Lock screen, Ctrl+Alt+Del | ❌ | ❌ | ✅ |

The plan is in stages (more in [ADR-0002](adr/0002-windows-elevation.md)):
- **Stage 1 (done):** the student restarts the app with administrator rights, on their own or at the teacher's request.
  Administrator windows are then available. In a UAC prompt the student presses "Yes", and the teacher sees a
  placeholder. If an administrator window is active and there are no rights, the teacher sees a hint.
  Code: `packages/native/src/system.rs`, `main/elevation.ts`, `main/obstacle-watcher.ts`.
- **Stage 2:** a Windows service in Rust under LocalSystem. It starts a helper process in the user's session
  (`CreateProcessAsUser` with a SYSTEM token). The helper switches to the `Winlogon` desktop when it becomes active,
  captures it (GDI/DXGI) and injects input. The frames of the Secure Desktop go with a low FPS (JPEG over a data
  channel). Ctrl+Alt+Del goes through `SendSAS`. What was actually built is described in the ADR.

### macOS

- The **Screen Recording** and **Accessibility** permissions are given by the student by hand, so onboarding is needed.
- Without Apple Developer ($99 a year) the app is **not signed by Apple** (see [ADR-0003](adr/0003-code-signing.md)):
  - on the first start: System Settings → Privacy & Security → "Open Anyway";
  - the ad-hoc signature changes with every build, so **after each update the Screen Recording/Accessibility
    permissions have to be given again**;
  - auto-update on macOS (Squirrel.Mac) requires a signature, so updates are installed by hand.
- With 10% of the students on macOS this is acceptable, but the process has to be explained.

## Why WebRTC

- Hardware codecs, bitrate adaptation, congestion control.
- NAT traversal (ICE/STUN/TURN) out of the box.
- Encryption is mandatory (DTLS-SRTP).
- Data channels: mouse moves are unreliable/unordered (the lowest delay), everything else is reliable.
- The experience of RustDesk is a source of ideas (above all for the Windows service and the Secure Desktop), but we do
  not take its code: RustDesk is AGPL, and we are MIT.
