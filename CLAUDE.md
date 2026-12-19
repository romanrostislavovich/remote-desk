# CLAUDE.md

Project: **RemoteDesk** — remote control of a student's computer for teaching programming.
All project docs live in `docs/` (start with `README.md`); decisions in `docs/adr/`.

## Working rules

- **Ask clarifying questions before any implementation** and wait for answers.
  Do not start coding a feature/phase until its related questions in `docs/09-open-questions.md` are closed.
- Record decisions in `docs/` (or an ADR in `docs/adr/`) and mark the question ✅.
- Talk to the user in **Russian**. Code, comments, commits, agent/skill files: **English**.
- UI strings only via Transloco keys, always in all three languages: `en` (default), `ru`, `uk`.
- Any message change goes through `packages/protocol` first, then `docs/04-protocol.md`, then both sides.
- Never weaken student safety: consent per session, no unattended access, visible session frame/banner,
  disconnect hotkey, no video/input before `auth.ok`.
- One roadmap phase (`docs/07-roadmap.md`) = one branch = one PR.
- License: MIT. Do not copy code from RustDesk (AGPL) — ideas only.

## Stack (see docs/03-tech-stack.md)

Electron + Angular (renderer) · Rust/napi-rs (`packages/native`) · Fastify + ws + SQLite (`apps/server`) ·
zod protocol (`packages/protocol`) · coturn · pnpm workspaces.
