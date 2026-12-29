# 08. Skills and agents for Claude Code

Decision: **create all of them at once** (phase 0). Files:
- agents → `.claude/agents/<name>.md`;
- skills → `.claude/skills/<name>/SKILL.md`.

The contents of agents and skills are written **in English** (like the code). The user is addressed in Russian.

---

## Agents

| Agent | Expertise | When to call |
|-------|-----------|-------------|
| **`architect`** | Architecture, decomposition of phases, ADRs, consistency of `docs/` | Before a phase, contested decisions |
| **`designer`** | RemoteDesk branding (logo, app/tray icons, palette, typography), UX mockups of the Student/Teacher screens, design rules for Angular | Phase 0 (brand), before every new screen |
| **`webrtc-expert`** | PeerConnection, ICE/TURN, SDP, data channels, codecs for screen content, `getStats()` | Connection, quality, delay, file engine |
| **`native-windows-expert`** | Win32: `SendInput`, scan codes, DPI, UIPI, UAC, Secure Desktop, services, tokens, named pipes; the Rust crate `windows` | Input on Windows, elevation, the service (phase 8) |
| **`native-macos-expert`** | CGEvent, ScreenCaptureKit, TCC permissions, ad-hoc signature, keycodes | Input/capture/permissions on macOS |
| **`rust-engineer`** | napi-rs, prebuilds, cross-compilation, `clippy`, safe FFI | `packages/native`, `native/service` |
| **`electron-expert`** | main/preload/renderer, IPC, Electron security, `desktopCapturer`, tray, electron-builder, updater | Desktop shell, packaging |
| **`angular-engineer`** | Angular (standalone, signals), Angular Material, Transloco, input capture over `<video>`, accessibility | UI of both modes |
| **`backend-engineer`** | Fastify, ws signaling, SQLite, rate limiting, TURN REST creds | `apps/server` |
| **`devops-engineer`** | Docker, coturn, Caddy, VPS, GitHub Actions, SignPath | Infrastructure, CI/CD |
| **`security-reviewer`** | Threats of remote control software, Electron hardening, privileged Windows components, path traversal | After changes in auth/input/files/elevation, before a release (read only) |
| **`qa-tester`** | Test plans, Vitest, Playwright for Electron, network scenarios, manual OS checklists | After every feature |
| **`i18n-reviewer`** | Completeness and quality of the en/ru/uk translations, plurals, length of strings in the UI | After changes in UI texts |

Example, `.claude/agents/webrtc-expert.md`:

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

| Skill | What it does |
|-------|-----------|
| **`dev-stack`** | Start the local environment: `docker compose -f infra/docker-compose.dev.yml up` + two instances of the app (Student/Teacher, different `--user-data-dir`) |
| **`protocol-change`** | zod schema in `packages/protocol` → `docs/04-protocol.md` → server/student/teacher handlers → round-trip test → `PROTOCOL_VERSION` if it is breaking |
| **`add-input-event`** | A new input event: protocol → capture in the teacher app → `packages/native` (Win + macOS) → test → manual check |
| **`keymap-update`** | Update the tables `KeyboardEvent.code` → Windows scan code/VK and macOS CGKeyCode, run the coverage test |
| **`native-build`** | Build the napi-rs addon for the current platform/all targets, check that it loads in Electron |
| **`webrtc-debug`** | Diagnostics: `getStats()`, type of the candidates (host/srflx/relay), coturn logs, a TURN-only run |
| **`multi-monitor-test`** | Checklist: 2+ monitors, different DPI, a monitor to the left/above, hot-plug, change of the resolution |
| **`file-transfer-test`** | 0 bytes, >4 GB, Unicode and emoji in names, `..` and `CON` in paths, a folder with 10k files, cancelling, a lost connection, no space |
| **`elevation-test`** | A clean Windows VM: installing Node.js/VS Code through RemoteDesk, UAC, administrator windows, the disconnect hotkey over an administrator window |
| **`i18n-add-key`** | Add a UI string in all languages (en/ru/uk), check for missing keys with the script |
| **`angular-feature`** | Generate a standalone component/service by the conventions of the project (structure, signals, Transloco, brand styles) |
| **`release`** | Version bump, changelog, CI build, signing (SignPath), GitHub Release, check of the auto-update |
| **`deploy-server`** | On the VPS `git pull` → `docker compose up -d --build` → `/health` → smoke test of signaling and TURN |
| **`adr`** | A new ADR in `docs/adr/NNNN-title.md` + updated links and `09-open-questions.md` |

Example, `.claude/skills/protocol-change/SKILL.md`:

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

## Built-in Claude Code skills

- `/code-review`: before every PR.
- `/security-review`: auth, input, files, IPC, elevation.
- `/simplify`: after large features.
- `/run`: start the app and check it live.

## Typical cycle of a feature

`architect` (plan + questions to the user) → a specialist agent (implementation) → `qa-tester` →
`security-reviewer` (for sensitive parts) → `/code-review` → PR.
Independent parts can be done in parallel in separate worktrees (for example, `backend-engineer`
does the signaling and `rust-engineer` does `packages/native`).
