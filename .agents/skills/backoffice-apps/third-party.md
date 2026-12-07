# Third-party apps

A third-party app is an independent product with its own accounts, sign-in, organizations, and
members. Backoffice is an integration it offers, the way a product offers a Slack or GitHub app: an
owner installs it into a Backoffice organization, or for themselves, approving what it may do, and
the app links that installation to one of its own tenants and works there as the installation. Read
[apps and installations](../../../apps/backoffice/app/fragno/apps/README.md) and
[installed apps](../../../apps/backoffice/app/fragno/auth/README.md#installed-apps).
[CRM](../../../apps/crm/README.md) is the reference: a single-tenant app whose admins connect it and
link their Leyway accounts, and which installs its agent's [package](references/app-packages.md) in
the organization.

## Declare the trust (step 2)

Register with `trust: { kind: "third-party" }`, which `admin.apps.create` defaults to. It carries no
branding and no provisioning permissions. Owners decide what it may do: each reviews its
permissions, resources, and actions when installing it and can narrow them later.

- **Requested permissions are a ceiling the owner reviews.** Changing them never changes an
  installation: an added permission applies once an owner grants it, through the install page or
  `apps.installations.update`; a removed one stays granted until an owner changes the installation's
  access.
- **Actions** use `changeApproval: "installation"`. A changed declaration then waits: each
  installation keeps calling the revision it approved until an owner approves the new one, with
  `apps.installations.approve-actions` or by passing through the install page again.

## Keep the app's identity (step 2)

The app's sign-in, users, tenants, roles, and invitations stay its own. It does not mirror
Backoffice's organizations or members, and its users need no Backoffice account to use the product.
Backoffice accounts enter in two places only:

- **The owner who installs** signs in to Backoffice on the install page, in that flow alone.
- **People the app acts as** link their Backoffice account, optionally (below).

Without linked accounts, register the client with the `backoffice` scope alone; see
[registration](references/registration.md).

**Identity criterion:** the app's own sign-in is untouched, and nothing in it requires a Backoffice
account.

## Link a tenant (step 4)

Offer "Connect to Leyway" to the app users who may manage the tenant's integrations, by the app's
own roles. It starts the install and claim flow in [tenancy](references/tenancy.md), with `state`
bound to the app session and its tenant, and the tenant's ID as `externalAccount.id`. The owner may
approve fewer permissions or projects than requested. Store the claimed owner, activation, and
external account ID with the tenant. Use the claim's grants to decide which features to offer; an
owner can narrow access later or approve more through the install page.

Before using each newly exchanged credential, compare what the exchange returns beside it, the root
owner of its `scope`, `installation.activation`, and `installation.externalAccount.id`, with that
tenant's saved claim; parse it with `backofficeExecutionTokenInstallationSchema`. A successful
exchange names whatever activation is active now: after a reinstall, one nobody claimed yet, or one
claimed by another tenant. If the binding is missing or differs, stop work for the stale link; only
a new claim can establish a replacement.
[CRM's client](../../../apps/crm/workers/backoffice/client.ts) does this in `exchangeForScope`.

- A scoped operation returning `403 forbidden` denies that operation. An exchange returning
  `403 scope_unavailable` for one project denies that scope. Neither alone disconnects the tenant.
- To check the link itself, exchange as the installation for its own app workspace under the claimed
  owner: an active installation reaches that workspace regardless of project selection. Check the
  binding on success. A `403 scope_unavailable` there means the link is inactive; keep the tenant's
  data and offer to reconnect. A network or server failure leaves the status unknown.

## Act as the installation (step 3)

Work in a linked tenant acts as the installation by default, including work the app's users start:
the app's own roles decide which users may start it, and the installation's grants bound what it
does in Backoffice. Backoffice records the linked external account as the initiator.

At the action endpoint, resolve the tenant from the verified `installation.externalAccount` and
`scopeRestriction` claims. A `user` actor names a Backoffice user, not an app user: authorize such
calls by the tenant, or map the user through a linked account when the action needs a specific app
user.

## Act as a person: link a Backoffice account (optional, step 3)

Link a person's Backoffice account when work must carry their own Backoffice authority: their
permissions intersected with the installation's, attribution to them, or reach into their personal
workspace. Follow [Backoffice accounts](references/backoffice-accounts.md) for linking, and add the
identity scopes to the client.

The consent page shows the signed-in Backoffice account, the client's name, the requested OAuth
scopes, and the callback, and the person approves or denies. Treat a denial as a cancelled link.
People revoke the app at Authorized applications, which deletes its tokens for them: the next token
refresh fails and the exchange answers 401, so the app marks the link broken and offers to link
again. The person stays signed in to the app.

## Scenarios (step 5)

Adapt [CRM's harness](../../../apps/crm/scenario/crm-scenario.ts) and scenarios. Extend Backoffice's
[installed-app scenarios](../../../apps/backoffice/app/backoffice-api/installed-app.scenario.test.ts),
which drive an app with default trust through the install page, claims, grant changes, revocation,
and reinstallation, and its
[consent scenarios](../../../apps/backoffice/app/routes/backoffice/oauth-consent.scenario.test.tsx)
for changes to Backoffice itself. In the app, also cover:

- An app user connects a tenant through an owner's install approval, whatever Backoffice account the
  owner uses; work in the tenant then runs as the installation, with no linked account.
- An owner who grants fewer permissions or only some projects gets a working app within them.
- Reinstalling and claiming for the same tenant restores access. If the owner instead reinstalls for
  tenant B between tenant A's calls, A's next exchange cannot be used to act for B.
- A changed action declaration runs only after the owner approves it.
- Denying a first link leaves the account unlinked; denying additional scopes preserves the existing
  grant. Revoking the grant requires relinking. Neither decision ends the app session or lets work
  acting as that person fall back to the installation.

For a quick identity check of a client against a local Backoffice, run the loopback test client
described in
[testing an OAuth client](../../../apps/backoffice/app/fragno/apps/README.md#test-an-oauth-client-with-a-local-callback-server).
