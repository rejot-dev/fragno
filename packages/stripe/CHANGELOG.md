# @fragno-dev/stripe

## 2.1.2

### Patch Changes

- Updated dependencies [d041ec7]
- Updated dependencies [717d32f]
  - @fragno-dev/db@0.5.2

## 2.1.1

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

## 2.1.0

### Minor Changes

- f77b3bc: feat!: process Stripe webhooks with durable hooks

  The webhook route now verifies an event, records it once and returns; durable hooks fetch the
  subscription from Stripe and store it, so redelivered, late and out-of-order events cannot roll it
  back. Applications must run a durable hooks processor.

  Breaking changes:
  - The fragment links Stripe customers to entities itself in a new `customer` table and replaces
    the `subscription` table: rows are keyed by Stripe IDs, with `customerId`, `itemId`, `priceId`,
    `quantity`, `currentPeriodStart`/`End`, `canceledAt` and `endedAt`.
  - `resolveEntityFromRequest` returns `{ referenceId, customerEmail, customerMetadata }` or `null`
    for unauthenticated requests (401 `UNAUTHENTICATED`).
  - `onStripeCustomerCreated` and `onEvent` are replaced by the durable callbacks
    `onCustomerLinked`, `onSubscriptionChanged` and `onStripeEvent`, which receive the hook context.
  - `enableAdminRoutes`, `stripeClientOptions` and `logger` are removed; protect `/admin/*` with
    middleware. `fetch` replaces the HTTP client option.
  - Services are reduced to `getSubscriptionsByReferenceId`, `getCustomerByReferenceId`,
    `syncSubscriptions(referenceId)` and `linkCustomer`.
  - `/subscription/upgrade`, `/subscription/cancel` and `/portal` respond with `{ url }`. Unknown
    promotion codes fail with `PROMOTION_CODE_INVALID`, and canceling a subscription that is already
    scheduled to cancel fails with `SUBSCRIPTION_ALREADY_CANCELED`.
  - `/subscription/upgrade` and `/subscription/cancel` decide from the customer's subscriptions as
    Stripe lists them, so they act on the current state before webhooks arrive.
  - `/admin/subscriptions` is cursor-paginated, the admin Stripe lists return narrowed objects and
    the client hook is renamed to `useSubscriptions`. Invalid `limit`, `pageSize`, `startingAfter`
    or `cursor` values fail with `400 INVALID_QUERY`.
  - Requires `stripe` 23 and pins API version `2026-09-30.endive`.

### Patch Changes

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

## 2.0.2

### Patch Changes

- Updated dependencies [0020e39]
  - @fragno-dev/core@0.2.2
  - @fragno-dev/db@0.4.1

## 2.0.1

### Patch Changes

- 4d141f8: fix: remove development exports from published packages
- 7dd7055: feat: accept fetched subscriptions in syncStripeSubscriptions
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

## 2.0.0

### Patch Changes

- Updated dependencies [f569301]
- Updated dependencies [dbbbf60]
- Updated dependencies [3e07799]
- Updated dependencies [20a98f8]
- Updated dependencies [1902f30]
- Updated dependencies [15e3263]
- Updated dependencies [208cb8e]
- Updated dependencies [33f671b]
- Updated dependencies [fc803fc]
- Updated dependencies [0628c1f]
- Updated dependencies [7e1eb47]
- Updated dependencies [301e2f8]
- Updated dependencies [5f6f90e]
- Updated dependencies [1dc4e7f]
- Updated dependencies [2eafef4]
- Updated dependencies [3c9fbac]
- Updated dependencies [a5ead11]
- Updated dependencies [7d7b2b9]
- Updated dependencies [c4d4cc6]
- Updated dependencies [d4baad3]
- Updated dependencies [548bf37]
- Updated dependencies [a79e90d]
- Updated dependencies [3041732]
- Updated dependencies [7e179d1]
- Updated dependencies [0013fa6]
- Updated dependencies [7c60341]
- Updated dependencies [afb06a4]
- Updated dependencies [53e5f97]
- Updated dependencies [8e9b6cd]
- Updated dependencies [c5fd7b3]
- Updated dependencies [69b9a79]
- Updated dependencies [5cef16e]
  - @fragno-dev/core@0.2.0
  - @fragno-dev/db@0.3.0

## 1.0.0

### Patch Changes

- 75e298f: changed export for development builds
- Updated dependencies [8429960]
- Updated dependencies [4d897c9]
- Updated dependencies [a46b59c]
- Updated dependencies [bc072dd]
- Updated dependencies [e46d2a7]
- Updated dependencies [fcce048]
- Updated dependencies [147bdd6]
- Updated dependencies [f9ae2d3]
- Updated dependencies [f3b7084]
- Updated dependencies [c3870ec]
- Updated dependencies [75e298f]
  - @fragno-dev/db@0.2.0
  - @fragno-dev/core@0.1.11

## 0.1.2

### Patch Changes

- 2112922: fix: client bundle generation issues

## 0.1.1

### Patch Changes

- Updated dependencies [aabd6d2]
  - @fragno-dev/core@0.1.10
  - @fragno-dev/db@0.1.15

## 0.1.0

### Minor Changes

- 477878a: Added useBillingPortal hook
- e70fce5: The API no longer assumes one subscription per customer

### Patch Changes

- a2f5eb6: Calling /upgrade on a subscription set to cancel at the end of the billing period will
  un-cancel that subscription
- 155b16c: added promotion code to /subscription/upgrade
- 25fa7b7: do not add async_hooks in client bundle
- 5ea24d2: refactor: improve Fragment builder and instatiator
- 09fbae3: Taking creation date from stripe for subscriptions
- Updated dependencies [d6a7ff5]
- Updated dependencies [e848208]
- Updated dependencies [e9b2e7d]
- Updated dependencies [5e185bc]
- Updated dependencies [ec622bc]
- Updated dependencies [219ce35]
- Updated dependencies [b34917f]
- Updated dependencies [7276378]
- Updated dependencies [462004f]
- Updated dependencies [5ea24d2]
- Updated dependencies [f22c503]
- Updated dependencies [3474006]
  - @fragno-dev/db@0.1.15
  - @fragno-dev/core@0.1.9

## 0.0.2

### Patch Changes

- 74ed8bb: Introducing Stripe fragment for managing subscriptions
