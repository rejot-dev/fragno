---
"@fragno-dev/upload": patch
---

fix: indexing a large text file no longer takes the runtime down. A file with more distinct terms
than `textIndex.maxTerms` (2,000 by default) is not indexed, and `/files/search` nominates it in a
last pass, which runs only when such files exist, so hydration scans it. One index run deletes at
most `maxTerms` + 1 term rows and writes at most `maxTerms`, deletes a larger index left from before
over several runs, writes only the terms an edit changes, and retries when another run for the same
file wrote first. With indexing disabled, a write queues no index hook, which would read the file's
content back. Search candidates, and the `SearchFileCandidate` type, no longer carry `positions`; to
migrate, stop reading them.
