---
"@fragno-dev/backoffice-api": patch
---

feat: add `billing.allocations.branch`, which reads a node's children in `children.periods`, which
may be fewer of the months the node is read in, such as only the latest of a history. Its children,
the others, and the node's own cost are reported in those months only, the own cost in a top-level
`own`. `billing.allocations.node` is deprecated: to move, call `billing.allocations.branch` with
`children.periods` in place of `children.rankedBy`, and read `own` instead of `periods[i].own`.
