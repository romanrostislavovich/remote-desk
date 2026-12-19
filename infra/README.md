# infra

| File                         | Purpose                                |
| ---------------------------- | -------------------------------------- |
| `docker-compose.dev.yml`     | Local stack: signaling server + coturn |
| `coturn/turnserver.dev.conf` | coturn config for local development    |

Production files (`docker-compose.yml`, Caddy, hardened coturn) are added in phase 5
when the VPS and domain are ready (see `docs/05-hosting-and-infra.md`).

Server settings (environment): `TEACHER_KEY` (required, 16+ characters), `HOST`, `PORT`, `LOG_LEVEL`,
`DB_PATH` (SQLite device registry, `/data/remote-desk.sqlite` in the image).

```bash
docker compose -f infra/docker-compose.dev.yml up --build
curl http://localhost:8080/health
```
