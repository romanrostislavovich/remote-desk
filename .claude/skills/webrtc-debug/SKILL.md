---
name: webrtc-debug
description: Use when a RemoteDesk connection fails, is slow, or video quality is poor — collects getStats, inspects ICE candidates and coturn logs, and reproduces in TURN-only mode.
---

1. Reproduce with both instances; note OSes, networks (same LAN? mobile? corporate?).
2. Collect `pc.getStats()` on both sides: selected candidate pair (types host/srflx/relay), RTT,
   framesPerSecond, frameWidth/Height, qualityLimitationReason, packetsLost, nackCount, bytesSent.
3. No relay candidates? Check TURN credentials expiry/clock skew, coturn logs
   (`docker compose -f infra/docker-compose.dev.yml logs coturn`), UDP ports open, realm/secret match.
4. Force relay: start either app with `--force-relay` — if this works but direct does not, it is a NAT issue (expected for some).
5. Poor text sharpness: check contentHint 'text', degradationPreference 'maintain-resolution',
   codec in use, qualityLimitationReason (bandwidth vs cpu).
6. Write findings (numbers, not impressions) into the PR or issue.
