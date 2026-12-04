---
"@fragno-dev/api-fragment": patch
---

feat: an API key connection can send its key in a top-level JSON body field; requests without a JSON
object body, including GET requests, fail before reaching the provider
