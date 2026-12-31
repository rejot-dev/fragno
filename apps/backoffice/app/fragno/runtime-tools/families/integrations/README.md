# Integrations

The registered `integrations` tools provide scope-bound discovery, setup, and execution over
existing service-owned configuration. They do not own credentials, binding records, or setup-attempt
history.

API, inbound webhooks, MCP, GitHub, Telegram, Resend, email addresses, Workers AI, and Connector are
implemented sources. Codemode and terminal commands use the same contracts, runtime, and
permissions. Every source's connections are exposed only through `integrations.*`; the former
standalone tool families and the generated `mcp_<server>` codemode providers have been removed.
Typed access is a generated client module instead (see below). All sources retain their underlying
Fragments, Durable Objects, ownership, and configuration controls.

## Public surface

- `discover()`: services and known named setup targets, including unconfigured services.
- `list({ cursor })`: one page of configured `connections` with deterministic IDs. Sources list in
  parallel; a source that fails is skipped and named in `unavailableSources`, unless the page
  resumes that source's cursor, which fails so the caller can retry it.
- `get({ connectionId })`: saved configuration, authorization, and available evidence; no live
  check. Its `settings` are the stored values that are not secret, shaped like the source's
  reconfigure input, so a replacement can change one value without the caller knowing the rest; null
  when the source takes no replacement or nothing is stored. Each source projects them through
  `settings()` and never reads secrets back.
- `actions({ connectionId })`: supported actions with authoritative input/output JSON Schemas. Each
  action's `validation` is `checked`; `input-checked` when the service validates input and the
  output schema only describes its answer (Connector); or `unchecked` with a reason when its source
  publishes schemas that cannot be validated faithfully.
- `execute({ connectionId, actionId, input, unchecked })`: invoke the exact live action with JSON
  input/output. An unchecked action runs only with `unchecked: true` and skips validation; the flag
  changes nothing for checked or input-checked actions.
- `generateClient({ connectionId, out })`: write a `.js` module under `/workspace` with one
  JSDoc-typed function per action, each calling `execute`, so codemode and saved modules import
  typed calls. It renders from `actions`, so every source gets clients without source-specific code;
  the types snapshot the contracts at generation time. A connection whose service gives
  `instructions`, as MCP servers do, has them in a comment at the top, attributed to the service.
  Generation replaces only a file whose header marks it as generated. Workflow instances pin the
  saved modules they import when created.
- `verify({ connectionId })`: explicit supported live checks, returning timestamped evidence.
- `setup({ kind: "check", connectionId })`: read current source-owned setup requirements.
  `setup({ kind: "input", connectionId, input })` submits direct JSON values to the same operation.
  Setup never replaces stored configuration or credentials.
- `reconfigure({ kind: "check" | "input", connectionId, ... })`: the same check/input shape, for
  replacing an existing connection's configuration or credentials. A missing connection is `blocked`
  and needs setup. After a submission, continue with setup checks until ready.
- `disconnect({ connectionId, confirm })`: remove source-owned configuration and credentials.
  `confirm` repeats the address. The result is `disconnected` or `not-configured`; the address stays
  valid for a later setup.
- `backfillConnectionEvents()`: record every listed connection's current state as an
  `integrations.connection.*` event, for connections created before sources reported their state.
  Each source answers through `state()`, the same state its own events report; a disabled webhook
  endpoint, for example, is unavailable although its configuration is complete. Event IDs are stable
  per connection, state, and label, so a rerun records nothing for unchanged connections but records
  a renamed connection, or one recorded before events carried labels. A connection whose service
  presents itself, as MCP servers do, is also recorded as described when that differs from what is
  recorded. A removed source records nothing as it goes, so its connections' last `ready` or
  `unavailable` events would stand indefinitely. The backfill also reads each connection's latest
  recorded state, and records `connection.disconnected` for one at an address no registered source
  claims. That event's ID names the state it closes, so a rerun records it once.

Ready and unavailable events carry the connection's label, its `name` and `authMethod` as `list()`
reports them, so the Integrations and Dashboard pages read connections from local events without
calling sources. Disconnections carry none; views keep a removed connection's earlier label, and
fall back to its address for events recorded before labels. A rename that leaves the state unchanged
records no event; a backfill picks it up.

Each source declares setup, reconfigure, and disconnect as `supported` or `unsupported`; an
unsupported operation fails with its reason. `connect` and `continueSetup` are not registered. There
is no reference object, caller scope argument, binding name, or retained setup ID. Configuration is
not proof of working credentials; setup-ready is not blanket health, and discovery never authorizes
an action.

## Deterministic connection IDs

An ID has the form `namespace#local-id`. The namespace routes to its registered owner; the suffix is
preserved as source identity, including case and additional `#` characters. It is never slugified or
interpreted as a scope selector. These are scoped addresses, not global identities or bearer tokens.

`backoffice#telegram` names the selected scope's existing singleton configuration slot. It works
before setup, survives object/runtime recreation and credential replacement, and remains a valid
slot address after existing configuration controls reset its credentials. It is not an independently
named or revocable binding. Another scope's use of the same address names that other scope's
configuration, not the first scope's credentials.

