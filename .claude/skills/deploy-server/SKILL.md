---
name: deploy-server
description: Use to deploy the RemoteDesk server and coturn to the VPS. Always confirm with the user before touching the server.
---

1. Confirm with the user: target host, what changes, maintenance window (avoid lesson time).
2. Build and push the server image (CI or `docker build -f apps/server/Dockerfile .`).
3. On the VPS: `docker compose pull && docker compose up -d` in the deployment dir.
4. Check: `curl https://<domain>/health`, container logs without errors, coturn listening on 3478/5349.
5. Smoke test: student + teacher instances connect via the public server; one session in TURN-only mode.
6. If anything fails: roll back to the previous image tag and report.
