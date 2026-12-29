# CLAUDE.md

Project: **RemoteDesk** — remote control of a student's computer for teaching programming.
All project docs live in `docs/` (start with `README.md`); decisions in `docs/adr/`.

## Working rules

- **Ask clarifying questions before any implementation** and wait for answers.
  Do not start coding a feature/phase until its related questions in `docs/09-open-questions.md` are closed.
- Record decisions in `docs/` (or an ADR in `docs/adr/`) and mark the question ✅.
- Talk to the user in **Russian**. Code, comments, commits, docs, agent/skill files: **English**
  (only `docs/install/ru.md` and `uk.md` are translated for students).
- UI strings only via Transloco keys, always in all three languages: `en` (default), `ru`, `uk`.
- Any message change goes through `packages/protocol` first, then `docs/04-protocol.md`, then both sides.
- Never weaken student safety: consent per session, no unattended access, visible session frame/banner,
  disconnect hotkey, no video/input before `auth.ok`.
- One roadmap phase (`docs/07-roadmap.md`) = one branch = one PR.
- License: MIT. Do not copy code from RustDesk (AGPL) — ideas only.

## Stack (see docs/03-tech-stack.md)

Electron + Angular (renderer) · Rust/napi-rs (`packages/native`) · Fastify + ws + SQLite (`apps/server`) ·
zod protocol (`packages/protocol`) · coturn · pnpm workspaces.

## Commands

```bash
pnpm install                 # pnpm 12; install-script allowlist: allowBuilds in pnpm-workspace.yaml
pnpm dev                     # server (tsx watch :8080) + desktop (ng serve :4200 + Electron)
pnpm --filter @remote-desk/desktop dev:second   # second app instance (--profile=second)
pnpm build | typecheck | test | lint | format:check | i18n:check
pnpm --filter @remote-desk/desktop test:e2e      # two real app instances; after `pnpm build`
node scripts/version.mjs 0.2.0                   # set the version everywhere; a tag v0.2.0 makes a draft release
pnpm --filter @remote-desk/native build:native  # Rust addon; blocked locally by Smart App Control (see ADR-0003)
docker compose -f infra/docker-compose.dev.yml up --build   # server + coturn
bash infra/check-turn.sh                         # production coturn config; Linux, runs in CI
```

## Gotchas

- TypeScript is pinned to 6.0.x (Angular 22 / typescript-eslint do not support TS 7 yet).
- zod 4 applies `.default()` inside `.partial()` — never use defaults in patch schemas.
- The main process owns session state and consent (`apps/desktop/main/session-manager.ts`); the renderer only
  runs WebRTC. Screen capture is granted by `main/screen-capture.ts`, and every input event is checked by
  `SessionManager.inputAllowed`.
- The server refuses to start without `TEACHER_KEY`; `pnpm dev` supplies a local-only one (`src/dev.ts`).
- The addon is copied to `apps/desktop/dist/native` by the desktop build: rebuild the desktop app after it.
- The native addon is optional at runtime: the app must work (and show "unavailable") without it.
- `--fake-input` (unpackaged only) pretends that the addon is there, so control, files and the clipboard can be
  developed without it. The local e2e uses it; recycle bin and clipboard steps run only in CI (`process.env.CI`).
- The student's one-time password lives in `main/one-time-password.ts`; consent is requested only after it is right.
- Elevation (ADR-0002): `main/elevation.ts` restarts the app through UAC and keeps only known parameters. Never pass
  others on: the new instance has administrator rights. `--fake-input` also fakes this; `--fake-elevated` looks elevated.
- `e2e/update.mjs` installs, updates and removes the app in Program Files: only in CI, never on a developer's computer.
- Updates: `main/updater.ts`, only after a click. Publishing a GitHub release offers it to every installed app.
- The RemoteDesk service (`native/service`, ADR-0002 stage 2) runs as SYSTEM: it accepts only the `RemoteDesk.exe`
  installed next to it and installs only from Program Files. Its helper passes input to UAC prompts, never to the lock
  screen. The app talks to it in `main/service-client.ts` (pipe protocol in docs/04-protocol.md).
- `--force-relay` allows only TURN connections. The e2e has its own small TURN server (`e2e/turn-server.mjs`).
- Smart App Control on the dev machine blocks unsigned binaries (cargo build scripts, .node): do not try to
  bypass it; use CI or ask the user.
