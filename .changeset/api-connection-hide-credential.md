---
"@fragno-dev/api-fragment": patch
---

fix: a request's result hides the connection's stored credential wherever the provider echoes it,
and requests carrying a credential report redirects instead of following them
