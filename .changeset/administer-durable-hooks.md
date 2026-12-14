---
"@fragno-dev/db": patch
---

feat: `hookService.failHook` stops a pending or processing durable hook for good, with a reason, and
`hookService.getHooksByStatusPage` pages through one status, most recently attempted first. Hook
pages (`getHooksByNamespacePage`, `getHooksByStatusPage`) now leave out each hook's payload, which
can be large; to migrate, read a hook's payload with `getHookById`.
