# @fragno-dev/github-app-fragment

## 0.1.2

### Patch Changes

- Updated dependencies [d041ec7]
- Updated dependencies [717d32f]
  - @fragno-dev/db@0.5.2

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

## 0.1.0

### Minor Changes

- 2269996: Installation webhooks now sync the installation from GitHub instead of applying their
  payload, so deliveries that arrive out of order can no longer roll back a suspension,
  unsuspension, or repository change. Each `installation` and `installation_repositories` delivery
  reads the installation and its repositories through the app's GitHub API access and retries when
  GitHub is unreachable.

  The sync, which `POST /installations/:installationId/sync` also runs, marks an installation GitHub
  answers 404 for as `deleted` and keeps a suspended installation's repositories instead of failing
  to list them.

  This is a pre-1.0 breaking change: processing installation webhooks now requires working GitHub
  API credentials, and `applyInstallationSync` takes an `installation` that is either GitHub's
  current installation or a deletion.

### Patch Changes

- 35850b8: Expose durable hook context from Telegram, OTP, and GitHub webhook callbacks so
  integrators can use hook ids as event ids.
- 364f47c: feat: accept a `fetch` implementation in the fragment config for GitHub REST and OAuth
  requests

  feat: add by-name repository routes. `GET /repositories/:owner/:repo` reports whether a repository
  is reachable through an installation and whether it is linked;
  `POST /repositories/:owner/:repo/link` and `POST /repositories/:owner/:repo/unlink` link and
  unlink it by name.

  feat: add `POST /repositories/:owner/:repo/api`, which proxies a REST request under
  `/repos/{owner}/{repo}` for a linked repository using an installation token restricted to that
  repository. GitHub error statuses are returned as results.

- d0fb67d: feat: add `POST /installations/:installationId/release`, which forgets an installation
  that now serves another store, given its `accountId`, `accountLogin`, and `accountType`: it counts
  as deleted, and its repositories and their links are removed, without calling GitHub. The new
  `installation.releasedAt` column records the release, also for an installation the store never
  synced, and `GET /installations` returns it. Syncs leave a released installation released,
  answering `INSTALLATION_RELEASED` (409), so a delivery queued before the release cannot restore
  it; `POST /installations/:installationId/sync` with `{ "claim": { "version": … } }` mirrors it
  again once it serves the store again.

  A claim and a release name the installation row's `version` the caller read, or `null` while the
  store has none, and answer `INSTALLATION_SYNC_CONFLICT` once the row changed, so one the caller
  confirmed before a later move cannot undo it. `GET /installations/:installationId` and
  `GET /installations` return the version.

  A sync that another sync of the installation wrote ahead of, such as a webhook's while this one
  read GitHub, now returns `INSTALLATION_SYNC_CONFLICT` (409) instead of failing on a duplicate row;
  sync again to read what the other one wrote. Webhook processing retries the delivery on it.

- eea3fb9: feat: store verified webhook deliveries, readable through
  `GET /webhooks/deliveries/:deliveryId`, and delete them `webhookDeliveryRetentionMs` after their
  hook succeeds; the CLI sets it with `--webhook-delivery-retention-hours` (default 168). Breaking:
  set the new required `webhookDeliveryRetentionMs` option. `GitHubAppWebhookMeta.receivedAt` is now
  always set, and `processWebhook` hooks queued before upgrading complete without running.
- 5660bc1: feat: add GitHub user OAuth routes for restoring installations.
- 0cc60bc: feat: add the `onRepositoryLinkStatusChanged` durable hook. It receives
  `{ linkKey, repositoryId, fullName, status }` when a repository link is created or removed, when
  the repository leaves the installation, and when the installation becomes active or stops being
  active.

  feat: export `GITHUB_APP_FALLBACK_LINK_KEY`, the link key used when neither the request nor
  `defaultLinkKey` names one.

- a3aa2c8: feat: add repository-scoped read access tokens for linked GitHub repositories.
- 25f27fe: feat: expose GitHub webhook metadata to registered webhook handlers.
- fc32030: fix: refresh installation metadata when syncing GitHub installations.
- f856070: Ensure all non-private packages include repository metadata in their `package.json`
  entries.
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
- Updated dependencies [3328fe3]
- Updated dependencies [a64dc64]
- Updated dependencies [ea8ea88]
- Updated dependencies [5599183]
- Updated dependencies [e2cad8d]
- Updated dependencies [93bc657]
- Updated dependencies [5e0cfe8]
- Updated dependencies [9919fdd]
  - @fragno-dev/db@0.5.0
  - @fragno-dev/core@0.2.3
  - @fragno-dev/node@0.0.9

## 0.0.3

### Patch Changes

- Updated dependencies [0020e39]
  - @fragno-dev/core@0.2.2
  - @fragno-dev/db@0.4.1
  - @fragno-dev/node@0.0.9

## 0.0.2

### Patch Changes

- Updated dependencies [8a96998]
- Updated dependencies [3e2ff94]
- Updated dependencies [f34d7d7]
- Updated dependencies [4d141f8]
- Updated dependencies [c8841b5]
- Updated dependencies [83f6223]
- Updated dependencies [ae54a60]
- Updated dependencies [7dd7055]
- Updated dependencies [e178bf4]
- Updated dependencies [d2f68ba]
- Updated dependencies [567c3b3]
- Updated dependencies [75191db]
- Updated dependencies [d395ad2]
- Updated dependencies [75407f3]
- Updated dependencies [8a2da9d]
- Updated dependencies [bfdd4b1]
- Updated dependencies [3ffa711]
- Updated dependencies [c2c3229]
- Updated dependencies [e559425]
- Updated dependencies [fc5c256]
- Updated dependencies [93fa469]
- Updated dependencies [14e00b1]
- Updated dependencies [f33286c]
- Updated dependencies [b3ad7eb]
- Updated dependencies [95cdf95]
- Updated dependencies [eabdb9c]
- Updated dependencies [9eeba53]
- Updated dependencies [49a9f4f]
- Updated dependencies [dcba383]
- Updated dependencies [c895c07]
- Updated dependencies [ed4b4a0]
- Updated dependencies [1102ce0]
- Updated dependencies [2ae432c]
- Updated dependencies [ad2ef56]
- Updated dependencies [9f87189]
- Updated dependencies [0f9b7ef]
- Updated dependencies [6d043ea]
- Updated dependencies [fe55a13]
- Updated dependencies [01fc2cb]
- Updated dependencies [f4aedad]
- Updated dependencies [f042c9d]
- Updated dependencies [0176aa8]
- Updated dependencies [00f2631]
- Updated dependencies [c13c1c1]
- Updated dependencies [0a6c8da]
- Updated dependencies [7a40517]
- Updated dependencies [91a2ac0]
- Updated dependencies [7bda0b2]
- Updated dependencies [c115600]
- Updated dependencies [b84a3d0]
  - @fragno-dev/db@0.4.0
  - @fragno-dev/core@0.2.1
  - @fragno-dev/node@0.0.9
