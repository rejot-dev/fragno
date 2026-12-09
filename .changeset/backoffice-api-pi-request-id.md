---
"@fragno-dev/backoffice-api": patch
---

fix: `pi.prompt.submit`, `pi.prompt.get`, and subagent reads refuse a request ID with NUL or a lone
UTF-16 surrogate, which Pi cannot store; `piRequestIdSchema` validates one.
