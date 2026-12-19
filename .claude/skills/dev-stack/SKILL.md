---
name: dev-stack
description: Use to start the RemoteDesk local development environment — server, coturn and one or two desktop app instances (student + teacher).
---

1. Prerequisites: Node >= 22, pnpm 12, (optional) Docker Desktop running, (optional) Rust for the native addon.
2. `pnpm install` at the repo root.
3. Fast loop without Docker: `pnpm dev` — builds @remote-desk/protocol, then runs the server
   (tsx watch, http://localhost:8080/health) and the desktop app (ng serve on :4200 + Electron).
4. Second instance (e.g. teacher next to student): in another terminal
   `pnpm --filter @remote-desk/desktop dev:second` (separate userData via `--profile=second`).
5. With TURN: `docker compose -f infra/docker-compose.dev.yml up --build` (server on :8080, coturn on :3478).
   Do not run the tsx server at the same time (port 8080).
6. Verify: `curl http://localhost:8080/health` returns `{"status":"ok",...}`.
7. Stop only the processes you started.
