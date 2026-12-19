---
name: native-build
description: Use to build and verify the RemoteDesk Rust native addon (packages/native) locally or diagnose why it does not load in Electron.
---

1. `pnpm --filter @remote-desk/native build:native` (release) or `build:native:debug`.
   This runs `napi build --platform` and generates index.js, index.d.ts and the .node binary.
2. Smoke test: `pnpm --filter @remote-desk/native test:native` (cargo test + test/smoke.cjs).
3. In the app: the student screen shows "Native module: vX · N display(s)"; if it says unavailable,
   the reason is printed next to it.
4. Electron loads the addon in the main process only (external in scripts/build-electron.mjs).
   If Electron's Node ABI ever mismatches, rebuild — napi addons are ABI-stable, so this is rare.
5. Error "os error 4551" / "An Application Control policy has blocked this file" = Windows Smart App Control
   blocking unsigned binaries. Do not try to bypass or disable it; tell the user and use CI artifacts.
