# @fragno-dev/tanstack-db-adapter

## 0.1.2

### Patch Changes

- Updated dependencies [d041ec7]
- Updated dependencies [717d32f]
  - @fragno-dev/db@0.5.2
  - @fragno-dev/test@2.0.5

## 0.1.1

### Patch Changes

- Updated dependencies [e2d915a]
- Updated dependencies [1fc5866]
- Updated dependencies [d8f7f88]
- Updated dependencies [7cf9c08]
- Updated dependencies [8187bcf]
- Updated dependencies [73f9e4c]
- Updated dependencies [132f524]
- Updated dependencies [2b0682d]
  - @fragno-dev/db@0.5.1
  - @fragno-dev/test@2.0.4

## 0.1.0

### Minor Changes

- 187d67e: feat: replace bare outbox streaming with protocol-1 frames and migrate built-in
  consumers.

### Patch Changes

- 2797663: perf: use fixed 50-entry, versionstamp-aligned outbox catch-up pages, bound stream
  snapshot retention, and align Lofi with the canonical outbox page size.
- 3845784: feat: add outbox streaming and offline recovery for persisted TanStack DB collections.
- addfba6: fix browser persistence startup diagnostics for stalled OPFS initialization
- b67b718: fix: give each outbox coordinator its own table and internal collection IDs, so React
  live queries can switch between coordinators for different sources. Existing local databases catch
  up again from the beginning.
- 2ab64f4: feat: export SQL naming from `@fragno-dev/db/naming` without `node:crypto`, and the
  `/_internal` description call from `@fragno-dev/db/outbox`. fix: derive `/_internal` URLs
  correctly from a base URL without a path.
- 4d314a9: perf: Enable eager TanStack DB auto-indexing with BTreeIndex by default.
- e846ab8: fix: keep synchronizing after five idle minutes; the coordinator's internal collection
  was garbage collected while unsubscribed, which stopped every collection from receiving changes.
- 85be413: fix: Resolve default outbox targets through Fragno's sanitized physical database
  namespace.
- 2f540aa: fix stalled outbox startup by surfacing timed-out persistence and collection registration
- f51af39: feat: Require TanStack DB 0.15 and SQLite persistence 0.2.36, and wait for each table
  commit to become visible during outbox delivery so failed commits fail the coordinator.
- 6be76b7: feat: Add a typed factory for creating Fragno-backed TanStack DB collections.
- 93bc657: fix: verify resumed outbox checkpoints without replaying old entries.
- Updated dependencies [0d4cbe8]
- Updated dependencies [2797663]
- Updated dependencies [fcecfed]
- Updated dependencies [d2da73f]
- Updated dependencies [cff3b99]
- Updated dependencies [fcd0179]
- Updated dependencies [4db850e]
- Updated dependencies [766f977]
- Updated dependencies [27b7db5]
- Updated dependencies [9419f78]
- Updated dependencies [73e14d7]
- Updated dependencies [a8010b8]
- Updated dependencies [26a21e3]
- Updated dependencies [eb6ea3e]
- Updated dependencies [71b0233]
- Updated dependencies [0186a7a]
- Updated dependencies [4fd5010]
- Updated dependencies [2ab64f4]
- Updated dependencies [3f9d1bb]
- Updated dependencies [867bc9d]
- Updated dependencies [8b651fe]
- Updated dependencies [b79e697]
- Updated dependencies [c1314be]
- Updated dependencies [767c934]
- Updated dependencies [b854e42]
- Updated dependencies [c13b6c7]
- Updated dependencies [e6d80bb]
- Updated dependencies [d9a5ffe]
- Updated dependencies [a15bcc2]
- Updated dependencies [719ac3b]
- Updated dependencies [d1b4bd9]
- Updated dependencies [83bea0b]
- Updated dependencies [9a01df4]
- Updated dependencies [d92f4ce]
- Updated dependencies [1d2125e]
- Updated dependencies [fc794d7]
- Updated dependencies [0cf8414]
- Updated dependencies [fe0e92d]
- Updated dependencies [20324e7]
- Updated dependencies [6b028b6]
- Updated dependencies [c1255e4]
- Updated dependencies [318921d]
- Updated dependencies [92adef0]
- Updated dependencies [7e2d989]
- Updated dependencies [d62cc57]
- Updated dependencies [8c1069d]
- Updated dependencies [ae415ff]
- Updated dependencies [204bbb7]
- Updated dependencies [8a60280]
- Updated dependencies [2b8f4b7]
- Updated dependencies [a7bf719]
- Updated dependencies [9ea7170]
- Updated dependencies [187d67e]
- Updated dependencies [aff91d1]
- Updated dependencies [03d5a5c]
- Updated dependencies [a28094e]
- Updated dependencies [75dc7ea]
- Updated dependencies [b4fc242]
- Updated dependencies [385361f]
- Updated dependencies [033a643]
- Updated dependencies [c41c1e2]
- Updated dependencies [bfe589e]
- Updated dependencies [6cc8f36]
- Updated dependencies [f42c8c6]
- Updated dependencies [9cd79f3]
- Updated dependencies [7a625f6]
- Updated dependencies [d689267]
- Updated dependencies [49ca4fb]
- Updated dependencies [0e63275]
- Updated dependencies [4944ecf]
- Updated dependencies [d9ac2a3]
- Updated dependencies [4e5d611]
- Updated dependencies [2dbc550]
- Updated dependencies [2dbc550]
- Updated dependencies [7405040]
- Updated dependencies [04fac88]
- Updated dependencies [b40a129]
- Updated dependencies [5256cee]
- Updated dependencies [6c0de3b]
- Updated dependencies [f297b5d]
- Updated dependencies [caf581b]
- Updated dependencies [02e29d4]
- Updated dependencies [7de0078]
- Updated dependencies [ff3673f]
- Updated dependencies [d7236a2]
- Updated dependencies [1e1088b]
- Updated dependencies [9e2ee05]
- Updated dependencies [3734573]
- Updated dependencies [1c57f29]
- Updated dependencies [2e7263b]
- Updated dependencies [801e6ab]
- Updated dependencies [f510d32]
- Updated dependencies [48c0094]
- Updated dependencies [7a60491]
- Updated dependencies [6649e1f]
- Updated dependencies [3570c2a]
- Updated dependencies [d125074]
- Updated dependencies [8afaf3d]
- Updated dependencies [2d729a4]
- Updated dependencies [85be413]
- Updated dependencies [92902c5]
- Updated dependencies [fa21507]
- Updated dependencies [79055dd]
- Updated dependencies [e7b36e1]
- Updated dependencies [a61b3a5]
- Updated dependencies [4191070]
- Updated dependencies [4dc14bf]
- Updated dependencies [7f487dc]
- Updated dependencies [3328fe3]
- Updated dependencies [a64dc64]
- Updated dependencies [ea8ea88]
- Updated dependencies [5599183]
- Updated dependencies [e2cad8d]
- Updated dependencies [93bc657]
- Updated dependencies [5e0cfe8]
- Updated dependencies [9919fdd]
- Updated dependencies [7507d49]
- Updated dependencies [28974f4]
  - @fragno-dev/db@0.5.0
  - @fragno-dev/test@2.0.3
  - @fragno-dev/core@0.2.3