Implementations declare exact ID claims or whole namespace claims. Registration rejects duplicate
claims and overlapping exact/namespace claims before exposing any operation. Sources may publish
only the addresses they own. This is code-owned routing metadata, not a persistent reservation
store.

If native identity is only unique within another source instance, its local address must include
that qualifier losslessly. Sources are not implemented by merely reserving their prefixes; unknown
addresses fail closed.

### API addresses

API owns the `api` namespace in organization, user, and project scopes; system scope has no API
store. `api#<slug>` names the API Fragment connection with exactly that slug in the selected scope.
Resolution preserves the suffix exactly, without trimming or case changes, so connections created
before slug validation remain addressable. Creating a connection accepts only canonical slugs, which
the Fragment enforces: a letter or digit, then letters, digits, `.`, `_`, or `-`.

Discovery publishes one `api` service with `multiple` cardinality and no setup targets: slugs are
caller-chosen, so there is no fixed slot to advertise. Choosing `api#<slug>` before setup is the
preassigned name that exists before authorization. Every listed connection uses
`integrationId: "api"`; no provider is inferred from a base URL hostname. An address whose
connection does not exist still resolves, reporting missing configuration, so setup can create it.

Connect offers only the catalog providers the agent can set up this way.
[Catalog coverage](catalog-coverage.md) lists the providers left out and the auth the API
integration cannot express yet.

### MCP addresses

MCP owns the `mcp` namespace in organization, user, and project scopes, the same scopes as its
store. `mcp#<slug>` names the MCP Fragment server with exactly that slug. Resolution preserves the
suffix exactly; registration accepts only the Fragment's canonical slugs: a lowercase letter or
digit, then lowercase letters, digits, or `-`. Discovery publishes one `mcp` service with `multiple`
cardinality and no setup targets, and every listed server uses `integrationId: "mcp"`. The Fragment
lists every server in one read, so listing returns a single page.

### Webhook addresses

The webhook source owns the `webhook` namespace in the API store's scopes. `webhook#<endpointId>`
names the API Fragment's inbound webhook endpoint with exactly that ID, which is also the event
source its reclassified deliveries use. Resolution preserves the suffix exactly; setup accepts only
the API slug alphabet for new endpoints and refuses IDs that a Backoffice capability already
declares as an event source, so an endpoint cannot take over `github` or `telegram` events.
Discovery publishes one `webhook` service with `multiple` cardinality, no setup targets, and the
`api.webhook.received` event, which the API service therefore no longer lists. The Fragment lists
every endpoint in one read, so listing returns a single page; drafts created on the native page are
unconfirmed and resolve only by address.

### Telegram and Resend addresses

`backoffice#telegram` and `backoffice#resend` name the selected scope's existing configuration slot.
Telegram has a bot in every scope, including system. Resend has an account per organization, and in
system scope the same address names the platform account Backoffice sends its own email through,
such as email verification. Each keeps its native configuration page.

Telegram and Resend have no permissions of their own. Their object routes, which serve both the
integration actions and the native pages, require `integrations.execute`; configuration reads and
the read-only live checks require `connections.read`.

### Email addresses

`backoffice#email` is a person's one address at `INBOUND_EMAIL_DOMAIN`, in user scopes only: three
random words, such as quiet-amber-falcon@ley.run. Backoffice draws the words
(`app/fragno/mailbox-address.ts`), so nobody can claim a name like `support` or guess an address to
spam; only support gives a person an address with a name they choose. The platform Resend account,
in System's Resend object, receives mail for the whole domain, and its Resend Fragment keeps a
mailbox per owner: the user scope's current address, unique per owner, and every address ever
issued, so none is issued twice. Discovery reports the service unavailable outside a user scope or
without the domain setting.

A person keeps one address for good, so nobody can gather addresses. Setup with `{}` draws an
address the first time, drawing again when one was issued before, and afterwards resumes the same
one. Disconnect pauses delivery. Reconfigure is unsupported: support gives a person an address, or
replaces theirs, with `admin.email.assign-address --user <id> [--name <name>]`, at the name or at
three random words. A replaced address receives nothing. The Resend Fragment announces each mailbox
change through a durable hook, triggered in the transaction that makes the change, and System's
Resend object records it as the connection's state event, so a failed recording retries instead of
leaving the Integrations views behind. The connection's actions read the mailbox first, so they need
`connections.read` besides `integrations.execute`.

Email that Resend delivered to a mailbox's current, unpaused address becomes an `email`
`message.received` event in its owner's scope, on `backoffice#email`, with the address it arrived
at; an email to several people's addresses becomes one event for each of them. Routing reads the
address Resend delivered to, not the To header, so a forwarded email reaches the address it was
forwarded to. Mail at any other address records nothing. The event carries metadata and up to 16,000
characters of the plain-text body; the connection's `message.get` reads the whole message and
`attachment.get` returns a short-lived Resend download URL, both for any email that arrived at one
of the person's addresses, including replaced ones. The sender is an external `sender` identity that
never links to a user, because anyone can write any From address.

