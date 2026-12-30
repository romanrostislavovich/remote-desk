# 06. Security and privacy

A remote control app is a **potential tool for an attacker**, and the repository is public.
So security and transparency for the student are a requirement, not an option.

## Principles

1. **Explicit consent**: the student confirms every connection. There is no unattended access and there never will be.
2. **Transparency**: during a session there is a frame around all monitors and a visible banner "You are controlled by: <name>".
3. **Instant exit**: a "Disconnect" button on the banner + a global hotkey (`Ctrl+Alt+Shift+Q`, configurable).
   It works even if a window covers the banner or the teacher "holds" the mouse.
4. **Minimum data on the server**: the server does not see the video, files, clipboard or OTP. It stores only the device registry.

## Threats and measures

| Threat | Measure |
|--------|------|
| Interception of traffic | WebRTC: DTLS-SRTP / DTLS-SCTP. Signaling only over WSS |
| A stranger uses our server/TURN | The teacher key, without which nobody can start sessions or get TURN credentials |
| Guessing the OTP | The student's agent checks the OTP. 3 attempts per password (not per connection) → disconnect + a new OTP. Rate limit on `session.request` on the server |
| Taking somebody else's Device ID | A device secret (kept in the OS keychain through Electron `safeStorage`), a hash on the server |
| A substituted server | TLS. Later: a short session code (from the DTLS fingerprint) shown on both sides |
| Stolen TURN credentials | They are temporary (TURN REST API), 12 hours; coturn quotas; relaying into private networks is forbidden |
| Leak of the teacher key | Kept in `safeStorage`. Rotated through the env of the server |
| Harmful files | Nothing is started automatically. The student sees a received file in the log; an existing one is replaced only after the teacher confirms it |
| Path traversal / zip slip when receiving folders | Every path is sanitized: no `..`, absolute paths, symlinks or reserved Windows names (`CON`, `NUL`…). The final path is checked to be inside the target folder |
| Leak of sensitive data through the clipboard | The sync is visible (indicator) and can be turned off. Size limits (text 200 KB, image 10 MB). Only what was copied after turning it on is sent; what a password manager has marked is not |
| Pointer (phase 9) | It is not input: the main process draws it only in the control mode and only on the monitor the teacher sees, in the transparent window of the frame, which clicks pass through. The coordinates are checked by zod (0–1), up to 64 points in a message, no more than 100 lines on the screen |
| A harmful image in the clipboard (phase 9) | A foreign PNG is decoded only by the renderer in a sandbox, which encodes the pixels again; the main process gets a PNG from its own encoder and checks the header and the size (up to 16,384 on a side, up to 40 million pixels) |
| RCE through the renderer (Electron) | `contextIsolation`, `sandbox`, no `nodeIntegration`, a strict CSP, IPC only through a typed preload, all IPC messages validated with zod |
| Agent with administrator rights (stage 1) | The student confirms the elevation in a UAC prompt, which the teacher cannot see or press. Then a new password and a new consent |
| SYSTEM service (stage 2) | The student installs it with a button through UAC, only from Program Files with folders that only administrators can change. It accepts only `RemoteDesk.exe` from its own folder, started by the person at the computer, in their session; the helper has no privileges, runs in a job object and lives only while the app is connected, and the app connects only after "Allow control" with the line about Windows prompts. The lock screen and Ctrl+Alt+Del stay the student's own; the hotkey works in a UAC prompt too. A security review was done. **The residual risk is accepted**: a harmful program with the student's rights could answer "Yes" in UAC through the app (see below) |
| A stranger takes over a session after a lost connection (phase 9) | The session waits for a side for up to 2 min and is given back only for its `resumeToken` (32 bytes, different for each side, a hash on the server, compared in constant time); the student also needs the Device ID with its secret. The consent is valid for this same session: the frame and the banner stay on the screen, the banner says "restoring", the hotkey and the button work, pressed keys are released, and the teacher sends no input until the connection is restored (keys pressed in the 1–2 s before the loss was noticed may arrive after the recovery). After 2 min only a new session with a password and consent is possible |
| A substituted update | Now: HTTPS and SHA-512 from GitHub, installed only with a button and through UAC. After the approval by SignPath: a check of the signature |
| Use by scammers (public code) | The frame/banner and the consent cannot be removed with settings. The teacher key is required. There is a warning in the README |

## How the app ensures this

- The state of the session belongs to the **main process** (`main/session-manager.ts`). The renderer gets the screen
  capture only if the student has pressed "Allow" **and** the frame, the banner and the hotkey already work. If they could
  not be shown, the session does not start.
- Closing, a crash or a reload of the app window or of the banner ends the session.
- The student's **main process** creates and checks the one-time password. It is kept only in memory, is unknown to the
  server and is valid for one session. Before the right password the student sees no request.
- The password does not protect from a **substituted server**: it could stand between the sides and take over the session.
  So the student takes the server address only from the teacher, and `wss://` is required for the internet. Comparing a
  session code: later.
