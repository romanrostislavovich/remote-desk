---
name: protocol-change
description: Use when adding or changing any signaling or data-channel message in RemoteDesk.
---

1. Edit or add the zod schema in packages/protocol/src/<area>.ts; export it from src/index.ts.
   Add it to the right union (ClientMessageSchema / ServerMessageSchema / data-channel unions).
2. Update docs/04-protocol.md (table + example).
3. Update handlers: apps/server (signaling), apps/desktop/main (student side), apps/desktop/renderer (teacher side).
4. Add a round-trip parse test in packages/protocol/test (valid message + at least one invalid case).
5. Breaking change → bump PROTOCOL_VERSION in src/version.ts and note it in the PR description.
6. Run `pnpm --filter @remote-desk/protocol build && pnpm typecheck && pnpm test`.
   Note: zod 4 applies `.default()` even inside `.partial()` — do not use defaults in patch/update schemas.