The address also sends, from the platform account, which has the domain verified for sending, and
only to recipients who asked for its email. `message.sendToSelf` sends to the person's verified
account email, read from Auth at each send, with workspace files of at most 1 MB together attached.
`message.reply` answers an email the address received, and the Resend Fragment decides whom: only a
sender whose DKIM or DMARC passed, at its From address and never a Reply-To; so nobody can make an
address write to a third party by forging a From header or naming one as Reply-To. Replies need
`email.send`, which a route's grants name explicitly, so routes that only read email cannot send.
Both check the owner's monthly `email.sent` limit first; the fragment's durable hook records each
queued email on the owner's ledger. Mail goes out as "Name via Leyway" from the address, with a
footer naming Leyway, in plain text. Delivered, bounced, and complained statuses become `email`
events in the owner's scope. A complaint suspends the address's sending, not its receiving, until
support runs `admin.email.resume-sending --user <id>`; `admin.email.suspend-sending` stops it by
hand.

### Workers AI address

`backoffice#workers-ai` names the platform's Workers AI. Backoffice runs it on its own Cloudflare
account, so setup, reconfigure, and disconnect are unsupported. The connection is configured when
the deployment has the `AI` binding, which the runtime config's `workersAi` reports, so discovery,
listing, inspection, and actions never wake PiManager; Node has no binding. PiManager runs and bills
it, so it exists only in PiManager's scopes: organization, user, project, and system, not an app
workspace. Discovery reports it unavailable otherwise, with the reason, and listing omits it.

The source's curated models, now only `@cf/cloudflare/clairic`, are its actions, each named by its
model. Their contracts are written in `workers-ai-clairic.ts`, not taken from Cloudflare: Cloudflare
publishes every answer value as an untyped `{}`, since its type depends on the field's `type`, which
only a union keyed on it can express. The contract follows Clairic's live answers, which also carry
properties its published schema omits, such as `confidences` on number and date lists. Owning the
contract means it can fall behind Clairic, so `verify` reads the schema Cloudflare's public model
documentation publishes for each model, without credentials and once per PiManager object, and fails
naming every field type or field option Clairic accepts that the contract lacks.

Invocation validates the input against the contract, then runs the model through PiManager under
`models.run`, which spends the organization's money, so integration access alone does not allow it.
PiManager records each run on the scope owner's ledger by the `cf-ai-neurons` header, Cloudflare's
unit of billing: `ai.neurons` in milli-neurons, `ai.cost.total` at Cloudflare's list price of $0.011
per thousand neurons, and a `workers-ai.runs` count. A run without the header fails unbilled rather
than guess its cost. A model the account cannot run fails as `WORKERS_AI_UNAVAILABLE`, other errors
as `WORKERS_AI_FAILED`, and an output that fails its contract fails after the run was billed.
Parsing the output drops properties the contract does not name, so callers always get its exact
shape.

### Connector addresses

Connector is registered only in user scope. Its namespace contains compact, reversible base64url
encodings of source selectors, not encoded setup state:

`connector#n_<token>` selects the exact project ID, provider configuration ID, and connection name.
The address works before OAuth assigns an account ID and resumes through the Fragment's named
lookups. Setup starts replace the name's earlier requests, so a name matches several accounts or
requests only after concurrent starts or starts from before replacement existed; setup offers a
replacing start for such a name, and ordinary resolution fails rather than guessing.

Copy opaque addresses from discovery and listing; do not base64-encode the old JSON array. The
canonical encoder in `connector-connection-id.ts` packs lowercase canonical UUIDs into 16 bytes and
preserves every other component as a UTF-8 JSON string. A flags byte identifies packed UUIDs; JSON
strings are NUL-terminated, since JSON escapes embedded NUL and lone UTF-16 surrogates. The entire
payload uses unpadded base64url. Two UUID selectors and the name `gmail` produce a 67-character
address.

Whitespace, case, quotes, Unicode, and additional `#` characters inside source components remain
unchanged; uppercase UUID spellings use the lossless string representation, not normalization.
Malformed and noncanonical encodings, including padding, fail closed. Old JSON-array addresses are
not aliases. Tokens are reversible, not encrypted, and introduce no lookup or alias store. No
address contains a user selector: the established execution scope owns every read. The same address
in another user's scope selects that user's source, not the original user's data.

Discovery groups provider configurations by their authoritative service IDs, such as `gmail`, rather
than publishing `connector` as a service. It offers the service ID as a preassigned name for each
provider as a concrete setup target, followed by every name with a saved request, pending and ended
ones included, so a connection started elsewhere stays reachable before its account is confirmed.
Reading requests needs `connections.manage`; without it, discovery offers only the preassigned
names. The service ID is a source alias, not a reservation, generated account ID, or facade-owned
binding. Setup input `{ start: true, connectionName }` on any target of a provider starts that name
instead, and its progress names the other address; the registry accepts setup progress for another
address only when the same source owns it. Configured listing publishes each account under its named
address. The integrations overview titles a Connector connection by its service, adding the name
only when it differs from the service.

Listing always forwards exactly one native page and its cursor.

### App addresses

