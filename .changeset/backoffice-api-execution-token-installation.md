---
"@leyway/api": patch
---

feat: `@leyway/api/v0/apps` exports `backofficeExecutionTokenInstallationSchema`, the installation
an app's execution credential is bound to, which the execution-token exchange now returns as
`installation`, so an app checks the activation and linked account against its claim before using
the credential.
