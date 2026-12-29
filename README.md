# RemoteDesk

Open-source remote control for one-to-one programming lessons: the teacher sees the student's screen and helps with the
mouse, keyboard and files. Every session needs a one-time password and the student's consent.

**[Download](https://github.com/romanrostislavovich/remote-desk/releases)** · Install:
[English](docs/install/en.md) · [Русский](docs/install/ru.md) · [Українська](docs/install/uk.md) ·
[Code signing policy](docs/code-signing-policy.md) · [Privacy policy](docs/privacy.md)

> Never let in anyone you do not know: banks and "technical support" do not ask you to install this program.

---

## What it is

RemoteDesk is an open alternative to TeamViewer and AnyDesk, made for **one-to-one programming lessons**. The teacher
connects to the student's computer with its ID and a one-time password, sees the screen and helps with the mouse,
keyboard and files. For sound and camera use Zoom, Meet, Discord or a similar program.

There is **one app and one installer for everybody**. It opens in the student mode; the teacher turns on the teacher mode
once in the settings. It runs on Windows 10/11 and macOS (Apple Silicon), in English, Russian and Ukrainian.

> **Status:** the preview version 0.3.0 is out, manual testing is in progress. The app is not signed yet, so Windows and
> macOS show a warning. There is no shared public server: each teacher deploys their own
> ([how to do it](#deploying-the-server)). The steps were checked on Ubuntu 26.04.

## Features

- **Screen**: live view, switching between monitors, a choice of picture quality, connection statistics.
- **Control**: mouse and keyboard, system shortcuts in full screen, Cmd ↔ Ctrl swapped between a Mac and a PC.
- **Pointer**: a dot and fading lines over the student's screen.
- **Files and folders**: two panels, copying in both directions, deletion only to the recycle bin.
- **Shared clipboard**: text, and images up to 10 MB.
- **Installing programs on Windows**: a restart with administrator rights, or the RemoteDesk service, with which the
  teacher answers UAC prompts. The student installs the service when it is needed.
- **Address book** for the teacher: names, notes, who is online.
- **Session recovery** after a loss of the connection of up to 2 minutes, together with file transfers.

**Safety of the student.** Every session needs a new password and the student's consent: "Allow control" or "View only".
Nobody can connect without the student. A frame and a banner are visible during the session, and the "Disconnect" button
or `Ctrl+Alt+Shift+Q` ends it at once. More in [security](docs/06-security-and-privacy.md).

**Left out on purpose:** sound, chat, recording, several students at once, access without the student, Linux.

## What is inside

| Part                                     | What it does                                                |
| ---------------------------------------- | ----------------------------------------------------------- |
| [`apps/desktop`](apps/desktop)           | The app for the student and the teacher: Electron + Angular |
| [`apps/server`](apps/server)             | The server that connects them: Fastify, WebSocket, SQLite   |
| [`packages/protocol`](packages/protocol) | The shared message protocol (zod)                           |
| [`packages/native`](packages/native)     | Mouse, keyboard and monitors: Rust, napi-rs                 |
| [`packages/i18n`](packages/i18n)         | Interface texts: EN, RU, UK                                 |
| [`native/service`](native/service)       | The Windows service for UAC prompts: Rust                   |
| [`infra`](infra)                         | Deployment: Docker Compose, Caddy (TLS), coturn (TURN)      |

The screen, input and files go over WebRTC, directly between the computers when possible. When it is not, the encrypted
traffic goes through TURN on your server.

## How to use it

1. The teacher [deploys the server](#deploying-the-server).
2. Both download the app from the [releases page](https://github.com/romanrostislavovich/remote-desk/releases) and enter
   a name and the address `wss://<domain>` in "Connection settings".
3. There the teacher also presses "I am a teacher" and enters the key of the server (`TEACHER_KEY`).
4. The student tells the ID and the one-time password, then allows the connection.

## Deploying the server

You need a Linux VPS with a public IPv4 (1–2 vCPU and 1–2 GB of memory are enough), Docker with the compose plugin, and a
domain with an A record that points to this server.

1. Open the ports in the firewall of the server **and** in the panel of the hosting provider: `80/tcp`, `443/tcp`,
   `3478/tcp`, `3478/udp`, `49160-49400/udp`.
2. Get the code and create the settings file:
   ```bash
   git clone https://github.com/romanrostislavovich/remote-desk.git && cd remote-desk/infra
   cp .env.example .env && chmod 600 .env && nano .env
   ```
3. Fill in `.env`. The two keys must differ; make each with `openssl rand -hex 32`:

   | Variable      | Value                                                        |
   | ------------- | ------------------------------------------------------------ |
   | `DOMAIN`      | The domain of the server, for example `remote.example.com`   |
   | `PUBLIC_IP`   | The public IPv4 of the server: `curl -4 https://ifconfig.me` |
   | `TEACHER_KEY` | The key of the teacher. Do not give it to students           |
   | `TURN_SECRET` | Shared by the server and coturn. Not entered anywhere else   |

4. Start and check. Caddy gets the TLS certificate on its own. If the server has 1 GB of memory, first add a swap file,
   for example 2 GB, so that there is enough for the build.
   ```bash
   docker compose up -d --build
   curl https://<domain>/health
   ```

**Update** outside of lessons, because it ends the current session: `git pull && docker compose up -d --build`. The server
and the apps must be compatible: if an app says that its version does not fit the server, update both.

Checking TURN, the backup and running behind another reverse proxy are described in [infra/README.md](infra/README.md).

## Development

You need Node.js 22.13 or newer and pnpm. On one computer (the server listens on localhost only, the teacher key is
`dev-teacher-key-local-only`):

```bash
pnpm install
pnpm dev                                        # server + the first instance (student)
pnpm --filter @remote-desk/desktop dev:second   # the second instance: Connection settings → I am a teacher
```

On two computers in one network, start the server with your own key and enter the address `ws://<server IP>:8080` in both
apps. Port 8080 must be open in the firewall.

```powershell
$env:HOST='0.0.0.0'; $env:TEACHER_KEY='<your own key, 16+ characters>'; pnpm dev
```

Checks: `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm i18n:check`, and after `pnpm build` also
`pnpm --filter @remote-desk/desktop test:e2e`.

Control needs the native Rust module. Without Rust use a ready build from CI:
[docs/10-manual-testing.md](docs/10-manual-testing.md).

## Documentation

| #   | Document                                          | About                                                                 |
| --- | ------------------------------------------------- | --------------------------------------------------------------------- |
| 01  | [Vision and scope](docs/01-vision-and-scope.md)   | Goals, roles, MVP, out of scope                                       |
| 02  | [Architecture](docs/02-architecture.md)           | Components, flows, monitors, input, files, clipboard, UAC, macOS      |
| 03  | [Tech stack](docs/03-tech-stack.md)               | Electron + Angular + Rust + Fastify, monorepo                         |
| 04  | [Protocol](docs/04-protocol.md)                   | Signaling and data channel messages                                   |
| 05  | [Hosting](docs/05-hosting-and-infra.md)           | VPS, coturn, traffic, distribution                                    |
| 06  | [Security](docs/06-security-and-privacy.md)       | Threats, consent of the student, checklist                            |
| 07  | [Roadmap](docs/07-roadmap.md)                     | Phases 0–9, risks                                                     |
| 08  | [Skills and agents](docs/08-skills-and-agents.md) | `.claude/agents` and `.claude/skills`                                 |
| 09  | [Open questions](docs/09-open-questions.md)       | What to decide before the implementation                              |
| 10  | [Manual testing](docs/10-manual-testing.md)       | The student in a VM, checklists for Windows and macOS                 |
| —   | [Brand](docs/design/brand.md)                     | Logo, palette, session indicator                                      |
| ADR | [Decisions](docs/adr/)                            | 0001 stack · 0002 administrator rights on Windows · 0003 code signing |

## License

[MIT](LICENSE)
