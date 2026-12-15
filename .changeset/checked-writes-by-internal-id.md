---
"@fragno-dev/db": patch
---

fix: a checked update, delete, bulk delete or `check` finds its row by internal ID when the
`FragnoId` carries one, as every ID read from the database does. A row deleted and replaced under
the same external ID could reach the version a writer had read, and a checked write then changed the
replacement; now it conflicts.
