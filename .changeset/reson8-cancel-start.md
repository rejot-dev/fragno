---
"@fragno-dev/reson8-fragment": patch
---

fix: a realtime transcriber stopped or disconnected while its microphone starts, or while its
socket's URL resolves, releases the microphone and opens no socket.
