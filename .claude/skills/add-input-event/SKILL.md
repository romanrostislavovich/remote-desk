---
name: add-input-event
description: Use when adding a new kind of remote input event (mouse, keyboard, special keys like Ctrl+Alt+Del) to RemoteDesk, end to end.
---

1. Protocol: add the event to the input schemas (skill protocol-change). Pointer moves go on
   `input-pointer` (unreliable); everything else on `input-keys` (reliable).
2. Teacher (renderer): capture the DOM event over the viewer, preventDefault where needed, normalize, send.
   Make sure `release-all` still covers any new pressed state.
3. Native (packages/native): implement for Windows and macOS with identical signatures;
   pure mapping logic in a platform-independent module with unit tests.
4. Student (main/input-controller.ts): track any new pressed state for release-all. Route the event from the data channel to the addon — only while the session is authorized
   and not in view-only mode.
5. Tests: unit (mapping), protocol round-trip; manual check on Windows (and macOS via a tester) noted in the PR.
