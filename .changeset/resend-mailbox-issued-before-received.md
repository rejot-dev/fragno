---
"@fragno-dev/resend-fragment": patch
---

fix!: deliver received email to a mailbox only when its address was issued before Resend received
it, so a late webhook cannot hand earlier email to an address's new owner; `findMailbox` now takes
`{ address, receivedAt }`.
