# ADR-0001: Stack and shape of the system

- Status: accepted (2026-12-18)
- Related: [03-tech-stack.md](../03-tech-stack.md), [09-open-questions.md](../09-open-questions.md)

## Context

One teacher. Up to 100 students, connected to one at a time. Students: Windows (main) and macOS.
We need our own product (not a fork of RustDesk), MIT, a public repository. The teacher prefers Angular.

## Decision

1. **One Electron app** with the Student and Teacher modes. The teacher uses the desktop app too; there is no browser
   version, for the sake of capturing the whole keyboard.
2. **Angular** for the UI, **Transloco** for i18n (en by default, ru, uk).
3. **Rust (napi-rs)** for native input. Later the Windows service will be in Rust too.
4. **WebRTC** for the video and data channels.
5. **A minimal server**: Fastify + ws + SQLite (only the device registry). No accounts, no Postgres.
   Access to the teacher's features is protected by a **teacher key** (a secret in the env of the server).
6. **The address book** is kept locally by the teacher (JSON in userData), not on the server.
7. **The student's agent checks the OTP**: the server does not know the password.
8. **Our own coturn** on the same VPS.

## Consequences

- ➕ A minimum of server logic and data on the server, easy to deploy.
- ➕ One TS code base for both modes, WebRTC without third-party libraries.
- ➖ If several teachers are needed, accounts and maybe Postgres will have to be added.
  The migration is not hard: the device registry is already there.
- ➖ The address book is tied to one machine of the teacher. Export/import solves it; later, synchronization.
- ➖ Electron is heavy (an installer of ~100 MB), which is acceptable for this task.
