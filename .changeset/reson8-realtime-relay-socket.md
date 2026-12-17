---
"@fragno-dev/reson8-fragment": minor
---

feat!: the client's `openRealtimeSocket` streams realtime sessions through a relay that holds the
credentials, instead of to Reson8 with a token, and the prerecorded route accepts `model`. Stores
created directly take `openSocket` in place of `ensureToken` and `realtimeBaseUrl`; pass
`openReson8RealtimeSocketWithToken({ ensureToken, realtimeBaseUrl })` for the previous behavior.
