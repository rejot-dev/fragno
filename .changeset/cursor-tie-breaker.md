---
"@fragno-dev/db": patch
---

fix: cursor pagination no longer skips rows that tie on a non-unique index or hold nulls in it.
Queries ordered by such an index sort tied rows by their internal ID, which cursors now carry.
