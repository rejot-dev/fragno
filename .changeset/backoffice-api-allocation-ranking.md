---
"@fragno-dev/backoffice-api": patch
---

feat: `billing.allocations.node` ranks children by their cost summed over `children.rankedBy`, which
is now a list of distinct periods read: pass `[month]` where you passed `month`.
