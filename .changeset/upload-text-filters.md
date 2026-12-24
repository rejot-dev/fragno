---
"@fragno-dev/upload": patch
---

feat!: text search finds keywords inside words, and indexing a file is one row write at any size.
Each text file's document holds a Bloom filter of its trigrams and sampled 5-grams, at most 192 KB,
instead of a row per term, and no file is left unindexed: `Conn` finds `createConnection`, and part
of a hex ID finds the log that holds it. Upgrading drops the `file_text_term` table. Search scans
each document until its filter is built; every index run also requests the next document without a
current filter, and the new `requestStaleTextFilters()` service starts that without a write, so call
it when the fragment starts.

To migrate:

- `/files/search` pages by key through small and large filters together. Its cursor is
  `{ afterKey }`; it takes `options`, for `caseSensitive`, and no longer `maxCandidateFiles`.
  Candidates are `{ key, byteLength }`, and the response has no `candidateFiles` or `excludedTerms`.
- `/files/search/hydrate` no longer takes `excludedTerms`.
- `TextIndexOptions` has only `enabled`: `minTermLength`, `maxTermLength`, `maxTerms`, and the
  `BuiltTextIndex` type are gone.
