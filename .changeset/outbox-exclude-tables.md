---
"@fragno-dev/db": patch
---

feat: `outbox.tables` also takes `{ exclude: [...] }`, recording every table but the excluded ones,
so server-only bookkeeping stays out of what clients download without listing every other table.
