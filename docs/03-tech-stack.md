# 03. Tech stack

> Rationale: [ADR-0001](adr/0001-stack.md). Code, comments and commits are in **English**.

## The stack

| Layer | Technology |
|------|-----------|
| Desktop shell | **Electron** (latest stable) + TypeScript |
| UI | **Angular** (latest stable): standalone components, signals, zoneless if stable |
| UI kit | **Angular Material** (+ CDK) |
| i18n | **Transloco**: switches the language without a rebuild; `en` (default), `ru`, `uk` |
| Renderer build | Angular CLI (esbuild/Vite builder) |
| Main/preload build | esbuild / tsup |
| Native input | **Rust + napi-rs** (`packages/native`): Windows `SendInput` (crate `windows`), macOS CGEvent |
| Windows service (stage 2) | **Rust** (crates `windows`, `windows-service`) |
| Screen capture | `getDisplayMedia()` in the renderer; the main process chooses and allows the source (`setDisplayMediaRequestHandler` + `desktopCapturer`); in stage 2 a Rust helper for the Secure Desktop |
| Transport | WebRTC (built into Chromium) |
| Server | **Node.js LTS + Fastify + ws** + TypeScript |
| Protocol validation | **zod** (shared package `packages/protocol`) |
| Server database | **SQLite** through the built-in `node:sqlite` (Node ≥ 22.13): only the device registry. No native npm modules, which Smart App Control blocks |
| TURN | **coturn** (our own) |
| Reverse proxy / TLS | Caddy |
| Packaging | electron-builder: Windows NSIS (x64, arm64 optional), macOS dmg (ad-hoc) |
| Auto-update | electron-updater + GitHub Releases (Windows only, see ADR-0003) |
| Windows signing | SignPath Foundation (free for OSS), see [ADR-0003](adr/0003-code-signing.md) |
| Monorepo | pnpm 12 workspaces (+ Turborepo if the build gets slow). Allowed install scripts: `allowBuilds` in `pnpm-workspace.yaml` |
| TypeScript | **6.0.x**: Angular 22 and typescript-eslint do not support TS 7 yet |
| Tests | Vitest (TS), `cargo test` (Rust), Playwright for Electron (UI e2e) |
| Lint | ESLint (angular-eslint) + Prettier, `clippy` + `rustfmt` |
| CI | GitHub Actions: lint/test, Windows + macOS builds, signing, release |

### Why Rust for input and not robotjs/nut.js

- The Windows service will be in Rust anyway (stage 2), so all native code is in one language.
- Full control over scan codes, DPI, `KEYEVENTF_UNICODE` and multi-monitor coordinates.
- Ready prebuilt binaries through napi-rs and CI, without node-gyp on the user's side.
- The existing JS modules are either abandoned (robotjs) or have become paid (nut.js prebuilt).

### Angular inside Electron: notes

- The renderer is an ordinary Angular app. It reaches the OS only through a **typed preload API**
  (`window.remoteDesk.*`), without `nodeIntegration`.
- WebRTC runs in the renderer. Capture, input, files, clipboard and tray are in the main process. They talk over IPC.
- One Angular project with two "shells" (routes `student/*`, `teacher/*`).

## Monorepo

```
remote-desk/
├── apps/
│   ├── desktop/
│   │   ├── main/             # Electron main: windows, tray, IPC, capture sources, files, clipboard
│   │   ├── preload/          # typed contextBridge API
│   │   └── renderer/         # Angular app (student & teacher modes)
│   └── server/               # Fastify + ws signaling, SQLite device registry, TURN creds
├── packages/
│   ├── protocol/             # zod schemas + TS types (signaling & data channels), PROTOCOL_VERSION
│   ├── webrtc-core/          # peer connection wrapper, channels, file transfer engine (framework-agnostic TS)
│   ├── native/               # Rust napi-rs addon: input injection, display info, elevation helpers
│   └── i18n/                 # translation files en/ru/uk (+ key check script)
├── native/
│   └── service/              # (phase 2) Rust Windows service + secure-desktop helper
├── infra/
│   ├── docker-compose.yml    # server + coturn + caddy
│   ├── docker-compose.dev.yml
│   ├── coturn/turnserver.conf
│   └── caddy/Caddyfile
├── docs/
│   └── adr/
├── .claude/
│   ├── agents/
│   └── skills/
├── LICENSE                   # MIT
└── CLAUDE.md
```

## Testing

- Unit: the protocol (round trip), mapping of coordinates and keys, the file engine (chunking, folder manifest, path sanitizing).
- Rust: keycode tables, conversion of coordinates.
- Integration: the server + two headless WebRTC clients (`@roamhq/wrtc`), signaling scenarios.
- E2E: Playwright for Electron, two instances of the app (student/teacher) on one machine.
- Network: TURN-only mode (`iceTransportPolicy: 'relay'`), emulated losses (clumsy on Windows).
- Manual checklists on real machines: Windows 10, Windows 11, macOS. Several monitors, different DPI, UAC.
