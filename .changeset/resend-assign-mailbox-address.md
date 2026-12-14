---
"@fragno-dev/resend-fragment": patch
---

feat!: replace `replaceMailboxAddress` with `assignMailboxAddress`, which also opens a mailbox at
the address for an owner without one; its result is `assigned`, `taken`, or `invalid`, with no
`not-found`.
