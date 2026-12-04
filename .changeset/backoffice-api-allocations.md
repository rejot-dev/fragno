---
"@fragno-dev/backoffice-api": patch
---

feat: installed apps allocate their requests' work to their own customers and tasks with the
`leyway-allocation` header (`client.allocate({ paths })`), and read what it cost with
`billing.allocations.node` under the new `billing.read` permission. Automation events carry an
`allocation`; events stored without one read as unallocated.
