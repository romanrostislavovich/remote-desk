---
name: deploy-server
description: Use to deploy the RemoteDesk server and coturn to the VPS. Always confirm with the user before touching the server.
---

1. Confirm with the user: target host, what changes, maintenance window (avoid lesson time).
2. Follow `infra/README.md`: ports, `.env` (never print or commit its secrets).
3. On the VPS in `infra/`: note the current commit, `git pull && docker compose up -d --build`.
4. Check: `curl https://<domain>/health`, container logs without errors, coturn listening on 3478.
5. Smoke test: student + teacher instances connect via the public server; one session with `--force-relay`.
6. If anything fails: check out the previous commit, rebuild and report.
