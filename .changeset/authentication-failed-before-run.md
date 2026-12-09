---
"@fragno-dev/backoffice-api": patch
---

fix: document that `authentication_failed` is answered before an operation runs, including for a
credential whose app installation was uninstalled or installed again since, so a client may renew
the credential and send the call again.