- The student allows control separately from viewing. The main process checks the permission **for every** input event. The
  teacher cannot raise the mode above what was allowed.
- Only a monitor that the student has marked in the request window can be captured. The main process checks the list; a
  monitor plugged in later is not in it. The choice is valid for one session.
- Control gives the mouse only on the shown monitor, but **the keyboard acts on the whole computer**: with shortcuts the
  teacher can also affect windows on hidden monitors without seeing them.
- **"Allow control" also opens the files of the whole disk** and the shared clipboard; the request says so.
  The main process checks the permission before and after every operation: in the view-only mode and after the session the
  files are not available.
- The file manager can delete a file only to the recycle bin. Every copy, rename, deletion and new folder is written to a
  log, which the student can see after the session too. The log does not cover what was done with the mouse and keyboard.
- The student cannot request the teacher's files: the teacher's app does not answer such requests.
- The names of received files are checked, links are neither created nor copied. A file is written under a temporary name
  and gets its real one only after sha256 has been checked.
- Clipboard: only text and images, and only what was copied while the sync was on. What a password manager has marked is
  not sent, but not all managers mark it: it is better to turn the clipboard off while entering passwords.
- **Administrator rights** last until the app is closed, and the student sees a mark. The consent request then directly
  names Windows settings, installing programs and the files of other users.
- A restart as administrator passes on only known parameters. A switch like `--remote-debugging-port` would let any
  program control an app that has these rights.
- **The RemoteDesk service** (optional, installed with a button) lets the teacher answer UAC prompts and work in
  administrator windows. The consent request says so directly, and during the session the student sees a mark. The service
  cannot be installed from a folder that the user can change, and it accepts only the app installed next to it, from the
  session of the person at the computer. **There is no protection from a program that already runs with the student's
  rights**: it could get into the app and answer "Yes" in a UAC prompt through the service, that is, get administrator
  rights without the student's knowledge. The risk is accepted ([round 12](09-open-questions.md)); it is named in the
  installation window, and students are advised to remove the service when it is not needed (not just to stop it: an
  update starts a service that was running).
- A "Yes" in a UAC prompt makes the teacher an administrator: from then on they can technically do anything, including
  turning off the frame or installing another program. The consent request says so directly.
- The service does not tell a UAC prompt from the lock screen by the name of the desktop: only a foreground window of the
  system `consent.exe` (SYSTEM) counts as a prompt. On the lock screen and Ctrl+Alt+Del there is neither input nor pictures.
- Smaller residual risks of the service: any signed-in user can take the only instance of the pipe and keep the service
  from working (a denial of service only); from Node.js the app cannot forbid the service to act on behalf of the student
  (the `SECURITY_IDENTIFICATION` level), so after connecting it checks that the service is running; administrators through
  nested domain groups do not count as administrators, and the service is then not installed.
- The app is installed into Program Files, where an ordinary program cannot replace its files. Running foreign code inside
  the app through Node.js variables and switches is turned off (Electron fuses), and the integrity of `app.asar` is checked.
- **While there is no signature, the safety of updates rests on the GitHub account**: whoever takes it over could release a
  version that students install themselves. Two-factor authentication is needed.
- At the end of a session, when switching to viewing or when the teacher's window loses the focus, all pressed keys are released.
- A connection request does not take the keyboard focus: an accidental Enter cannot accept it.
- The teacher key and the device secret are kept through `safeStorage` and are not given to the renderer. If encryption is
  not available, they live only in memory.
- Hotkey: `Ctrl+Alt+Shift+Q`. If another program uses it, `…+X` or `…+F12`; the banner shows the one in effect.
- `ws://` is acceptable only in a trusted local network (the key and the secret go in plain text), and the settings show a
  warning. For the internet only `wss://`.

## Data

- Server: `deviceId`, a hash of `deviceSecret`, `lastSeen`. No names and no IP addresses in permanent storage.
- Server log (rotated): the OS and the app version of both sides, the random session number, and why a session ended, as
  codes. No names, Device IDs or texts from the computers.
- Teacher (local, not encrypted): the address book (ID, name, notes, dates); the export is plain JSON with the same data.
- Not stored anywhere: the screen, key presses, files, the clipboard.
- For students: a short and clear note (EN/RU/UK) about what the teacher sees and how to cut the session.

## Checklist before the first real lesson

- [ ] Without the OTP and the consent, video and input do not turn on (checked by hand and with a test).
- [ ] The frame and the banner are visible on all monitors.
- [ ] The disconnect hotkey works from any app, also when an administrator window is open.
- [ ] After disconnecting no input is accepted.
- [ ] Rate limiting and the teacher key work.
- [ ] Path sanitizing is covered by tests.
- [ ] The Electron security checklist has been gone through.
- [ ] `/security-review` and the `security-reviewer` agent have been run.
