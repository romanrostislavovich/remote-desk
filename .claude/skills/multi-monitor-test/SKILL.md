---
name: multi-monitor-test
description: Use to verify RemoteDesk multi-monitor behaviour — screen list, switching, coordinates and DPI — before merging display-related changes.
---

Checklist (record results in the PR):

- [ ] 1 monitor: list has one entry marked primary.
- [ ] 2 monitors side by side, secondary on the LEFT (negative x) — clicks land exactly where expected.
- [ ] Secondary ABOVE the primary (negative y).
- [ ] Mixed DPI: 100% + 150% (and 125%/200% if available) — click precision at all four corners.
- [ ] Switch monitor during a session — no reconnect, video switches < 1 s (replaceTrack).
- [ ] Unplug the currently viewed monitor — teacher gets an updated list and falls back to primary.
- [ ] Change resolution/scaling during a session — list updates, coordinates still correct.
- [ ] macOS (if available): Retina + external non-Retina display.
