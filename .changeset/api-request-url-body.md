---
"@fragno-dev/api-fragment": patch
---

feat: A request's body can be `{ type: "url", url, contentType }`: a file to upload, read from an
HTTP(S) URL that needs no credentials, such as a presigned storage URL. The bytes stream from that
URL to the provider with the length it states, and the connection's credentials go only to the
provider. It goes in a POST, PUT, or PATCH.
