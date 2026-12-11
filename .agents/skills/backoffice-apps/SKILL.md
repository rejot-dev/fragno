---
name: backoffice-apps
description:
  Apps built on Backoffice, first- or third-party. Use when integrating Leyway AI into an existing
  platform, creating an installable app, signing people in or linking accounts, registering an OAuth
  client, linking or provisioning tenants, calling Backoffice APIs, exposing app actions to
  Backoffice agents, or shipping agents and automations as Marketplace packages. Bookkeeping is the
  first-party reference integration; CRM the third-party one.
---

# Build a Backoffice app

An app is a separate product that Backoffice owners **install**: into an organization, or for
themselves. Backoffice owns installations and what each may do; the app owns its product data. The
app's **trust** decides the rest, including whose identity the app runs on. It never weakens tenant
isolation or permission checks.

Repository paths below are relative to the repository root (`../../..` from this skill). Read the
linked implementation before adapting a flow: code is authoritative, and the v0 contract can break.
Bookkeeping demonstrates the first-party integration and [CRM](../../../apps/crm/README.md) the
third-party one; neither is a required domain or hosting architecture.

## 1. Choose the trust and assign ownership

**Default for an existing platform:** use a third-party installation. Unless the user specifies a
mapping, state the assumption up front, naming the Leyway organization if given, and proceed:

> I’m assuming users keep signing in to your platform and a platform admin connects one Leyway
> organization for the whole platform. If each organization on your platform should connect its own
> Leyway organization instead, tell me and I’ll use that mapping.

For the shared connection, treat the platform itself as the tenant in the install-and-claim flow;
its own roles still govern which users can use the integration.

Read the [public API contract](../../../packages/leyway-api/README.md) and
[apps and installations](../../../apps/backoffice/app/fragno/apps/README.md). Choose the app's
trust, recorded in its registration as `trust.kind`:

|                     | First-party                                                    | Third-party (the default)                                    |
| ------------------- | -------------------------------------------------------------- | ------------------------------------------------------------ |
| For                 | Products Backoffice's operators run, such as Bookkeeping       | Independent products, integrating like a Slack or GitHub app |
| Identity            | Backoffice's: branded sign-in, sign-up with an emailed code    | The app's own; people may link a Backoffice account          |
| Organizations       | Backoffice's, which the app projects                           | The app's own; the connection follows the chosen mapping     |
| Tenants             | Provisioned by the app, or linked by an owner without review   | Linked by an owner who reviews permissions and resources     |
| Acts as             | The signed-in person, or the installation                      | The installation; a person only through their linked account |
| Installation grants | Follow the app's requested permissions within a minute         | Stay what the owner approved                                 |
| Extra API           | Provisioning: organizations, projects, invitations, as the app | None                                                         |

Only a Backoffice system administrator registers an app or sets its trust; there is no developer
self-registration. Read the branch now: [first-party](first-party.md) or
[third-party](third-party.md). It owns identity and access, and adds to steps 2–5.

Map each required feature to its owner. Backoffice always owns:

| Concern                                           | What the app keeps                                        |
| ------------------------------------------------- | --------------------------------------------------------- |
| App registration, trust, installations and grants | Its client configuration and the installations it claimed |
| Backoffice projects backing app objects, if any   | The project ID beside its own object data                 |

The app always owns its product data and onboarding progress. Identity, membership, roles, and
invitations belong to whichever side the branch names.

Choose the tenancy the product actually needs from [tenancy](references/tenancy.md): organizations,
personal installations, selected projects, and the app's private workspace in each.

Use Backoffice IDs for every reference into Backoffice. Keep local user and tenant IDs distinct from
Backoffice's; a matching email or organization slug is not an identity binding. Use returned slugs
for navigation where appropriate, not as API IDs.

**Complete when:** the trust is chosen; every identity, tenant, role, and domain record has one
authority; every local copy of Backoffice state has a refresh policy; and every required API call
has a named actor and target scope.

## 2. Register and establish identity

