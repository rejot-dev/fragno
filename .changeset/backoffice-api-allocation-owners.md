---
"@fragno-dev/backoffice-api": patch
---

feat: `BackofficeAllocation` holds each owner's labels under its own key: `app:<appId>` for an
installed app and `backoffice` for Backoffice, which labels each workflow run with its file; `{}` is
unallocated. To migrate, read an app's paths as `allocation[`app:${appId}`]` instead of checking
`kind === "app"`; `storedBackofficeAllocationSchema` reads the previous shape as the new one.
