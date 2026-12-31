---
"@leyway/api": patch
---

feat!: remove `integrations.backfillConnectionEvents`, as every integration reports its connections'
state itself. Migrate: drop calls to it.
