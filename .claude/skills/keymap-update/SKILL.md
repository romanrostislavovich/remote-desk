---
name: keymap-update
description: Use when changing how KeyboardEvent.code values map to native key codes (Windows scan codes/VK, macOS CGKeyCode) in RemoteDesk.
---

1. Tables live in packages/native/src (platform-independent module) keyed by KeyboardEvent.code.
2. Windows: use scan codes (set 1) + extended flag (E0) — layout-independent; VK only where no scan code exists.
3. macOS: CGKeyCode (kVK_* values).
4. Keep both tables covering the same set of codes; the coverage test must list any intentional gaps.
5. Remember modifier mapping (Cmd↔Ctrl "auto" mode) is applied before the table lookup, not inside it.
6. Run `cargo test` in packages/native (or rely on CI if Smart App Control blocks local builds).