Follow [registration](references/registration.md), including an app-local `backoffice:connect`
script that creates or repairs its dedicated OAuth client and registration, with the branch's trust
declaration. Then establish identity as the branch says. Registration, identity, and installation
are separate boundaries.

Reuse the private design system for generic UI rather than copying Backoffice pages into the app.

**Complete when:** running `backoffice:connect` twice preserves the client and app identities and
converges on the declared configuration, and the branch's identity criterion holds with no provider
credentials in the browser.

## 3. Call APIs with the right authority

Read [Bookkeeping's server client](../../../apps/bookkeeping/workers/backoffice/client.ts) and
[execution credentials](../../../apps/backoffice/app/fragno/auth/README.md). Keep the credential
paths distinct:

| Work                                        | Starting credential                         | Next boundary                                                         |
| ------------------------------------------- | ------------------------------------------- | --------------------------------------------------------------------- |
| Work as the installation                    | App OAuth `client_credentials` token        | Exchange for an installed scope, then use `createBackofficeApiClient` |
| Work as a person                            | That person's Backoffice OAuth access token | Exchange for an explicit scope, then use `createBackofficeApiClient`  |
| Claim an installation                       | App OAuth `client_credentials` token        | `POST /api/backoffice/app-installations/claim`                        |
| First-party only: provision tenants, invite | App OAuth `client_credentials` token        | Directly call `createBackofficeProvisioningClient`                    |
| Release actions and packages from CI        | A trusted publisher's CI identity token     | Directly call `createBackofficePublishingClient`                      |

Import the clients from `@leyway/api/v0/client`. Their operation schemas and types live in the
versioned family modules; import those definitions instead of inventing response types or calling
Backoffice's private fragment routes. Supply the server's `fetch` at the transport edge.

The exchange is `POST /api/backoffice/execution-token`, with an OAuth bearer and
`{ scope: { kind: "org", orgId } }` (or another explicit scope inside the installation). Its
returned `accessToken` authenticates versioned scoped calls for 15 minutes. An OAuth token is not an
execution credential; a browser session cookie is not either API's bearer credential.

Acting as a person, effective authority is their live permissions intersected with the
installation's grants; acting as the installation, it is the grants alone. The branch says which
work acts as whom. Once work acts as a person, keep it there: an installation token carries no user,
and substituting it after that person's refusal would bypass their boundary. Apps never hold
`account.manage`, `apps.read`, `apps.manage`, or `org.manage`, and registering an app that requests
one fails, so no app manages installations or membership through the scoped API. Every registered
app uses the `installed-app` execution policy; `first-party-user` is reserved for Backoffice's
deployment Codemode client.

### Credential cache

Hold each installation credential for its lifetime, and exchange again shortly before it expires. An
exchange is a round trip before the call it authorizes, so exchanging per call doubles every read,
and a page reading several scopes pays it for each. Key it by the app's OAuth client and the scope,
and a third-party app also by the installation the tenant claimed. When a call answers
`authentication_failed`, which Backoffice answers before running anything, exchange once and resend;
every other error passes through. Read [credential cache](references/credential-cache.md) for the
key, the renewal, and what callers see after an uninstall.

### Scope and failure handling

- Construct scopes with `@leyway/api/v0/shared/scope`. The typed client serializes them. An owner's
  scope does not reach its installed apps' private workspaces.
- Request only the operation permissions the product uses. OAuth scopes, requested API permissions,
  and first-party provisioning permissions are three different declarations.
- Distinguish reauthorization, forbidden access, outages, and programming/configuration failures. At
  exchange, 401 rejects authentication; renew a person's expired or revoked grant, but surface an
  ineligible or misconfigured client rather than looping through login. A 403 refuses the requested
  tenant/scope. Network failure or a server outage is not evidence that membership was revoked.
- `BackofficeApiUnreachableError` and `BackofficeApiRequestError` with `code === null` mean the
  outcome is unknown. Retry mutations only when their operation is idempotent. Handle known API
  codes explicitly; let malformed successful responses and unexpected errors surface as bugs.

**Complete when:** every call uses the correct credential and scope, work acting as a person keeps
their restrictions, and refusal, reauthorization, and unknown outcomes take distinct paths.

## 4. Integrate only the product's required flows

- **Tenants:** read [tenancy](references/tenancy.md) for linking an owner through the install page.
  First-party apps also create tenants, projects, and invitations through
  [provisioning](references/provisioning.md).
- **Agents calling the app:** add app actions, as
  [actions and events](references/actions-and-events.md#add-an-action) describes. **The app reacting
  to Backoffice events, or app-triggered automations:** read the rest of that reference. Actions and
  event notifications reach the app's endpoint; emitted events go the other way. None is a
  prerequisite for identity.
- **Logic the app runs inside Backoffice (agents, routes, event definitions, workflows, skills):**
  ship it as a package in the app's own Marketplace, which the app installs; read
  [app packages](references/app-packages.md). Recommend starting one as soon as the app declares
  actions: its agents and routes put those actions to work in every installation, rather than each
  organization wiring up its own. Keep the package on disk in the app's repository, under
  `marketplace/`, as CRM and Bookkeeping do, so what the app installs into people's workspaces is
  reviewed and audited like its code.
- **Work in an organization that reaches a member's personal workspace,** such as their own
  connections, this needs the person's Backoffice account. Register with
  `requestedMemberReach: { kind: "consenting" }` (third-party apps also need the organization to
  approve it), call `context.user(<personId>)` from work the app starts for that person, or the API
  on `user:<personId>` with their org-bound credential, and send the person to
  `/backoffice/apps/<appId>/member-reach/<orgId>` to let the app in. There it has the installation's
  permissions, so request what its calls need, e.g. `connections.read` beside `integrations.*` for
  connections. Until they let it in, those calls fail with a message to pass on to them. Read
  [members' personal workspaces](../../../apps/backoffice/app/fragno/apps/README.md#members-personal-workspaces).
- **Durable onboarding:** also read [Fragno Workflows](../fragno-workflows/SKILL.md) before
  implementing replayable steps. Bootstrap belongs in the app: the Backoffice tenant it would run in
  may not exist yet.

**Complete when:** each selected flow has an authorization boundary, stable retry identity where
needed, and an observable result. Leave unrequested flows unimplemented.

## 5. Prove the boundaries through scenarios

Use the branch's reference harness,
[Bookkeeping's](../../../apps/bookkeeping/scenario/bookkeeping-scenario.ts) or
[CRM's](../../../apps/crm/scenario/crm-scenario.ts): real routes, cookies, SQLite-backed state, and
production Durable Object code on
[`@fragno-private/fake-cloudflare`](../../../packages-private/fake-cloudflare). Both run against
`FakeBackoffice` from [`@fragno-private/fake-leyway`](../../../packages-private/fake-leyway),
configured with the app's trust; it checks the public schemas, but does not prove the real provider
or kernel. Extend it where the app calls what it does not serve yet. An app in another repository
cannot import these private packages: give its server client an injected `fetch`, and back it in
tests with a fake that parses requests and answers with the published `@leyway/api` schemas. For
changes to Backoffice itself, extend the scenarios the branch names.

Cover each implemented boundary with a user flow and final-state assertions, plus the branch's
cases:

- Provider tokens and app credentials stay server-only.
- Tenant isolation; uninstalling keeps the tenant's domain data, and reinstalling and claiming
  restores access to the same tenant.
- Ordinary members cannot invoke manager-only product actions.
- Declared actions accept signed calls only for the intended tenant and reject tampered bodies or
  expired/wrong-audience tokens.

Run the repository checks from `AGENTS.md`. For a new Worker app, verify lint from a clean generated
state: [Bookkeeping's task configuration](../../../apps/bookkeeping/turbo.json) makes lint depend on
type generation. Stale local generated files can conceal CI failures.

**Complete when:** applicable scenarios and checks pass, and a real browser smoke test covers the
branch's identity round trip and linking or provisioning the first tenant. Report any unrun checks
or unavailable credentials; a schema-valid fake alone is not end-to-end OAuth verification.
