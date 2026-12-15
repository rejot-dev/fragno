---
"@fragno-dev/db": patch
---

fix: claiming a durable hook counts its attempt, so `attempts` is the number of attempts started. A
hook whose attempt never records an outcome, because it takes its runtime down, is claimed again as
stuck only until its attempts are used up; then it fails, with an `error` saying its previous
attempt did not finish. Before, such a hook was claimed again every stuck timeout, forever, at zero
attempts. A hook claimed again as stuck records the same `error` while it runs.
