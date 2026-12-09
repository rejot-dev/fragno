# Cache installation credentials

Exchanging an app token for an execution credential is a round trip to Backoffice, made before the
call it authorizes. An app that exchanges before every call pays two round trips per read. A page
that reads several scopes pays that for each one, and again on every load. Hold each installation
credential for its lifetime instead.
[Bookkeeping's server client](../../../../apps/bookkeeping/workers/backoffice/client.ts)
(`connectAsInstallation`) is the reference implementation.

## Why holding one is safe

A credential carries no grants. Backoffice resolves the installation live, as
[installed apps](../../../../apps/backoffice/app/fragno/auth/README.md#installed-apps) describes:
narrowing grants or resources, or uninstalling, takes effect on credentials already issued. A held
credential therefore never extends the app's authority; at worst Backoffice rejects it.

## The cache

- **Key** by everything the credential was checked against when it was exchanged:
  - the app's OAuth client;
  - the scope, as `backofficeScopePathSegment(scope)` from
    `@fragno-dev/backoffice-api/v0/shared/scope`, since a credential works only in the scope it was
    exchanged for;
  - for a third-party app, the installation the tenant claimed: its `activation` and
    `externalAccount.id`. Backoffice issues a credential for whatever installation is active in the
    scope, so an app checks the exchange's `installation` against the tenant's claim, as
    [CRM's client](../../../../apps/crm/workers/backoffice/client.ts) (`exchangeForScope`) does.
    Keyed by scope alone, a tenant whose claim went stale would be served the credential of the
    installation another tenant claimed since, skipping that check. Cache only credentials that
    passed it.

  A first-party app whose tenants are Backoffice's organizations, like Bookkeeping, claims no
  installation and keys by client and scope.

- **Renew** ahead of `expiresAt` from the exchange's response, with a margin (Bookkeeping uses 60
  seconds), so no credential expires between the check and the call.
- **Hold** it in module scope, per isolate. It needs no storage: a cold isolate exchanges once.
- **Evict** expired entries when adding one, so scopes not visited again are not held for the
  isolate's life. Drop the scope's entry when the exchange answers 403: the app is not installed
  there.

## Renew a rejected credential, once

The versioned API answers `authentication_failed` (401) before the operation runs, and only then:
for a credential that is invalid or expired, or whose installation was uninstalled or installed
again since it was exchanged. Handlers never raise it. Every other error, `403 forbidden` included,
may come after part of the operation ran.

So wrap the client's `call`, not its `fetch`: when a call rejects with `authentication_failed`,
exchange a new credential (through the same claim check) and send the call again, once. Mutations
are safe to resend, since nothing ran. Renewing outside the transport keeps its failures, such as a
rejected client secret, from surfacing as the client's `BackofficeApiUnreachableError`. A call
answered with any other error passes through.

A reinstallation invalidates every earlier credential; this renewal is what recovers from it.

## What changes for callers

With a held credential, the app learns it is no longer installed from a call, not from connecting.
Give both one answer: throw a single "not installed" error from connecting when the exchange answers
403, and from a call when its renewal's exchange does. Callers then handle it in one place, the same
however warm the cache was. Throw it only when an exchange confirms it: a renewed credential
rejected again passes through as the error it is.

Cache installation credentials only. A person's credential is exchanged with their OAuth token and
acts with their live permissions; caching it per scope would mix people unless keyed by person, and
no app needs that yet.

## Scenarios

Credentials cached across steps outlive changes a scenario makes, such as rotating the app's client
secret. Advance the scenario's clock past the credential's lifetime (15 minutes) where a step must
see the change.
