---
"@fragno-dev/db": patch
---

feat!: hooks can call `this.defer(delayMs)` to run again later without counting an attempt, and the
Cloudflare Durable Object dispatcher keeps claiming hooks while long ones run. Migrate: custom
`DurableHooksProcessor` runs must return `attempts` and `nextDueAt`, and attempt observers must
handle the new `{ status: "deferred" }` outcome.
