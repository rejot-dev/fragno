---
"@fragno-dev/upload": patch
---

feat!: file keys are paths of at most 1,024 bytes and 64 segments, and no write may put a file below
another (`FILE_PARENT_IS_FILE`) or where files sit below its key (`FILE_HAS_CHILDREN`). To migrate,
name the upload's `fileKey` in each `POST /files/commit-prepared` write entry and as `?key=` on
`PUT /uploads/:uploadId/content`, and call `validateFileKey` without options.
