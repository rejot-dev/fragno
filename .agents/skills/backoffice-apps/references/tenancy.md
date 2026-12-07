# Tenancy

Read
[installed-app execution](../../../../apps/backoffice/app/fragno/apps/README.md#installed-app-execution)
and the
[install and claim contract](../../../../apps/backoffice/app/fragno/auth/README.md#app-initiated-installation).

## Choose the tenancy

An app reaches a Backoffice owner only through an active **installation** there. Owners are root
scopes:

- **An organization** (`org:<orgId>`): the app acts for its members, or as the installation.
- **A person** (`user:<userId>`), who installed the app for themselves: the app acts for that person
  only.

The owner approves which **resources** the installation reaches: everything it has
(`{ kind: "owner" }`), or selected projects it owns (`{ kind: "projects", projectIds }`). Exchange
for a project scope when only projects were approved; the owner's own scope is then unavailable.

Every installation also gives the app a private **workspace**, `app:<owner>:<appId>`, for its data
about that owner: store entries, files, events, routes, and workflows. Only the app's credentials
reach it, whatever resources were approved; the owner's members read it but cannot change it. Its
data survives uninstalling, so a reinstall picks up where the app left off. An app's UI “workspace”
is not necessarily this scope.

Bookkeeping's tenants are organizations only. Choose kinds from the product's needs; a product that
serves individuals can rely on personal installations. The install page offers the person both, and
the app learns which they chose only from the claim: an organizations-only app refuses a personal
installation after claiming it, records nothing, and asks them to install in an organization.

## Link an owner: install and claim

An owner links an existing organization, or themselves, to one of the app's own tenants:

1. The app's server redirects to
   `<Backoffice>/backoffice/apps/install?client_id&redirect_uri&state`. `redirect_uri` shares an
   origin with one of the client's registered OAuth redirect URIs; `state` is bound to the app's
   session and the tenant being linked.
2. The person picks an organization they own or administer, or themselves. What they approve next
   depends on the trust: a third-party app's permissions, resources, and actions are reviewed; a
   first-party app's installation gets every requested permission over everything the owner has.
3. Backoffice redirects to `redirect_uri?code&state`, or `?error=access_denied&state` when they
   cancel. Verify `state` before anything else, so a code cannot be injected into another person's
   flow.
4. The server claims the installation with its client-credentials token:
   `POST /api/backoffice/app-installations/claim` with `{ code, externalAccount: { id, label } }`.
   The code is a five-minute, single-app proof of one activation's approval. The claim answers
   errors as `{ error: <code>, message }`, not the versioned API's `{ error: { code, message } }`.
5. Record the returned installation: `owner`, `grantedPermissions`, `resourceScope`, and
   `activation`, keyed by the app's tenant ID. Apps cannot read installations through `apps.*`
   later, so the claim result is the app's record of them.

An installation links at most one external account. Claiming the same account again refreshes its
label; another account answers `409 app_installation_already_claimed` until the owner uninstalls,
which clears the link. `409 app_installation_activation_stale` and `409 app_installation_inactive`
mean a reinstall or uninstall overtook the approval: send the owner through the install page again.

**Complete when:** a linked tenant maps to exactly one installation, a cancelled or forged callback
links nothing, and a second claim for a different tenant is refused.
