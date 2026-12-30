# 07. Roadmap

There is no deadline. Every phase ends with a **working demo**; every phase is its own branch and PR.
**Before each phase we ask clarifying questions** (a rule from `CLAUDE.md`).

---

## Phase 0: Foundation

- [x] Monorepo: pnpm workspaces, TS, ESLint + Prettier, Vitest, `LICENSE` (MIT).
- [x] `apps/desktop`: Electron (main/preload) + Angular renderer, an empty screen with a Student/Teacher switch.
- [x] Transloco: en/ru/uk, a language switch, a script that checks for missing keys.
- [x] `packages/native`: the napi-rs skeleton (`getDisplays()`). Built and checked in CI on Windows and macOS; the local build is blocked by Smart App Control (see ADR-0003).
- [x] `apps/server`: Fastify `/health`.
- [x] `packages/protocol`: the first schemas.
- [x] `infra/docker-compose.dev.yml` (server + coturn).
- [x] GitHub Actions: lint + test + build (Windows, macOS).
- [x] `.claude/agents/*` and `.claude/skills/*`: all from [08](08-skills-and-agents.md).
- [x] Branding: the name RemoteDesk, logo/icon, palette (the `designer` agent).

**Demo:** `pnpm dev` starts the server and the app; the language can be switched.

## Phase 1: See the screen

- [x] Signaling: hello, session.request/incoming/ready, rtc.*.
- [x] Student: capture of the main monitor, `contentHint: 'text'`.
- [x] Teacher: video, fit/1:1, full screen.
- [x] A simple confirmation by the student (without an OTP).
- [x] Device ID + device secret, device registry (SQLite), teacher key (moved from phase 5).
- [x] Frame on all monitors, banner, disconnect hotkey (moved from phase 5).
- [ ] Manual check on two machines in one network.

**Demo:** two machines in one network, the teacher sees the student's screen.

## Phase 2: Control

- [x] `packages/native`: `SendInput` (Windows), CGEvent (macOS); keycode tables + tests.
- [x] Capturing input in the teacher app, normalized coordinates, DPI, `release-all`.
- [x] System shortcuts in full screen, Cmd ↔ Ctrl mapping.
- [x] A separate consent of the student to control, a "view only" mode.
- [x] macOS: onboarding for the permissions.
- [x] CI: e2e with real input (Windows), app archives for testing.
- [ ] Manual check in a Windows VM ([checklist](10-manual-testing.md)).
- [ ] Manual check on a Mac ([checklist](10-manual-testing.md)).

**Demo:** the teacher writes code in the student's IDE.

## Phase 3: Monitors

- [x] `screens.list/select`, `replaceTrack`, hot-plug, different DPI, negative coordinates.
- [x] UI of the switcher with thumbnails.
- [x] The student chooses which monitors to show; the frame highlights the one being viewed.
- [ ] Manual check with several monitors ([checklist](10-manual-testing.md)).

## Phase 4: Clipboard + files and folders

- [x] Clipboard (text, both sides, echo protection, a switch).
- [x] File engine: streaming, backpressure, sha256, a check of the free space.
- [x] Folders: recursive transfer, path sanitizing.
- [x] UI: two panels, keys, drag&drop, queue, progress/speed/ETA, cancelling; a log of actions for the student.
- [ ] Manual check on two computers ([checklist](10-manual-testing.md)).

**Demo:** the teacher sends a folder with a task (hundreds of files, gigabytes), the student sends the result.

## Phase 5: ID + OTP, address book, internet

- [x] OTP authorization over the data channel, a limit of attempts.
- [x] Address book of the teacher: name, ID, notes, online status, search, export/import.
- [x] coturn + temporary credentials, a TURN-only test (locally and in CI).
- [x] Files and instructions for a VPS: [infra/README.md](../infra/README.md).
- [x] Deployment to a separate VPS (2026-12-29): HTTPS, five sessions in a row through TURN, a start after a reboot.
- [ ] Manual check over the internet ([checklist](10-manual-testing.md)).

**Demo:** a lesson over the internet with a student from another country.

## Phase 6: Administrator rights, stage 1

- [x] "Restart as administrator" (student) and a request from the teacher.
- [x] Detecting the Secure Desktop → a placeholder for the teacher; a hint if an administrator window is active.
- [ ] Test: installing Node.js and VS Code on a clean Windows VM through RemoteDesk ([checklist](10-manual-testing.md)).

## Phase 7: Packaging and release

- [x] electron-builder: NSIS (Windows, into Program Files: the app is also run as administrator), dmg ad-hoc (macOS).
- [x] electron-updater (Windows), a notice about a new version (macOS).
- [x] CI release: a tag `v*` builds, checks and creates a draft in GitHub Releases.
- [x] Published [0.1.0](https://github.com/romanrostislavovich/remote-desk/releases/tag/v0.1.0) (pre-release, 2026-12-20).
- [x] Published [0.2.0](https://github.com/romanrostislavovich/remote-desk/releases/tag/v0.2.0) (pre-release, 2026-12-22).
- [x] Published [0.3.0](https://github.com/romanrostislavovich/remote-desk/releases/tag/v0.3.0) (pre-release, 2026-12-29).
- [x] Published [0.3.1](https://github.com/romanrostislavovich/remote-desk/releases/tag/v0.3.1) (pre-release, 2026-12-30).
- [ ] Application to SignPath Foundation ([text](signpath-application.md)), signing in CI.
- [x] Instructions for students ([EN](install/en.md)/[RU](install/ru.md)/[UK](install/uk.md)): installation, SmartScreen, macOS permissions.

**→ The MVP is ready.**

## Phase 8: Administrator rights, stage 2 (service)

- [ ] Check of 0.3.0 together with the service in a virtual machine ([scenario](10-manual-testing.md)).
- [x] `native/service` (Rust): LocalSystem, a helper in the session, capture and input in a UAC prompt and in administrator windows.
- [x] A named pipe with an ACL and a check of the app; the service is installed and removed with a button in the app and by the installer.
- [x] A separate security review (2026-12-20), the findings are fixed.

## Phase 9: Polish

The decisions are in [round 13](09-open-questions.md#round-13-before-phase-9-). Several PRs.

- [x] Connection statistics (a mark for the teacher) and picture quality: automatic, sharpness, smoothness.
- [x] Recovery of a session after a lost connection (up to 2 minutes) and resuming of files.
- [x] Images in the clipboard.
- [x] Pointer: a dot and fading strokes over the student's screen.

---

## Risks

| Risk | Probability | Mitigation |
|------|-------------|-----------|
| SignPath does not approve the application / takes long | Medium | We work without a signature for now. Fallback: MS Store / a paid certificate |
| Antivirus programs flag the app (remote control) | High | Signature, transparent UX, reporting false positives to the vendors |
| macOS: permissions are reset with every update | Certain | Rare releases for macOS, clear instructions |
| The SYSTEM service (phase 8) is harder than expected | High | Stage 1 covers the main scenario, phase 8 does not block the MVP |
| Transferring huge folders (`node_modules`) is slow | High | A warning in the UI, a suggestion to make an archive |
| Text is hard to read on a bad network | Medium | `maintain-resolution`, VP9/AV1 screen content, limiting FPS instead of the resolution |
