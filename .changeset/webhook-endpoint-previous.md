---
"@fragno-dev/api-fragment": patch
---

feat: `onWebhookEndpointChanged` updates carry `previous`, the endpoint before the write, in place
of `previousStatus`. To migrate, read `previous.status` where you read `previousStatus`.
