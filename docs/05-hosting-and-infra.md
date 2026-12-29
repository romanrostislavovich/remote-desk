# 05. Hosting and infrastructure

## Is hosting needed? Yes, a minimal one.

1. **Signaling**: the student and the teacher are behind different NATs and do not know each other's addresses.
2. **TURN**: in about 10–20% of cases direct P2P is impossible. The students are all over the world, so the relay will be needed regularly.
3. **Device registry**: so that a Device ID is permanent and cannot be taken by somebody else.

Without a server the app works only inside one local network.

## Configuration

The server was deployed on 2026-12-29 on its own VPS (1 vCPU, 1 GB of memory, 2 GB of swap). Requirements:
- 1–2 vCPU, 1–2 GB RAM (the server is light: SQLite, no Postgres).
- **A public IPv4**, a generous traffic limit (TURN), a link of ≥ 100 Mbit/s.
- Region: the students are all over the world, so the centre of Europe is best (good connectivity).
  A second coturn in another region can be added later.
- Domain + TLS (Caddy, Let's Encrypt). **WSS is required.**
- Ports: 80/tcp and 443/tcp (certificate, HTTPS/WSS), 3478/udp+tcp (STUN/TURN), 49160–49400/udp (relay).
  TURN over TLS (5349/tcp) is not set up yet: it is needed only in networks that allow nothing but TLS, and it requires
  passing Caddy's certificate to coturn. We will add it if such a student appears.
- Docker compose: `server` (Fastify + SQLite volume), `coturn` (network_mode: host), `caddy`.

**Ready to deploy:** `infra/docker-compose.yml`, step-by-step instructions in [infra/README.md](../infra/README.md).

If the VPS is already used for something else, Caddy has to be built into the existing reverse proxy, and coturn needs
free UDP ports. This is checked during the deployment.

## TURN traffic

- The screen stream: ~1–4 Mbit/s.
- 1 hour of relay ≈ 0.5–2 GB of server traffic.
- 100 hours of lessons a month with 20% relay ≈ 10–40 GB a month.
- Large files sent through the relay go through the VPS too. Keep it in mind when choosing a plan.

## Configuration for development (without a VPS)

- `docker-compose.dev.yml`: server + coturn locally.
- Two instances of the app on one machine (`--user-data-dir`), or two machines in one network.
- For tests over the internet without a VPS: a temporary tunnel (for example, cloudflared) for signaling.
  TURN does not work through a tunnel; checking it over the internet needs a VPS.
- Without a VPS, TURN is checked like this: the e2e runs a session through a test TURN server
  (`apps/desktop/e2e/turn-server.mjs`), and CI starts a real coturn with the production configuration and credentials
  issued by our server (`infra/check-turn.sh`).
- The app flag `--force-relay` forbids a direct connection: the session goes through TURN or not at all.

## Distribution of the app

See [ADR-0003](adr/0003-code-signing.md).

| OS | Format | Signature | Updates |
|----|--------|---------|------------|
| Windows | NSIS installer (`RemoteDesk-Setup-x.y.z.exe`), into Program Files | None yet; the plan is SignPath Foundation (free for OSS) | With a button in the app: electron-updater, GitHub Releases |
| macOS | dmg (arm64) | ad-hoc (no Apple Developer) | By hand: download the new version. The app shows a "new version available" notice |

Releases are published in the **GitHub Releases** of the public repository. A tag `vX.Y.Z` starts `release.yml`: the same
checks as in CI, then a draft release. A person publishes it.

## Monitoring (minimum)

- `/health` + an external uptime monitor (free).
- Container logs with rotation.
- Backup of SQLite (the file is small; cron + a copy in external storage).
