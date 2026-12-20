# infra

| File                         | Purpose                                                  |
| ---------------------------- | -------------------------------------------------------- |
| `docker-compose.dev.yml`     | Local stack: signaling server + coturn                   |
| `docker-compose.yml`         | Production: Caddy (TLS), signaling server, coturn        |
| `.env.example`               | Settings of the production stack                         |
| `caddy/Caddyfile`            | `wss://<domain>/ws` → server, automatic certificates     |
| `coturn/turnserver.conf`     | coturn in production: limited relay, no private networks |
| `coturn/turnserver.dev.conf` | coturn for local development                             |
| `check-turn.sh`              | Checks coturn with credentials issued by our server (CI) |

## Server settings (environment)

| Variable                    | Meaning                                                                         |
| --------------------------- | ------------------------------------------------------------------------------- |
| `TEACHER_KEY`               | Required, 16+ characters                                                        |
| `TURN_URLS`                 | `stun:`/`turn:` addresses, comma separated. Empty: direct connections only      |
| `TURN_SECRET`               | Required with `TURN_URLS`, 16+ characters, the same as in coturn                |
| `TRUST_PROXY`               | `true` behind a reverse proxy: limits use `X-Forwarded-For`. Never without one! |
| `DB_PATH`                   | SQLite device registry, `/data/remote-desk.sqlite` in the image                 |
| `HOST`, `PORT`, `LOG_LEVEL` | `0.0.0.0`, `8080`, `info`                                                       |

## Local

```bash
docker compose -f infra/docker-compose.dev.yml up --build
curl http://localhost:8080/health
```

## Production

Needs a VPS with a public IPv4, Docker with the compose plugin, and a domain that points to it.

1. Open the ports in the firewall of the server **and** of the hosting provider:
   `80/tcp`, `443/tcp`, `3478/tcp`, `3478/udp`, `49160-49400/udp`.
2. Get the code and fill in the settings:
   ```bash
   git clone https://github.com/romanrostislavovich/remote-desk.git && cd remote-desk/infra
   cp .env.example .env && chmod 600 .env && nano .env
   ```
3. Start and check:
   ```bash
   docker compose up -d --build
   curl https://<domain>/health
   docker compose logs coturn
   ```
4. In both apps set the server to `wss://<domain>`; the teacher also enters `TEACHER_KEY`.
5. Check the relay: start the teacher app with `--force-relay` and connect. It works only through TURN.

Update: `git pull && docker compose up -d --build`. Do it outside of lessons: it ends the current session.

Backup: the only data is the device registry in the `server-data` volume. Without it every student app
registers again with the same ID, unless somebody else has taken it.

If ports 80/443 are already used by another reverse proxy, remove the `caddy` service, publish the
server on `127.0.0.1:8080` and forward the domain there, including WebSocket upgrades. The proxy must
set `X-Forwarded-For` itself.
