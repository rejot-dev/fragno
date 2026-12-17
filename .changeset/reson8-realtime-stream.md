---
"@leyway/api": minor
---

feat!: Backoffice relays and records Reson8 realtime transcription. `reson8.realtime.token` is
replaced by `reson8.realtime.ticket`, which opens the new `reson8.realtime.stream` WebSocket.
Transcription is recorded at Reson8's price in euros (`BACKOFFICE_TRANSCRIPTION_METERS`), and
`BillingAiCost` gains `transcription`, its audio and cost, apart from the nano-USD total.
