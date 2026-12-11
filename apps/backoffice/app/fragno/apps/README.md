# Backoffice apps and their installations

Two fragments separate global registration from customer-owned installation authority:

| Fragment            | Durable Object                           | Scope       | Owns                                                            |
| ------------------- | ---------------------------------------- | ----------- | --------------------------------------------------------------- |
| `apps`              | `APPS` / `Apps`                          | Singleton   | App registration, OAuth client reference, requested permissions |
| `app-installations` | `APP_INSTALLATIONS` / `AppInstallations` | Org or user | Installation lifecycle, approved grants, installer attribution  |

Both directories use `contracts.ts`, `schema.ts`, `definition.ts`, `fragment.ts`, and `server.ts`.
The registry's `permissions.ts` and `errors.ts` own the shared permission set semantics and
serializable operation failures. There are no forwarding modules.

## Bash output

All four admin app and OAuth commands produce readable text by default; `--format text` selects the
same output explicitly. Creation reports the resulting ID and whether an app registration was new or
already present. Lists show record metadata, whether more results exist, and the next cursor. Empty
app catalogs are reported explicitly.

`--format json` keeps the structured result unchanged. `--print <field>` still selects a field from
that result instead of rendering the text summary, including nested selectors such as
`--print apps.0.id` or `--print clients.0.clientId`.

Confidential OAuth creation displays the initial secret in text output, with a secure-storage
reminder, just as JSON output returns it. Public creation explicitly reports that no secret exists.
OAuth listing never displays credentials. Creation tool-call records remain redacted in either
format, but actual stdout contains credentials; do not capture it in unrelated logs.

```bash
admin.oauth-clients.list
admin.apps.list --format text
admin.apps.create --slug accounting --oauth-client-id existing-client-id --requested-permissions-json '[]' --print appId
```

## Ownership and trust

Better Auth remains authoritative for OAuth clients, publisher ownership, client metadata, redirect
URIs, credentials, users, and organizations. Registry registration accepts an already-provisioned
client ID; the primitive RPC does not provision or verify that client in Auth. The admin app
creation tool checks client existence through Auth before invoking registration.

Publisher organizations and customer organizations are distinct. A publisher reference must never be
interpreted as the organization where an app is installed.

Installations belong to their owner: an organization, or a person who installed the app for
themselves. The owner is encoded in the Durable Object identity, and RPC inputs have **no owner**.
The fragment receives its owner from object scope and stamps the owner's ID (`ownerId`, an
organization or user ID) into new rows; it is also part of the pagination index, preventing cursors
from crossing owner objects.

The installation's `appId` is an external registry reference, not a foreign key into the owner's
database. Installer IDs refer to Auth-owned users. Trusted command callers must establish Auth
identities and management authority before calling either object.