The app source owns the `app` namespace in organization and project scopes. `app#<slug>` names the
organization's installation of the registered app with that slug, which the registry resolves to the
app ID; the slug never changes, so addresses and generated clients stay valid; the app declares its
actions in its registration (see [App actions](../../../apps/README.md#app-actions)). Discovery
publishes one `app` service with `multiple` cardinality, no setup targets, and no events. Listing
forwards one page of the organization's installations and keeps those with callable actions in the
selected scope, each under its app's slug; in a project, the installation's resources must include
it. `integrations.get` explains the rest: no installation (including an unknown slug), a project
outside it, an app that has not claimed it, or a newer declaration awaiting approval.

Setup, reconfigure, and disconnect are unsupported because installation is the setup: the `apps.*`
tools and the install page own that lifecycle. The actions are the declaration the installation
approved, or the current one when it is automatic, and are all checked. Invocation validates the
input, then the organization's AppInstallations object signs the request through Auth and POSTs it
to the app; a 2xx JSON answer is validated against the output schema and any other status fails with
the app's `message`. `verify` sends a signed ping. Calls need only `integrations.execute`; the app
sees the caller in the token's `actor` claim and enforces its own rules.

The AppInstallations Fragment fires a durable hook from every installation change: install,
reinstall, access update, action approval, the app's claim, and uninstall. The hook names every
scope the change touched, before and after it: the organization for a whole-organization
installation, otherwise each project. The object then records each scope's
`integrations.connection.*` state from the committed installation, so the Integrations page lists
the connection and automations react to it. Leaving a scope's resources or uninstalling records
`disconnected`. Registry changes to an automatic declaration record nothing until the next
installation change.

## Service-owned setup

Telegram setup with `{ kind: "check" }` reads current configuration without contacting the provider
or writing credentials. Missing credentials return `needs-input`, an authoritative input schema, and
`secretFields: ["botToken"]`. Requested input is validated and saved through the existing
configuration command. If already configured, setup returns `ready` without replacing the existing
token, even if new input was supplied.

In the terminal, omitting `--input-json` checks current requirements; providing it submits the JSON
value directly, without a `response` or `values` wrapper. JSON `null` is a submission, not a check
sentinel. Sources validate submissions against their current requirements; Telegram requires an
object containing `botToken`, so null, scalars, and arrays are rejected when configuration is
missing. Empty or malformed flag values fail rather than silently becoming checks. `--response-json`
is not an alias. Codemode uses explicit `kind: "check"` / `kind: "input"` variants to preserve the
same distinction.

There is no private continuation state in the shared interface. Setup can resume across requests or
object restarts by reading the source again. Resetting configuration makes the same address request
input again. Concurrent submissions retain the existing store's write semantics; the facade does not
promise reservations, exactly-once setup, or permanently retained terminal outcomes.

Connector named setup first reads the exact account and saved request. A pending request is
refreshed: native refresh may persist gateway-confirmed consent in the Fragment, but never starts
consent, trusts caller confirmation, executes a provider action, or writes facade state. A pending
request returns `needs-authorization` with its link, and serial repeat submissions reuse it instead
of starting another one. A request the refresh confirms makes the name `ready`, as does an existing
account.

A name without an account returns `needs-input` with the source-owned schema `{ start: true }` and
no secret fields. When the name's latest request ended, the instructions give the reason: the
gateway's error for `failed`, expiry for `expired`, or, for a `connected` request whose account
reauthorization moved to another name, that the name has no account now. Names matching several
accounts or requests say so. Explicit input starts the native OAuth route with a server-selected
return URL and `replace: true`: the Fragment deletes the name's earlier requests, and when the new
consent confirms, its account replaces the name's others. A deleted request never binds, so consent
through an abandoned link cannot add an account beside the replacement's. The ended attempt's reason
reaches the caller in the check before the start, not afterwards.

Connector reconfigure runs the same flow for a name that has an account: a check returns
`needs-input`, and `{ start: true }` starts replacing consent while the current account keeps
working. Setup checks report the pending replacement as `needs-authorization` until it confirms or
ends; an ended replacement leaves the name `ready` with its old account.

Every start's return URL names its connection: `<scope>/oauth/callback/<local connection ID>`.
Connector's return-URL allowlist requires that one segment to decode as a canonical connection ID,
and the shared callback rule for API and MCP is unchanged. The gateway returns to that exact path
and appends its own query, which is not authenticated, so neither the path nor the query binds an
account. When the browser carries the owner's Backoffice session, the return refreshes that one
name's pending request, exactly as its setup check would, and lands on the connection with
`oauth=success`, or `oauth=error` and the gateway's message for a failed or expired attempt. A
confirmation that fails lands on `oauth=error` with a generic message, never on a request to finish
authorizing. An anonymous return, one whose consent is still pending, and the bare callback of links
issued before returns named connections only navigate with `oauth=returned`.

The return URL is on Leyway's public origin, unless the start names `returnOrigin`: another origin
the app is served on (`BACKOFFICE_APP_ORIGINS`), such as `app.leyway.com` beside `leyway.com`. The
Connect wizard names the origin it runs on, so consent returns where the person is signed in;
agents' starts name none. The allowlist accepts a return on any of the app's origins.

Concurrent starts can still create multiple remote links and saved requests: alias is not an
idempotency key, and no lock, cleanup, or exactly-once promise is introduced. A lost upstream
response or unsuccessful local save is not claimed to be recoverable by name. Account-ID setup
reports ready only for an existing locally confirmed account; it cannot invent a pre-authorization
account ID.

API setup reads the Fragment's sanitized auth status, never secrets or tokens. A missing connection
returns `needs-input` with flat auth variants beside `baseUrl` and an optional `name`; `type`
selects `none`, `bearer`, `basic`, `client_credentials`, `oauth`, or `apiKey`, and `secretFields`
names `token`, `password`, `clientSecret`, and `key`. An `apiKey` connection sends its key in the
header, query parameter, or top-level JSON body field its `location` and `parameter` name, and its
settings repeat both, since neither is secret. A body key needs a JSON object body, so GET requests
and requests without one fail before reaching the provider.

`integrations.requestInput` collects secrets without passing them through the conversation. It
checks that every requested field is one of the check's `secretFields` and absent from the given
input, then starts `/static/automations/integration-input.workflow.js`, shows its form card in the
agent's reply, and notifies the agent when it ends. The workflow submits the input and the entered
secrets as setup or reconfigure and returns the progress. The variants are derived from the
Fragment's own auth schemas. Input cannot choose the slug, owner scope, or OAuth callback: the
address supplies the slug and the server selects the scope's public callback. That callback is fixed
per scope, so the `needs-input` and `{ start: true }` instructions state it before any OAuth app
exists, and `needs-authorization` instructions repeat the one embedded in the link. Without a
configured public origin, the instructions report OAuth as unavailable and non-OAuth setup still
works. Submission creates the connection. If a concurrent creation wins, setup reports that
connection's state instead of overwriting it.

Non-OAuth submissions become `ready` without contacting the provider. Submitting an OAuth
configuration also starts consent, since the submission is already explicit; if starting fails, the
connection remains and the next check asks for `{ start: true }`. A pending, unexpired link is
persisted by the Fragment, so checks resume it across requests and object restarts and never start
another flow. Several pending links can exist, such as after concurrent starts; any of them
completes the same connection, so this is not treated as ambiguity. An expired link, or an expired
access token without a refresh token, returns `needs-input` for `{ start: true }`, never a terminal
state. The new link then takes precedence over the unusable tokens, so it resumes like any pending
link. The Fragment reads only the newest live state through `idx_oauth_state_pending`, never the
retained history of used and expired states. Ready connections ignore setup submissions and never
replace credentials.

Clearing a connection's auth through the Fragment keeps the auth mode. A bearer connection then asks
for a new token. Basic, client-credentials, and OAuth connections whose configuration was cleared
are `blocked`, naming `integrations.reconfigure`. Concurrent OAuth starts are harmless extra pending
links; setup promises no exactly-once consent.

API reconfigure accepts the same flat variants as setup and replaces the connection in place through
the Fragment's `PUT /connections/:slug/configuration`: base URL, name, auth mode, and credentials
change together, while the slug and creation time stay. Replaced credentials drop their tokens and
pending OAuth links, since those belong to the old client. An OAuth replacement starts consent at
once. For an OAuth connection whose client is still stored, `{ reauthorize: true }` restarts consent
with that client and discards the stored tokens. Discarding them makes completion observable: status
stays pending, and setup resumes the link, until the new consent's callback arrives. The trade-off
is that requests fail until consent completes, which suits the revoked-access case it exists for.
Changing scopes or endpoints is a full replacement. API disconnect deletes the connection with its
secrets and OAuth state.

Telegram and Resend setup register this deployment as the provider's webhook, so `ready` also means
the provider accepted it. Telegram saves the bot before registering: a rejection returns `blocked`
with Telegram's message, since sending works but received messages will not arrive. Resend registers
first and saves nothing on rejection, returning `needs-input` with Resend's message. Resend's
webhook origin is the deployment's public base URL, so setup is `blocked` without one; a tunnel URL
is set through the native page. Verify asks each provider where it delivers events and fails unless
that is this deployment.

Telegram and Resend reconfigure replace the stored configuration through the same command setup
uses, and disconnect resets that configuration. Connector reconfigure consents again under the same
name, as described in service-owned setup. Its disconnect deletes the name's accounts and requests,
so an abandoned link never binds, and the Fragment's `onConnectionDeleted` hook records
`disconnected`. A durable hook then deletes the accounts at the gateway, which drops their
credentials, retrying failures. Consent that confirmed one of those accounts, even under another
name, fails instead of binding it; fresh consent gets a new account and reconnects.

MCP setup follows API setup with the MCP Fragment's auth modes: `type` selects `none`, `bearer`,
`client_credentials`, or `oauth` beside `endpointUrl` and an optional `name`, and `secretFields`
names `token` and `clientSecret`. An OAuth submission registers the server and starts consent.
Servers with dynamic client registration register the callback themselves. For servers without it,
the submission includes `clientId` and `clientSecret`; the Fragment stores them and reuses them on
every later start. When the server's OAuth discovery or client registration rejects a start, setup
is `blocked` with that remedy and never echoes the server's error. Pending links, expiry, native
credential resets, and `{ reauthorize: true }` behave as for API. Reconfigure replaces the server in
place through `PUT /servers/:slug/configuration`, which also drops the registered OAuth client and
discovery state, since they belong to the old endpoint. Disconnect deletes the server.

Webhook setup has no URL field, so the URL travels in text: `needs-input` instructions, inspection
`nextSteps` until a delivery is accepted, and the `endpoint.describe` action. The URL is fixed per
scope and endpoint ID, so setup states it before anything is stored. A submission is the complete
contract, with `auth` nested because apiKey's own `name` would collide with the display name;
`secretFields` therefore names dotted paths. It activates the endpoint, and an existing draft is
completed in place. Active endpoints are `ready`; disabled ones are `blocked`, naming reconfigure.
Reconfigure patches the complete contract and activates the endpoint; `auth: { type: "keep" }` keeps
the stored secrets. Disconnect deletes the endpoint and its secrets, but the event source, catalog
entries, and routes that name it stay, so setting the address up again restores the flow. Readiness
follows whether the endpoint accepts deliveries: creation reports `ready` or `unavailable`, writes
that change it report the new state, and deletion reports `disconnected`.

A passive endpoint cannot be probed, so its only check is `delivery.received`, built from the
Fragment's record of the latest accepted and rejected request since the configuration last changed.
Inspection and verify report the same evidence. A rejection needs no credentials, so a failed check
is a diagnosis, not proof that the provider is misconfigured.

MCP `ready` means auth is usable, not that tools are known. The Fragment discovers tools in a
background refresh after credentials are stored or consent completes, so actions can be empty
briefly. The same refresh caches what the server publishes about itself. A tool call that finds it
changed queues another, and writes no cache itself, as calls in parallel would conflict over it. The
Fragment reports a change to it, which is recorded as `connection.described`: its title,
description, website, and icon, as `mcpConnectionProfile` bounds them. Pages read the profile from
that event, like a connection's label, so Connect asks no source for it. Only sources record it:
`events.fire` refuses it, and ingestion refuses one a route forwards or reclassifies, as only the
source knows the server's address to check the icon against. Replacing the endpoint clears it until
the new server is reached. Requests Connect writes to the agent name the connection by its address,
never by its title. It is separate from `connection.ready` so that learning an icon runs no
automation again. Icons must be `https:` and on the server's host, or one above or below it, and
browsers load them from there without a referrer; Backoffice keeps no copy. Instructions reach
agents only through a generated client, and a tool's annotations as its action's `hints`. All of it
is the server's own claim, so nothing decides permissions or validation by it. Setup does not wait
for that refresh: a failed refresh records no outcome, so a pending state could never resolve.
Inspection says when tools have not been discovered, and verify discovers them on demand.

A future source without preassignable names or another authoritative pre-authorization identity
needs an explicit interface decision. Do not invent an account ID, encode private continuation state
in a public token, or add an integrations-owned attempt store to fit it into named setup.

## Implementation boundary

- `integration-contracts.ts`: canonical public schemas and inferred types.
- `integration-tools.ts`: the nine tools, Bash adapters, and scope-bound runtime contract.
- `integration-implementation.ts`: connection ID claims, explicit setup capability, and resolved
  request-local connection operations. No binding/setup generics or shared private state schemas.
- `integration-registry.ts`: claim ownership, source dispatch, and composite cursor pagination.
- `integrations-runtime.ts`: production source assembly and public operation dispatch.
- `telegram-integration.ts`, `resend-integration.ts`: existing scope configuration, webhook checks,
  and actions over internal clients.
- `workers-ai-integration.ts`: the platform's curated Workers AI models as checked actions, run and
  billed through PiManager.
- `workers-ai-clairic.ts`: Clairic's typed contract and its drift check against Cloudflare's schema.
- `connector-connection-id.ts`: canonical, lossless base64url encoding of native Connector
  selectors.
- `connector-integration.ts`: user-owned native requests/accounts, source-qualified addresses,
  provider allowlists, authoritative catalog validation, and read-only profile evidence.
- `api-integration.ts`: scoped API Fragment connections, exact slug addresses, sanitized auth
  status, resumable OAuth, and the generic `request` action. Its OAuth callback comes from
  `../../runtime-public-scope.ts`, which the webhook source shares for its URLs.
- `webhook-integration.ts`: the API Fragment's inbound webhook endpoints, their URL in setup text,
  and delivery evidence as the only check.
- `mcp-integration.ts`: scoped MCP Fragment servers, exact slug addresses, sanitized auth status,
  resumable OAuth, one action per cached server tool, and live tool listing as verification.
- `integration-action-json-schema.ts`: compiles source-published action schemas for MCP, failing
  closed on contracts validation would weaken.

An implementation can describe multiple services and owns listing, source-local resolution, and any
supported setup. Setup capability is `supported` or `unsupported`, never an optional method.

Resolution establishes the selected connection and execution authority. It returns identity plus
bound `inspect`, `actions`, and `verify` operations. Inspection is lazy: actions must not acquire an
extra configuration-read requirement merely because the runtime resolved their target. Action
handlers capture authority and the private locator for this request; callers cannot supply a
different invocation context. None of these closures is persisted or returned through the public
tools.

Action metadata and invocation remain coupled. Input/output use JSON values only, including scalars,
arrays, and null. Binary fields are schema-declared integer byte arrays (0–255), converted
privately. Result contracts retain domain and asynchronous semantics; a no-payload result is null.
There is no second persisted dispatcher or handwritten duplicate contract.

Connector acquires only this provider configuration's allowed catalog actions. Input contracts must
explicitly declare an object root; unsupported transport shapes fail discovery instead of
advertising an unusable action. Its actions are `input-checked`. Execution skips the catalog:
reading it takes about as long as the action, and the gateway itself refuses input that fails the
published input schema, or an action it doesn't have, before calling the provider. That refusal is a
400 (404 for an unknown action) naming what to fix, such as `input.maxResults: must be integer`, so
callers don't retry it. Execution returns the provider payload as the gateway relays it, not the
native execution-ID envelope, and without checking it against the published output schema: catalogs
relay answers that carry more than they declare, such as Google Calendar's event `etag`, and a
failed check would come only after the action had run.

API publishes a read-only `connection.describe` action returning the stored slug, name, base URL,
auth mode, connection status, and sanitized auth status, so callers can build request paths relative
to the base URL. API also publishes a `request` action whose contracts are the Fragment's own
request and result schemas, plus one body the Fragment does not know: `{ type: "blob", key }`, the
key of the scope's own blob, for uploading a file. Under `upload.read` on the key, Backoffice turns
it into the Fragment's `{ type: "url", url, contentType }` body: a presigned download URL for the
blob, with its content type. The API object reads that URL and streams it to the provider with its
length, so the bytes pass through neither the run nor Backoffice. Callers may also give a `url` body
themselves. Either goes only in a POST, PUT, or PATCH. The slug comes from resolution; input naming
another connection is rejected. The full native envelope is returned, including `ok: false` upstream
HTTP errors and `CONNECTION_NOT_FOUND` after a deletion race. Validation failure of the output
happens after the request has run, and requests are never retried automatically.

MCP publishes one action per tool in the Fragment's tool cache, with the tool name as its ID and its
own input schema. Its output schema is the Fragment's result envelope,
`{ isError, content, structuredContent }`; when the tool declares an output schema, the published
schema is a union on `isError` whose successful branch references the tool's schema, embedded under
`$defs` with its local references rebased. A tool error is a result the caller sees, not a thrown
failure; auth, transport, and protocol failures throw. Successful `structuredContent` is validated
against the tool's output schema, in its own dialect, when it declares one. A tool whose input or
output schema cannot be validated is published as an unchecked action with its raw input schema and
the plain envelope as output, rather than with a weaker contract presented as checked; inspection
names it. Running it requires the caller's `unchecked: true`. Connector instead fails the whole
catalog, since its catalogs are curated.

Source schemas without an explicit dialect use JSON Schema 2020-12; draft-07, which MCP SDK servers
publish, is also accepted and validated as draft-07. Other explicit dialects, unresolved references,
and unsupported dynamic-reference/vocabulary semantics fail before actions are published.
Self-contained ordinary references are supported; no remote schema fetch or inferred output contract
is introduced.

The registry reads sources in registration order (API, webhooks, MCP, GitHub, Telegram, Resend,
Workers AI, apps, then Connector in user scope) and combines every source that finishes into the
same page. A page ends only at a source that returns its own next cursor, so each source's page size
still bounds the result and nothing is materialized beyond those pages. The opaque cursor identifies
that source and its unchanged cursor. An unknown source or malformed cursor fails rather than
silently restarting. Pagination never changes execution scope or grants access.

## Codemode usage

In an organization-scoped provider, supply a requested bot token and message a reachable chat:

```ts
const target = { connectionId: "backoffice#telegram" };
let setup = await integrations.setup({ ...target, kind: "check" });
if (setup.status === "needs-input") {
  setup = await integrations.setup({
    ...target,
    kind: "input",
    input: { botToken },
  });
}
if (setup.status !== "ready") throw new Error("Telegram setup is not ready.");

const connectionId = setup.connectionId;
const actions = await integrations.actions({ connectionId });
const checked = await integrations.verify({ connectionId });
const sent = await integrations.execute({
  connectionId,
  actionId: "messages.send",
  input: {
    chatId,
    text: "Hello",
    parseMode: null,
    disableWebPagePreview: false,
    replyToMessageId: null,
  },
});
```

In a user-scoped provider, select a discovered service target and explicitly start consent:

```ts
const services = await integrations.discover();
const target = services.find((service) => service.id === "gmail")?.setupTargets[0];
if (!target) throw new Error("No Gmail setup target is available.");
let setup = await integrations.setup({
  kind: "check",
  connectionId: target.connectionId,
});
if (setup.status === "needs-input") {
  setup = await integrations.setup({
    kind: "input",
    connectionId: target.connectionId,
    input: { start: true },
  });
}
// If needs-authorization, complete browser consent. A later invocation checks the same scoped ID.
if (setup.status === "needs-authorization") return setup;
if (setup.status !== "ready") throw new Error("Gmail setup is not ready.");
return await integrations.execute({
  connectionId: target.connectionId,
  actionId: "gmail.search_threads",
  input: { query: "is:unread" },
});
```

In any organization, user, or project scope, choose a slug for a custom HTTP API:

```ts
const target = { connectionId: "api#billing" };
let setup = await integrations.setup({ ...target, kind: "check" });
if (setup.status === "needs-input") {
  setup = await integrations.setup({
    ...target,
    kind: "input",
    input: {
      type: "bearer",
      name: "Billing",
      baseUrl: "https://billing.example.com",
      token,
    },
  });
}
// OAuth configurations return needs-authorization; check the same address after consent.
if (setup.status !== "ready") return setup;
return await integrations.execute({
  ...target,
  actionId: "request",
  input: { method: "GET", path: "/v1/invoices", body: { type: "empty" } },
});
```

## Terminal usage

Each command supports `--help`, `--format json` / `--json`, and `--print <selector>`. Setup and
action `--input-json` accept any JSON value; each source/action validates its own shape.
`--connection-id` is a scalar string, not a JSON reference.

The dashboard starts a fresh shell per submission, so these commands do not depend on shell
variables from earlier submissions. In an organization scope:

```sh
integrations.discover
integrations.setup --connection-id 'backoffice#telegram' --format json

# If needs-input, replace the placeholder with the requested bot token.
integrations.setup --connection-id 'backoffice#telegram' \
  --input-json '{"botToken":"YOUR_TELEGRAM_BOT_TOKEN"}' \
  --format json

integrations.list --print connections.0.connectionId
integrations.get --connection-id 'backoffice#telegram'
integrations.actions --connection-id 'backoffice#telegram' --format json
integrations.verify --connection-id 'backoffice#telegram' --format json
integrations.execute --connection-id 'backoffice#telegram' \
  --action-id messages.send \
  --input-json "$(cat /workspace/message-input.json)" \
  --format json
```

The input file contains a chat ID the bot can reach and the message fields `actions` reports.

In a user scope, first discover and copy the real project/provider target. The illustrative token
below encodes `project-1`, `gmail-provider`, and `gmail`; replace it with the discovered target.
Each submission is independent:

```sh
integrations.discover --json
integrations.setup --connection-id 'connector#n_ACJwcm9qZWN0LTEiACJnbWFpbC1wcm92aWRlciIAImdtYWlsIgA' --json
integrations.setup --connection-id 'connector#n_ACJwcm9qZWN0LTEiACJnbWFpbC1wcm92aWRlciIAImdtYWlsIgA' \
  --input-json '{"start":true}' --json

# Complete browser consent, then check the same source-backed address.
integrations.setup --connection-id 'connector#n_ACJwcm9qZWN0LTEiACJnbWFpbC1wcm92aWRlciIAImdtYWlsIgA' --json
integrations.execute --connection-id 'connector#n_ACJwcm9qZWN0LTEiACJnbWFpbC1wcm92aWRlciIAImdtYWlsIgA' \
  --action-id gmail.search_threads --input-json '{"query":"is:unread"}' --json
```

## Authority and evidence

Umbrella `integrations.read`, `.manage`, and `.execute` apply at the tool boundary. Setup,
reconfigure, disconnect, and verification require manage. Generating a client requires read and
`upload.modify`, since it writes a workspace file; the generated functions call `execute`. No source
has permissions of its own: every receiving object authorizes the same three operations.
Configuration reads, listing, resolution, inspection, setup checks, and live checks require
`connections.read`; submitted or replaced configuration, OAuth starts, reauthorization, and
disconnect require `connections.manage`; actions require `integrations.execute`. Both caller and
receiving-object checks use the original execution authority; no roles gain grants.

Reading a pending authorization link requires `connections.manage`, not read: a pending link carries
the callback state, so a reader could otherwise complete consent with their own provider account.
Resolution reads the connection, so execution also needs `connections.read`; Connector reads the
account and provider contract before invoking an action. Request and tool resources carry the slug
and path or tool name for caller-side policy and audit.

Connector verify performs a read-only provider profile request. Success proves that request, not
message access, action scopes, or provider-wide health. Evidence is timestamped and sanitized;
profile data and server credentials are not included, and subsequent inspection remains not-checked.
Receiving-object denials remain execution errors, including when authority is revoked after
resolution.

MCP verify lists the server's tools through the Fragment's refresh route, which also updates the
tool cache and may store refreshed tokens; both stay in the source. A passed check reports the tool
count and does not prove any tool works; a failed check names only the failing stage, since refresh
errors can echo server responses.

API verify returns the current inspection with no checks. The Fragment declares no live verification
operation, so verification makes no provider request, acquires no token, and persists no health. A
provider-specific check would need a separately justified source capability.

Concrete scenarios use real temporary SQLite, runtime/kernel authority, registered Codemode and Bash
tools, object restarts, authorized object HTTP, and real route handlers. External transport is a
stateful local HTTP gateway for Connector, a local HTTP and OAuth provider for API, in-process MCP
servers from `@fragno-dev/mcp-fragment/testing` for MCP, and signed requests to the public receive
route for webhooks. Scenarios cover claim conflicts, deterministic and exact addressing, both
permission layers, owner isolation, setup without handles, in-place replacement, reauthorization,
confirmed disconnects, retained OAuth history, ambiguity, source pagination, binary/query transport,
live contracts, output failures without retries, and sanitized verification evidence.
