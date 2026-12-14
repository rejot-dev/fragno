---
"@leyway/api": patch
---

feat: `events.list` takes `ofType: { source, eventType }` to list only one source's events of one
type, newest first, such as `{ source: "feedback", eventType: "feedback.reported" }`. Its cursors
continue the listing they came from.