Neither fragment exposes HTTP routes. System admin runtime tools expose OAuth client provisioning,
app registration, and listing. Organization and user runtime tools expose declaration review and
installation management. An installed app acts for a member, or as its installation, through an
app-bound credential (see below). Ordinary developer registration remains outside this scaffold.
Apps ship agents and files as [app packages](#app-packages).

## System admin OAuth client tools

`admin.oauthClientsCreate` / `admin.oauth-clients.create` requires `admin.oauth-clients.manage`,
System context, and an administrator user principal. The OAuth client belongs to that Auth user;
callers cannot choose or forge its owner. Metadata, redirects, and credentials stay exclusively in
Auth.

```ts
const client = await admin.oauthClientsCreate({
  name: "Accounting",
  redirectUris: ["https://accounting.example/callback"],
  scopes: ["openid", "profile", "email", "offline_access", "backoffice"],
  clientType: "confidential",
  clientCredentials: true,
});
// Store the initial confidential client secret securely before discarding this response.
await admin.appsCreate({
  slug: "accounting",
  oauthClientId: client.clientId,
  requestedPermissions: [{ namespace: "events", permission: "emit" }],
});
```

```bash
admin.oauth-clients.create --name Accounting \
  --redirect-uri https://accounting.example/callback \
  --scope openid --scope profile --scope email --scope offline_access --scope backoffice \
  --client-credentials --format json
```

`admin.oauthClientsUpdate` / `admin.oauth-clients.update` replaces a client's redirect URIs, OAuth
scopes, and client-credentials access; all three are required, so nothing changes implicitly.
`admin.oauthClientsRotateSecret` / `admin.oauth-clients.rotate-secret` replaces a confidential
client's secret, returning the new one once; the previous secret stops working immediately. Both
require `admin.oauth-clients.manage` and act as the calling administrator: Better Auth allows only
the client's owner to change it, and the deployment's Codemode client cannot be changed at all.
Widening scopes does not widen existing consents; users authorize again.

```bash
admin.oauth-clients.update --client-id CLIENT_ID \
  --redirect-uri https://accounting.example/callback \
  --scope openid --scope backoffice --client-credentials
admin.oauth-clients.rotate-secret --client-id CLIENT_ID
```

`admin.oauthClientsList` / `admin.oauth-clients.list` requires `admin.oauth-clients.read` and the
same System administrator user context. It reads the **global** Auth client catalog, including other
administrators' clients and the deployment Codemode client, rather than only the caller's clients.
Output is `{ clients, nextCursor, hasNextPage }`, with client IDs, names, redirects, scopes,
authentication methods, owner references, and disabled flags; no credentials or credential hashes
are selected or returned. Pages default to 25 clients, allow 1–100, and use ascending client-ID
cursor pagination. Resume with the same page size.

```ts
const page = await admin.oauthClientsList({ pageSize: 25, cursor: null });
```

```bash
admin.oauth-clients.list --page-size 25 --format json
```

These are authorization-code clients with PKCE required. `applicationType` / `--application-type`
selects `web` (the default) or `native`. This is independent of `clientType` / `--client-type`:
confidential clients (the default) use `client_secret_basic` and return their initial secret; public
clients use `none` and return `clientSecret: null`. Native clients permit HTTP loopback callbacks;
web clients require HTTPS callbacks on non-loopback hosts. Neither application type enables the
device-code grant through this tool. Refresh-token support is added when `offline_access` is
requested. `clientCredentials` / `--client-credentials` additionally allows the `client_credentials`
grant for the `backoffice` scope only, letting an installed app act as its installation; it requires
a confidential client with the `backoffice` scope. Supported OAuth scopes are defined by
`BACKOFFICE_OAUTH_SCOPES` in `auth/oauth-client.ts`; they are not app capability declarations or
organization installation grants. The shared Backoffice execution token exchange grants first-party
user authority only to the deployment's Codemode client. A registered app's client receives an
app-bound credential instead; see [Installed-app execution](#installed-app-execution) and
[`../auth/README.md`](../auth/README.md) for the shared execution flow.

OAuth client creation is **not idempotent** and does not register or install an app. Creating a
client and registering its app are explicit independent operations, with no cross-object
transaction. Secret-bearing results are redacted in Codemode and Bash tool-call records, but the
authorized caller still receives credentials in the actual output; avoid copying them into unrelated
logs.

Managed Better Auth client operations also check live global administrator status, including banned
status, rather than relying on cached session roles. Dynamic client registration stays disabled. The
internal Codemode bootstrap remains supported and cannot use its synthetic identity for other client
management actions. Server-side provisioning uses an isolated Auth instance so its synthetic session
cannot leak into concurrent HTTP requests.

## Test an OAuth client with a local callback server

`scripts/test-oauth-client.mjs` is a small, loopback-only OAuth client, not another Backoffice
server. It exercises authorization code + S256 PKCE, verifies the ID token through Backoffice's JWKS
(signature, issuer, audience, expiry, and nonce), then calls userinfo and checks its subject. The
result page displays identity and token metadata, **not tokens or secrets**. Credentials are not
persisted or logged. Stop the server with Ctrl+C.

### 1. Start Backoffice and sign in

From the repository root:

```bash
pnpm --filter @fragno-apps/backoffice-rr dev
```

Open `http://127.0.0.1:5173/backoffice/login` and sign in as a **global administrator** in the
browser where you will test OAuth. Use an existing account and the usual development setup; the test
script neither provisions users nor bypasses email verification/invitations. If your Backoffice runs
at another origin, use that origin consistently and pass it with `--backoffice-url` below.

Use the **exact Backoffice origin open in your browser** for `--backoffice-url`: `localhost` and
`127.0.0.1` do not share session cookies. Client creation requires a global administrator; approving
authorizations and managing your own consents do not. Password login resumes the provider's signed
OAuth request when starting the test signed out.

### 2. Create a dedicated public native client

Use this exact local test profile:

| Setting               | Value                            |
| --------------------- | -------------------------------- |
| Name                  | `Local OAuth PKCE Test`          |
| Application type      | `native`                         |
| Client authentication | `none` (public; no secret)       |
| Grant types           | `authorization_code`             |
| Redirect URI          | `http://127.0.0.1:8789/callback` |
| Scopes                | `openid profile email`           |
| PKCE                  | Required; the script uses S256   |

**Do not use the deployment Codemode client.** This is a native authorization-code test client, not
a device-code client. Better Auth rejects HTTP loopback redirects for `web` clients; native clients
allow this callback. Create it through the runtime tool in the **Backoffice terminal with System
context**, as a global administrator (this command is not a host-shell command):

```bash
admin.oauth-clients.create --name "Local OAuth PKCE Test" --application-type native --client-type public --redirect-uri http://127.0.0.1:8789/callback --scope openid --scope profile --scope email
```

Or use Codemode in the same System administrator context:

```ts
const localOAuthClient = await admin.oauthClientsCreate({
  name: "Local OAuth PKCE Test",
  applicationType: "native",
  clientType: "public",
  redirectUris: ["http://127.0.0.1:8789/callback"],
  scopes: ["openid", "profile", "email"],
});
```

Copy the returned client ID. Creating a client is not idempotent; keep that ID and reuse it instead
of creating a new client for every run. No app registration or organization installation is required
for this identity-only test.

### 3. Run the local client

From the repository root, in another terminal:

```bash
pnpm --filter @fragno-apps/backoffice-rr oauth:test --client-id 'CLIENT_ID_FROM_STEP_2' --backoffice-url http://127.0.0.1:5173
```

Open `http://127.0.0.1:8789` (use **127.0.0.1**, not localhost) and click **Start OAuth login**. The
default port is 8789. If you pass `--port 8790`, provision the client with
`http://127.0.0.1:8790/callback` instead. The script uses Backoffice's existing `/api/auth/oauth2/*`
endpoints and `/api/auth/jwks`, with the configured Backoffice origin as issuer. Root OIDC discovery
is not mounted yet; the script does not require it.

For a separately provisioned confidential native test client using `client_secret_basic`, the script
also accepts `OAUTH_CLIENT_SECRET` in its environment. Do not put a secret in command-line arguments
or commit it. The public profile above needs no secret; unset `OAUTH_CLIENT_SECRET` if it was
previously set. HTTPS web-client testing needs a different, HTTPS non-loopback callback setup.

```bash
pnpm --filter @fragno-apps/backoffice-rr oauth:test --help
```

### 4. Review and approve in Backoffice

The provider opens `/backoffice/oauth/consent?...`. Review your signed-in account, the client name
and ID, requested OAuth scopes, and callback URL, then choose **Approve** or **Deny**. Better Auth
validates the signed query and owns the callback redirect. No developer-console approval or
`skip_consent` is needed. Return to the local server and start again if the query expired.

Codemode continues to use `/backoffice/device`, with its device-code verification and first-party
access warning. Both approval screens share the design-system authorization presentation, but keep
their protocol-specific loaders/actions.

A successful callback shows **OAuth login succeeded** and the authenticated user's
subject/name/email. The script rejects missing/mismatched browser state, reused callbacks,
issuer/nonce mismatches, and failed exchanges. The test requests only identity scopes: it does not
exchange for a Backoffice execution token or enable organization capabilities.
Registering/installing this client would not change the current external-client execution
restrictions.

## Review and revoke personal OAuth authorizations

Open **Account menu → Authorized applications**, or **Settings → Authorized applications** at
`/backoffice/settings/authorized-applications`. This page requires a live browser session and shows
only that user's grants, including new Codemode device approvals, with client names, IDs, scopes,
and approval timestamps. It is not an organization installation-management page.

**Revoke access** deletes that user's consent, stored access tokens, refresh tokens, and pending or
approved device codes for the selected client. Live consent is checked when minting user OAuth
claims, serving userinfo, and exchanging an OAuth token for Backoffice execution. This prevents an
already-issued OAuth JWT from obtaining fresh execution credentials after revocation. Previously
issued self-contained tokens may still be usable by external verifiers until expiry; already-issued
Backoffice execution JWTs retain their existing maximum 15-minute lifetime.

Device approvals made before consent tracking was added must be repeated once; there is no inferred
or automatic consent backfill. Reauthorizing after revocation requires a new explicit approval.

## System admin app runtime tools

`admin.appsCreate` / `admin.apps.create`, `admin.appsUpdateActions` / `admin.apps.update-actions`,
`admin.appsUpdatePermissions` / `admin.apps.update-permissions`, `admin.appsUpdateTrust` /
`admin.apps.update-trust`, and `admin.appsUpdatePublishers` / `admin.apps.update-publishers` (see
[Trusted publishing](#trusted-publishing)) require the canonical `admin.apps.manage` permission.
`admin.appsList` / `admin.apps.list` requires `admin.apps.read`. All use the existing authorization
kernel and require System context; they are unavailable in organization, project, and user contexts.
No grants are added to ordinary user or organization-member roles.

Creation registers an **existing** Better Auth OAuth client. It does not create credentials or
install the app. Repeating the same declaration returns the same app ID with `created: false`;
changing a declaration through repeated creation fails explicitly. The slug never changes; actions
change only through `admin.apps.update-actions` (see [App actions](#app-actions)), requested
permissions and whether the app asks for
[members' personal workspaces](#members-personal-workspaces) (`--requested-member-reach-json`) only
through `admin.apps.update-permissions`, and trust only through `admin.apps.update-trust` (see
[First-party apps](#first-party-apps)). `--trust-json` defaults to `{"kind":"third-party"}`, and
`--requested-member-reach-json` to `{"kind":"none"}`.

Apps cannot request `account.manage`, `apps.read`, `apps.manage`, or `org.manage`. Those change a
person's account, an organization's apps, or its membership, and only the person acting directly
holds them, never an app acting for them. Grants stored before this rule are still ignored when an
app acts. A first-party app invites people through [provisioning](#provisioning-api) instead.

A third-party app's installations keep the grants their owner approved, so changing its requested
permissions never changes what an installation may do. A permission the app adds applies to an
installation once an owner grants it, through `apps.installations.update` or the install page. A
permission the app removes stays granted until an owner changes the installation's access, which can
then grant only what the app requests. A first-party app's installations follow its request instead
(see [First-party apps](#first-party-apps)).

The slug is the app's permanent, globally unique name: lowercase words separated by `-`, at most 63
characters. Its integration connection is `app#<slug>`, so connection IDs, generated clients, and
automation triggers depend on it. Apps registered before slugs answer to their app ID as the slug;
registering the same client again with a slug names it once. Because those IDs are addresses, an
app's ID is also taken as a slug.

```ts
await admin.appsCreate({
  slug: "accounting",
  oauthClientId: "existing-client-id",
  requestedPermissions: [{ namespace: "events", permission: "emit" }],
});
const page = await admin.appsList({ pageSize: 25, cursor: null });
```

```bash
admin.apps.create --slug accounting --oauth-client-id existing-client-id \
  --requested-permissions-json '[{"namespace":"events","permission":"emit"}]' --format json
admin.apps.list --page-size 25 --format json
```

Registration requires an existing client that allows the `backoffice` scope. The deployment's
Codemode client is rejected: it always receives first-party authority, so an app registered for it
could never act as an app.

Listing defaults to 25 registrations, allows 1–100 per page, and returns `apps`, `nextCursor`, and
`hasNextPage`. Resume using the same page size. Output contains only registry data, never OAuth
credentials or organization installation grants.

## App actions

An app may declare actions: operations it serves on its own server that Backoffice calls through the
`app#<slug>` integration connection. The declaration is `{ "kind": "none" }` (the default) or:

```json
{
  "kind": "endpoint",
  "endpointUrl": "https://ledger.example/backoffice/actions",
  "changeApproval": "installation",
  "actions": [
    {
      "id": "invoices.count",
      "label": "Count invoices",
      "description": "Count the invoices issued in one fiscal year.",
      "inputSchema": { "type": "object", "properties": { "year": { "type": "integer" } } },
      "outputSchema": { "type": "object", "properties": { "count": { "type": "integer" } } }
    }
  ]
}
```

```bash
admin.apps.create --slug ledger --oauth-client-id CLIENT_ID --requested-permissions-json '[]' \
  --actions-json "$(cat ledger-actions.json)"
admin.apps.update-actions --app-id APP_ID --actions-json "$(cat ledger-actions.json)"
```

Endpoints use HTTPS; plain HTTP is accepted only on loopback hosts for development. Input schemas
describe objects, and both schemas must compile with the JSON Schema validator
`integrations.execute` uses (2020-12 or draft-07), so a contract Backoffice cannot enforce is
rejected when declared.

Every change gets a new `actionsRevision`; an unchanged update keeps it. Installing approves the
revision the approver reviewed (`apps.install --actions-revision N`, or the install page, which
shows the actions), and the installation keeps that declaration. With
`changeApproval: "installation"` a later revision waits: the installation keeps calling the actions
it approved, `integrations.get` says a newer revision exists, and an owner or admin approves it with
`apps.installations.approve-actions --app-id APP_ID --actions-revision N` or by passing through the
install page again. Approval names the revision, so a declaration changed since review fails with
`APP_ACTIONS_REVISION_STALE`. `changeApproval: "automatic"` applies every revision immediately,
without approval. Only system administrators register apps, so reserve it for apps they operate.

Calls require `integrations.execute` only. The connection is ready once the app has claimed the
installation; Backoffice validates the input, then the owner's installation object asks Auth to sign
a 60-second token and POSTs the JSON body `{ "type": "action", actionId, input }` with it as the
bearer. `integrations.verify` sends `{ "type": "ping" }` the same way. The token's audience is the
endpoint URL, and its claims carry the installation (app ID, activation, linked account), the scope,
the `actor` (the Backoffice user behind the call, or `installation` for automated calls), a `jti`
usable as an idempotency key, and the SHA-256 of the exact body. A 2xx JSON answer must match the
output schema; any other status fails the call with the answer's `message`.

Apps verify requests with `createAppActionVerifier` from `@leyway/api/v0/app-actions`, which checks
the signature against Backoffice's JWKS, the audience, expiry, and body hash, and parses the body.
Bookkeeping's `workers/backoffice/actions.ts` is a complete endpoint.

## App packages

An app ships agents, files, routes, and event definitions into its users' workspaces as Marketplace
packages, from a Marketplace of its own. Only the app's installations install from it, with
`packages.install` and `visibility: "app"`, into the scopes they reach; people neither browse nor
install it, and it is not public. Each installation of a package is then like any other: the
workspace runs the release it installed until the app installs another version, Backoffice keeps the
package's agents, routes, and event definitions as the release declares them, members cannot change
them, and uninstalling the package removes them. Only the app uninstalls its packages while it is
installed and reaches the workspace: members uninstall the app instead. Once it is uninstalled, or
no longer reaches the workspace, members may uninstall them. A package's files are copied into the
folder it is installed at. An upgrade replaces or removes the files that still match the installed
version, and fails without changes if members edited one, so ship files members only read.
Uninstalling keeps the files. A file at `skills/<name>/SKILL.md` is a skill every agent in the
workspace is offered; one marked `disable-model-invocation: true` is offered to none, so only the
package's agent, whose instructions name its path, reads it (see `app/fragno/pi/README.md`).

A system administrator publishes the app's releases, which the app owns, from their files, which are
text, or the app's CI does as a [trusted publisher](#trusted-publishing):

```bash
admin.marketplace.publish-app-package --app-id APP_ID --slug books-agent --version 1.0.0 \
  --metadata-json "$(cat metadata.json)" \
  --files-json '{".marketplace/installation.json":"{\"agents\":[...]}"}'
```

The listing is `app:<app slug>#<slug>` in the app's Marketplace, so the agents it defines name the
app as their steward's package. Versions are immutable: publishing a published version with the same
files changes nothing, and with other files fails, so a changed package needs a new version.
Publishing is durable; installing a release fails until it is published. The app needs
`packages.install`, plus `packages.read` to follow installs with `packages.status`. Installing needs
none of the permissions the package's agents list: an agent's permissions only narrow the turns of
whoever prompts it.

The app's Marketplace is the `MARKETPLACE` object named `app:<appId>`, since a registered app has no
scope; `marketplaceObject` in `app/fragno/marketplace/owner.ts` addresses every Marketplace.

## Trusted publishing

An app's CI releases the app without an administrator once an administrator trusts it to publish: it
replaces the app's [actions](#app-actions) and publishes its [packages](#app-packages). A publisher
is the GitHub Actions jobs of one repository that run in one of its environments, matched on the
repository's name, in any case, and numeric ID, so a repository created again under the name, or
transferred, is not trusted. Any workflow in the repository may name the environment, so protect it,
for example to the default branch. Setting publishers replaces the list; `[]` trusts none:

```bash
admin.apps.update-publishers --app-id APP_ID --publishers-json \
  '[{"kind":"github-actions","repository":"acme/crm","repositoryId":"123456789","environment":"production"}]'
```

`gh api repos/<owner>/<name> --jq .id` prints the repository ID. `admin.apps.list` shows each app's
publishers; `apps.get` and the other registration reads do not, since who publishes an app is for
administrators.

A publisher calls `POST /api/v0/publishing/<app slug>/<operationId>` with the identity token GitHub
issues a job granted `id-token: write`, for the Backoffice origin as its audience
(`backofficePublishingOperations` in `@leyway/api/v0/publishing`, and
`createBackofficePublishingClient` with `githubActionsIdTokenCredential`). The router
(`app/backoffice-api/publishing-router.ts`) verifies it against GitHub's keys
(`github-actions-oidc.ts`), which it keeps for ten minutes and fetches again at most every 30
seconds for a token naming a key it lacks, then requires one of the app's publishers to match the
job's repository and environment; no other app's publishers reach the app. Then:

- `app.get` reads the registration, so a release can compare what administrators keep with what it
  expects.
- `app.updateActions` replaces the action declaration as `admin.apps.update-actions` does, except
  that it never adds an endpoint or moves it: Backoffice sends signed requests there and hands back
  the answers, so an administrator chooses where. Nor does it start `changeApproval: "automatic"`:
  installations would then run new actions nobody approved. A declaration an administrator made
  automatic stays so, and the publisher's changes then apply to every installation at once; a
  publisher may also make it ask installations.
- `packages.publish` publishes a release as `admin.marketplace.publish-app-package` does, from
  System scope, into the app's own Marketplace only. It answers `requested`, or `published` when the
  release already is.
- `packages.status` follows a publication by the `workflowInstanceId` `packages.publish` answered:
  `publishing`, `published`, or `failed` with why, from the System workflow that publishes it, or
  null when the app's Marketplace has no such publication. A release script polls it before
  deploying the version that installs the release.

Requested permissions, member reach, and trust stay with administrators: a first-party app's
installations follow its request without review, so a publisher changing it would change what every
installation may do. Each change is recorded as a System event from the `publishing` source,
`app.actionsPublished` or `app.packagePublishRequested`, naming the app as its initiator and the job
(repository, environment, ref, commit, run, and actor) in its payload. A retried call that changes
nothing records nothing. `app/backoffice-api/trusted-publishing.scenario.test.ts` covers the flow
and its refusals.

## First-party apps

An app's `trust` says whether Backoffice operates it. Every app is `{"kind":"third-party"}` until a
system administrator says otherwise:

```bash
admin.apps.update-trust --app-id APP_ID --trust-json \
  '{"kind":"first-party","provisioningPermissions":["organizations.provision","organizations.provisionForInvitee","organizations.provisionManaged","organizations.listManaged","projects.provision","invitations.create","invitations.send","invitations.accept"],
    "branding":{"displayName":"Bookkeeping","logoUrl":"https://bookkeeping.example/logo.svg","accentColor":"#2f6f4e",
      "homeUrl":"https://bookkeeping.example","supportUrl":"https://bookkeeping.example/help"}}'
```

A first-party app is part of Backoffice, so:

- **Users are not asked.** `/backoffice/oauth/consent` approves its authorization requests itself,
  through Better Auth's consent endpoint, so the `oauthConsent` row its token endpoint and the
  execution exchange require is recorded as for any approval. `skip_consent` is not used.
- **Users cannot revoke it.** Its consents are not listed under Authorized applications, and
  revoking one is refused.
- **Owners link it without a review.** The install page only asks where to install; the installation
  gets every requested permission over everything the owner has.
- **Its installations follow its request.** Nobody reviewed their grants, so when an administrator
  changes what the app requests, every installation has the new permissions within a minute: the
  installation object reuses the app's registration for at most that long. Installations made before
  this rule keep their stored grants until the app is linked again.
- **Sign-in speaks in its name.** When it sends people to Backoffice, they see its name, logo, and
  color, sign in with a code sent to their email, their password, or GitHub, and get emails in its
  name; see [Auth's README](../auth/README.md#signing-in-through-a-first-party-app). Anyone may sign
  up with a code, even where Backoffice's own sign-up needs an invitation.
- **It may provision**, with the [provisioning permissions](#provisioning-api) it is granted.

Making an app third-party again ends all of this at once, except consents and installations already
recorded; those installations fall back to the grants stored when they were made.

## Provisioning API

A first-party app creates its tenants in Backoffice server to server, e.g. Bookkeeping creating the
Backoffice organization for a new Bookkeeping workspace, and brings its users into them. Each
operation is `POST /api/v0/provisioning/<operationId>` with the app's client-credentials token,
needs the provisioning permission of the same name in the app's trust, and is idempotent: repeating
a call returns what the first one made, with `created: false` where it creates. Calls whose outcome
is unknown can therefore be retried. The contract and a client live in `@leyway/api/v0/provisioning`
and `createBackofficeProvisioningClient`.

| Operation                           | Does                                                                                                                                                                                                    |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `organizations.provision`           | Creates an organization owned by a user who authorized the app, installs the app there with every requested permission, owner-wide, and claims it for the app                                           |
| `organizations.provisionForInvitee` | Creates an organization with no members and a pending owner invitation to an email address, from a user who authorized the app, and installs and claims the app there as `organizations.provision` does |
| `organizations.provisionManaged`    | Creates an organization managed by one where the app is installed, for an invited owner or none, from an owner or admin of the managing organization, and installs and claims the app there             |
| `organizations.listManaged`         | Lists the organizations one where the app is installed manages, where the app is installed too                                                                                                          |
| `projects.provision`                | Creates a project in an organization where the app is installed, as someone acting there who authorized the app                                                                                         |
| `invitations.create`                | Invites an email address to an organization where the app is installed, as someone acting there who authorized the app                                                                                  |
| `invitations.send`                  | Emails a pending invitation in the app's name, linking to the app's page for accepting it                                                                                                               |
| `invitations.accept`                | Accepts an invitation for the user it is addressed to, in an organization where the app is installed                                                                                                    |

- **The app's users.** An app names only Backoffice users who authorized its OAuth client, which
  everyone who signs in to it has. It cannot reach other Backoffice users.
- **Owners who have not signed in yet.** `organizations.provisionForInvitee` invites the owner by
  email instead of naming a user. The inviting user must have authorized the app; they are recorded
  as the organization's creator and the installation's installer, but do not become a member. Until
  the owner accepts, the organization has no members: only the app's installation and the invitation
  reach it. Provisioning it again returns the pending invitation, a new one once it expired, or none
  once it has an owner; another address while one is pending answers `409`. The invitation lasts 48
  hours, as members' own invitations do.
- **Managed organizations.** `organizations.provisionManaged` creates an organization managed by
  another (see [Managed organizations](../auth/README.md#managed-organizations)), such as an
  accounting firm's client. The managing organization must have the app installed, and the acting
  user must own or administer it themselves and have authorized the app; they are recorded as
  creator, installer, and the owner's inviter, and do not become a member. The organization keeps
  its objects where its manager's are. It may have no owner: the managing organization's members
  reach it without one, and its owners and admins invite one later with `invitations.create`.
  Provisioning it again under another managing organization, or an organization the app provisioned
  unmanaged, answers `409`. `organizations.listManaged` pages through a managing organization's
  organizations by ID, keeping those where the app is installed, so a page may hold fewer than asked
  for while more follow; it records no event.
- **The app's identifiers.** Organizations and projects get IDs derived from the app and its
  identifier (`app/fragno/apps/provisioned-id.ts`), so a repeated call finds them by primary key.
  Nothing else records them. A project's ID also derives from its organization, so the same
  identifier in two organizations makes two projects.
- **Only where it is installed.** Projects and invitations are only in organizations where the app
  has an active installation, however it got there. They are made as a user acting there: one of its
  members, or a member of the organization managing it.
- **Invitations stay Backoffice's.** `invitations.create` invites as the member the app names, and
  Better Auth applies that member's current role as when they invite in Backoffice: owners and
  admins invite, and only owners invite owners. Someone acting through the managing organization
  invites with their role there, owners as admins, under the same rules, applied by Auth since
  Better Auth's endpoints serve only members, including its limit of 100 pending invitations per
  organization; while the organization has no owner, they may invite one. The app cannot use
  `org.invitations.create`, which needs `org.manage`. Inviting an address that already has a pending
  invitation returns it when the roles match and answers `409` when they differ. `invitations.send`
  emails one to the address it is for, branded as the app and from the configured sending address
  under the app's name, with a link that must be on the origin of the app's home URL; it sends each
  invitation once, however often the app asks. `invitations.accept` only does what the invited
  person could do themselves: the invitation must be pending and addressed to the user's verified
  email, and an invitation they already accepted returns their membership. It never adds anyone
  else.
- **Uninstalling wins.** If the organization's owners uninstalled the app, provisioning that
  organization again answers `409` instead of installing it again.
- **Audit.** Every completed call is recorded as a System event from source `provisioning`
  (`organization.provisioned`, `organization.provisionedForInvitee`,
  `organization.provisionedManaged`, `project.provisioned`, `invitation.created`, `invitation.sent`,
  `invitation.accepted`), with the app as initiator and the input and result as payload.
  Administrators read them with `events.list` in System context. The event is recorded after the
  operation, so a retry after a failure in between records it again.

Errors use the API's envelope: `400` for an invitation link outside the app, `401` for a missing or
invalid token, `403` for a third-party app, a missing provisioning permission, a user who has not
authorized the app or was not invited, or an inviter whose role does not allow the invitation, `404`
for an organization or invitation where the app is not installed, and `409` for a conflict, such as
an invitation that is no longer pending or an invitee who is already a member.

### Rotating the app's secret

The client-credentials token comes from the app's confidential OAuth client secret. Rotate it when
it may have leaked, and on a schedule:

1. A system administrator runs `admin.oauth-clients.rotate-secret --client-id CLIENT_ID` as the
   client's owner. The old secret stops working at once.
2. Store the new secret in the app (for Bookkeeping,
   `wrangler secret put BACKOFFICE_OAUTH_CLIENT_SECRET`, or `.dev.vars` locally) and redeploy or
   restart it.

Provisioning calls fail with `401` between the two steps, so run them together. Calls are
idempotent, so the app retries whatever failed in between. Tokens issued before the rotation stay
valid until they expire.

## Installation runtime tools

Select an **organization or user context** in the Backoffice terminal or Codemode. The `apps` tool
family is unavailable in System, app, and project contexts. The owner comes from the selected
context and the installation object's scope, never from command input.

| Codemode method                   | Bash command                         | Permission    | Purpose                                            |
| --------------------------------- | ------------------------------------ | ------------- | -------------------------------------------------- |
| `apps.get`                        | `apps.get`                           | `apps.read`   | Review the global app declaration                  |
| `apps.getInstallation`            | `apps.installations.get`             | `apps.read`   | Inspect this owner's installation                  |
| `apps.listInstallations`          | `apps.installations.list`            | `apps.read`   | List active and uninstalled installations          |
| `apps.install`                    | `apps.install`                       | `apps.manage` | Approve explicit permissions and resources         |
| `apps.updateInstallation`         | `apps.installations.update`          | `apps.manage` | Replace approved permissions and resources         |
| `apps.approveInstallationActions` | `apps.installations.approve-actions` | `apps.manage` | Approve the app's current action declaration       |
| `apps.uninstall`                  | `apps.uninstall`                     | `apps.manage` | Clear grants and link; retain installation history |

Active organization members may review declarations and installations. Management additionally
requires an organization `owner` or `admin` role, or global administrator status **and membership in
that organization**. These permissions require an undelegated internal user principal; automation
services cannot approve installations. The kernel resolves app permissions from live Auth state,
including membership, organization roles, global role, and banned status. A still-valid user JWT or
reused tool context does not preserve installation authority after those rights are removed. This
live policy is specific to app management; unrelated operations retain their existing authority
policy and do not acquire an extra Auth lookup.

In a user context, the user manages the apps they installed for themselves; nobody else does, global
administrators included.

Review before approving:

```ts
const app = await apps.get({ appId: "APP_ID" });
// Review app.requestedPermissions and app.actions; OAuth scopes are not installation permissions.
await apps.install({
  appId: "APP_ID",
  grantedPermissions: [{ namespace: "events", permission: "emit" }],
  actionsRevision: app.actionsRevision,
  resourceScope: { kind: "projects", projectIds: ["PROJECT_ID"] }, // default: { kind: "owner" }
});
const page = await apps.listInstallations({ pageSize: 25, cursor: null });
await apps.updateInstallation({
  appId: "APP_ID",
  grantedPermissions: [],
  resourceScope: { kind: "owner" },
});
await apps.uninstall({ appId: "APP_ID" });
```

```bash
apps.get --app-id APP_ID
apps.install --app-id APP_ID --actions-revision 1 \
  --granted-permissions-json '[{"namespace":"events","permission":"emit"}]'
apps.installations.get --app-id APP_ID --format json
apps.installations.list --page-size 25
apps.installations.update --app-id APP_ID --granted-permissions-json '[]' \
  --resource-scope-json '{"kind":"owner"}' --member-reach-json '{"kind":"none"}'
apps.uninstall --app-id APP_ID
```

Install and update inputs require an explicit permission array; `[]` approves no capabilities.
Resources are `{ "kind": "owner" }`, everything the owner has, or
`{ "kind": "projects", "projectIds": [...] }` for current, unarchived projects the owner owns
directly; install defaults to everything, while update requires them so access is never widened
implicitly. Member reach (`--member-reach-json`, [below](#members-personal-workspaces)) defaults to
none on install and is required on update. Installer attribution comes from the authenticated
principal. Neither `installedByUserId` nor an owner is accepted from callers. Duplicate install
cannot change access or replace the installer; use the explicit update command. Reinstallation
retains installation identity, records the newly approving user, and increments `activation`.

Lists default to 25 records, accept 1–100, and return `{ installations, nextCursor, hasNextPage }`.
Resume with the same owner and page size. Bash commands produce readable text by default;
`--format json` returns structured results and `--print installations.0.id` selects a nested field.
Declaration review returns registry metadata and requested permissions, never OAuth credentials.
Installation inspection, listing, and uninstall remain independent of registry availability;
approval and grant updates still require the authoritative declaration.

**Installation approval is not OAuth user consent.** It does not change OAuth scopes or create
credentials. It is the owner-side ceiling for [installed-app execution](#installed-app-execution):
the app may act only within the approved permissions and resources, and when acting for a member,
only within what that member may currently do as well. Uninstall clears grants and any linked
external account and immediately invalidates app-bound credentials, but does not revoke personal
OAuth authorizations.

## Installed-app execution

A registered app exercises its owner's approval either on behalf of a signed-in member or as its
installation:

1. An administrator creates the app's confidential OAuth client with the `backoffice` scope (plus
   identity scopes, `offline_access`, and client credentials as needed) and registers it.
2. An organization owner or admin installs it for the organization, or a user for themselves,
   approving permissions and resources: with the tools above, or through the app-initiated install
   page `/backoffice/apps/install?client_id&redirect_uri&state`, after which the app's server claims
   the installation for one of its own accounts.
3. The app's server obtains an OAuth access token for `resource=<Backoffice origin>`: through the
   authorization-code flow for a member, or the client-credentials grant for the installation.
4. It exchanges that token at `POST /api/backoffice/execution-token` with its owner's scope or an
   approved project, or its own workspace (below), receiving a 15-minute app-bound credential. A
   personal installation acts for its owner only: no one else can authorize it for that scope.
5. It calls the versioned API (`POST /api/v0/scopes/:scope/<operationId>`) with that credential,
   e.g. with `createBackofficeApiClient` from `@leyway/api/v0/client`.

Every protected operation resolves the installation live. Acting for a member requires the member's
current permissions **and** the installation's grants; acting as the installation requires its
grants. Either way the target must be inside the approved resources. Narrowing access, removing the
member, banning the user, or uninstalling affects already-issued credentials immediately. Each
reinstall increments `activation`; credentials and app-started work from an earlier activation never
revive. Installation management is never available to an app.

### Allocating usage

An app labels the work of a request with whom it is for by sending the `Leyway-Allocation` header,
or with `client.allocate({ paths }).call(...)`: a path per axis it groups usage by, such as its
customer, their project, and the task, `{ client: [customerId, projectId, taskId] }`. Everything
that work starts inherits the allocation, and the usage it records stays on the payer's ledger,
labelled. With `billing.readAllocations` (formerly `billing.read`, which still grants it), the
installation reads its own allocations back with `billing.allocations.branch`, one node of its tree
and its children at a time. See [allocation](../billing/README.md#allocation).

### Members' personal workspaces

An organization's installation may also reach its members' personal workspaces, `user:<memberId>`,
when the app acts for that member: for example `context.user(<memberId>).integrations` from work in
the organization, or an API call on the member's scope with the member's org-bound credential. It
reaches the workspace itself only, never the member's projects or another person's workspace, and
never as the installation acting on its own. There the app has the installation's granted
permissions, as everywhere it reaches; the member's own permissions apply too, as always when an app
acts for someone. Two decisions are needed, and both are resolved on every call:

- **The organization** lets the app ask its members, with the installation's `memberReach`
  (`{ "kind": "consenting" }`, or `{ "kind": "none" }`). Only an app that requests it
  (`requestedMemberReach`) may be given it, and only by an organization; installs default to none. A
  first-party app's organization installations follow its request, as its permissions do.
- **The member** lets the app in for that organization, at
  `/backoffice/apps/<appId>/member-reach/<orgId>`, and sees and stops it under **Settings →
  Authorized applications**. The member decides only whether the app may enter, not what it may do;
  the organization decides that. Letting it in holds for the installation the page showed them, and
  is refused if the organization reinstalled the app since; after a reinstall the member decides
  again. Stopping needs only their own consent, so it works after the app stops asking, the
  installation is gone, or they left the organization. Only the member themselves decides; an
  impersonating administrator is refused. The page tells the member that the work stays in the
  organization: people there who can see it read what it finds in their workspace, and people who
  can change it can make it act there.

A member who leaves the organization is no longer reached. The kernel admits a member's workspace
beyond the credential's scope only for calls whose permissions it checks there, so nothing that
checks none runs in it. Agent watch sockets are refused there: a socket is authorized only when it
opens, so it could not stop when the member does. Denials tell the member where to decide.

Workflows and agents in the organization, which its members can change, run as the member: what runs
for them there can act in their personal workspace. The consent page says so.

The member stopping it, the organization turning `memberReach` off, or uninstalling stops running
work at its next call; letting it in again lets it continue. What members allow lives in their own
`APP_INSTALLATIONS` object, keyed by app and organization.
`app/backoffice-api/installed-app-member-reach.scenario.test.ts` covers the flow.

### App workspaces

Each installation also gives the app a workspace of its own, the scope `app:<owner>:<appId>` (e.g.
`app:org:<orgId>:<appId>` or `app:user:<userId>:<appId>`), where it keeps its data for that owner:
store entries, files, events, routes, and workflows. It exists while the installation is active,
regardless of the approved resources, and only that app's credentials reach it. Data survives
uninstalling, so a reinstall picks up where the app left off.

The workspace is private. An owner's credential does not reach it, and events fired there only
trigger the workspace's own routes; to make the owner react, the app fires into the owner's scope.
People with a role in an owning organization, or the owning user, may read the workspace, at
`/backoffice/dashboard/app/org:<org-slug>:<appId>` or
`/backoffice/dashboard/app/user:<userId>:<appId>`, but not change it. Organization internals,
integrations, and publishing as the organization are not available from a workspace.

App-bound credentials have a distinct JWT audience and cannot be used where user credentials are
accepted. Events use source `app:<appId>` and persist actors that keep the app's restrictions for
automation started from them. See [`../auth/README.md`](../auth/README.md#installed-apps) for the
endpoint, install, and claim contracts, and `apps/bookkeeping` for an example app.

`app/fragno/runtime-tools/families/apps.scenario.test.ts` exercises both Codemode and Bash through
real Auth and installation SQLite storage, including approval lifecycle, authenticated attribution,
member versus manager authority, live revocation with request snapshots, strict inputs, owner
isolation, scope restrictions, and pagination after object restart.

## Commands and transaction boundaries

```ts
const registry = runtime.objects.apps.singleton().commands;
const installations = runtime.objects.appInstallations.for(owner).commands;
```

| Object   | Command                                                                                                                                                                                                                                    | Registry access                                           |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------- |
| Registry | `registerApp`, `updateAppActions`, `publishAppActions`, `updateAppPermissions`, `updateAppTrust`, `updateAppPublishers`, `getApp`, `getAppByOAuthClientId`, `getAppBySlug`, `getAppPublishing`, `listApps`, `listFirstPartyOAuthClientIds` | Own local database                                        |
| Owner    | `installApp`                                                                                                                                                                                                                               | Resolve declaration and projects before local transaction |
| Owner    | `updateInstallationAccess`                                                                                                                                                                                                                 | Resolve declaration and projects before local transaction |
| Owner    | `approveActions`, `getAppConnection`                                                                                                                                                                                                       | Resolve declaration before local reads and writes         |
| Owner    | `callAppEndpoint`                                                                                                                                                                                                                          | Resolve declaration, then sign through Auth and send      |
| Owner    | `claimInstallation`                                                                                                                                                                                                                        | None                                                      |
| Owner    | `getInstallation`, `listInstallations`, `uninstallApp`                                                                                                                                                                                     | None                                                      |

Slugs are immutable, and apps cannot be deleted in this scaffold. Requested permissions change in
place, and each installation stores the grants its owner approved. Action declarations change by
revision; each installation stores the declaration it approved, so a registry change never widens
what an installation calls without approval (except `changeApproval: "automatic"`). Installation
setup, grant updates, and action approval fetch the authoritative declaration before opening the
owner's transaction. There is **no cross-object transaction or foreign key**. Global app disablement
requires an explicit coordination policy before being added.

Routine authority reads, installation lists, and revocation remain local to the customer object.
They do not depend on registry availability, except that a first-party installation's grants come
from its app's registration, read at most once a minute. This is command-level independence; the
single-process Node host still restores known objects at startup, and its startup failure policy is
not changed by this split.

## Persistence invariants

- OAuth client references are unique in the global registry.
- Each owner database has at most one installation per app ID.
- Grants use canonical Backoffice permissions and cannot exceed the app declaration.
- An installation approves exactly the action revision its approver reviewed; `approvedActions` is
  `null` before any approval (earlier installations, and after uninstall).
- Duplicate registration or installation cannot silently enlarge declarations or grants.
- Grant updates are explicit; duplicate install does not change installer attribution.
- Uninstall clears grants and the linked external account but retains identity. Reinstall reuses
  that identity, records the newly approved access and installer, and increments `activation`.
- An installation links at most one external account; linking a different one requires uninstalling.
- `ownerId` was `organizationId` while only organizations installed apps. Renaming it kept every
  existing installation, whose stamp was already its organization's ID.
- Resources are stored as `resourceProjectIds`: `null` is everything the owner has, otherwise a
  non-empty project list.
- Installer membership removal does not delete an organization-owned installation.
- Local absence checks, row-version checks, and unique indexes guard concurrent mutations.
- All database reads precede mutation; timestamps come from database time.
- Registry cursors are bound to the primary index, direction, and page size. Installation cursors
  additionally bind the owner.

Domain failures return `{ ok: false, error: { code, message } }`. Invalid RPC input fails before
orchestration or domain services; unexpected infrastructure failures propagate.

`workers/app-installations-object.scenario.test.ts` exercises both production object behaviors
through real SQLite, including owner isolation, object and full-runtime restart, and local reads and
revocation after the real registry connection fails. New installation approvals and grant changes
fail closed during that outage.

`app/fragno/runtime-tools/families/admin-apps.scenario.test.ts` exercises both Codemode and Bash
against Auth and registry SQLite storage, including client existence, malformed declarations,
idempotence, live administrator removal, scope restrictions, pagination, and restart.
