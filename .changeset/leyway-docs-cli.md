---
"leyway": patch
"@leyway/client": patch
---

feat: `leyway docs` lists the pages of the Leyway docs and `leyway docs <page>` prints one as
markdown, in English or with `--lang nl` in Dutch, without signing in. The client reads them with
`listBackofficeDocs` and `fetchBackofficeDocsPage`.
