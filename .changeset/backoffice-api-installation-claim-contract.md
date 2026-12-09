---
"@leyway/api": patch
---

feat: `@leyway/api/v0/apps` exports the installation claim's request, result, and error schemas
(`backofficeAppInstallationClaimRequestSchema`, `…ResultSchema`, `…ErrorSchema`), so apps parse
`POST /api/backoffice/app-installations/claim` with the published contract.
