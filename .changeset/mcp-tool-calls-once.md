---
"@fragno-dev/mcp-fragment": patch
---

fix: run each tool call once and report each server change once when calls or refreshes overlap; a
tool call that finds the server changed queues a refresh instead of writing the cache itself.
