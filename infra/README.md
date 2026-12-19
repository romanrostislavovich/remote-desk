# infra

| File                         | Purpose                                |
| ---------------------------- | -------------------------------------- |
| `docker-compose.dev.yml`     | Local stack: signaling server + coturn |
| `coturn/turnserver.dev.conf` | coturn config for local development    |

Production files (`docker-compose.yml`, Caddy, hardened coturn) are added in phase 5
when the VPS and domain are ready (see `docs/05-hosting-and-infra.md`).

```bash
docker compose -f infra/docker-compose.dev.yml up --build
curl http://localhost:8080/health
```
