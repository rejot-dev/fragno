---
"@fragno-dev/api-fragment": patch
"@fragno-dev/mcp-fragment": patch
---

feat: `onConnectionReadinessChanged` and `onServerReadinessChanged` also fire when a write changes
the connection's or server's name or auth mode, so consumers that show readiness with them stay
current.
