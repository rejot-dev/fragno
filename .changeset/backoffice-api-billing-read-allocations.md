---
"@fragno-dev/backoffice-api": patch
---

feat: `billing.allocations.node` now requires `billing.readAllocations`. `billing.read` is its
deprecated name: a grant of it still satisfies `billing.readAllocations`, so request the new name
when you next register.
