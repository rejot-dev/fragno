# Integrations: how Backoffice talks to other services

Every outside service an agent or a workflow uses, from Gmail to a customer's own HTTP API, is a
connection behind one set of tools, `integrations.*`. Each kind of connection is a source: API,
inbound webhooks, MCP, GitHub, Telegram, Resend, email addresses, Workers AI, apps, and Connector,
which reaches OAuth providers through OOMOL's hosted gateway. The tools are the same for every
source; each source owns its own credentials, setup, and actions.

This document is the high-level map. The contract details, address formats, and setup rules live in
`app/fragno/runtime-tools/families/integrations/README.md`.

## The big picture

```mermaid
flowchart LR
  subgraph Callers
    CM["Codemode<br/>integrations.* globals"]
    TERM["Terminal<br/>integrations commands"]
    UI["Integrations pages"]
  end

  subgraph Facade["Integrations facade (per request, in the caller's scope)"]
    TOOLS["Tools<br/>integration-tools.ts"]
    REG["Registry<br/>integration-registry.ts"]
  end

  subgraph Sources
    API["API<br/>api#slug"]
    WH["Webhook<br/>webhook#id"]
    MCP["MCP<br/>mcp#slug"]
    BUILTIN["GitHub, Telegram, Resend,<br/>email, Workers AI, apps"]
    CONN["Connector<br/>connector#n_token<br/>(user scope only)"]
  end

  subgraph Owners["Where the state lives"]
    APIF["API Fragment"]
    MCPF["MCP Fragment"]
    PCO["PROJECT_CONNECTOR object<br/>project-connector-fragment"]
  end

  OOMOL["OOMOL gateway<br/>/v1/saas/..."]
  PROVIDER["Gmail, Outlook, ..."]

  CM --> TOOLS
  TERM --> TOOLS
  UI --> TOOLS
  TOOLS --> REG
  REG --> API & WH & MCP & BUILTIN & CONN
  API --> APIF
  WH --> APIF
  MCP --> MCPF
  CONN --> PCO
  PCO -- "project key" --> OOMOL
  OOMOL -- "user's OAuth token" --> PROVIDER
```

| Concern                                | Code                                                                      |
| -------------------------------------- | ------------------------------------------------------------------------- |
| Public schemas                         | `app/fragno/runtime-tools/families/integrations/integration-contracts.ts` |
| The tools and their terminal adapters  | `integration-tools.ts`                                                    |
| Address ownership, dispatch, paging    | `integration-registry.ts`                                                 |
| The source interface                   | `integration-implementation.ts`                                           |
| Which sources run in which scope       | `integrations-runtime.ts`                                                 |
| Connection state events                | `integration-events.ts`                                                   |
| One file per source                    | `*-integration.ts` in the same folder                                     |
| Connector's Fragment and gateway calls | `packages/project-connector-fragment/src/`                                |
| Connector's routes and permissions     | `app/fragno/project-connector.ts`                                         |
| Connector's Durable Object             | `workers/project-connector-object.ts`                                     |
| Integrations pages                     | `app/routes/backoffice/integrations/`                                     |

## One surface, many sources

A caller never talks to a source directly. It names a connection by its address, `<source>#<id>`,
and calls one of the tools:

- `discover`, `list`, `get`: which services exist, which connections are configured, and what is
  stored for one of them.
- `setup`, `reconfigure`, `disconnect`: the source's own flow to create, replace, or remove a
  connection. OAuth sources answer `needs-authorization` with a consent link.
- `actions`, `execute`: the connection's actions with input and output JSON Schemas, and running
  one.
- `generateClient`: a typed `.js` module with one function per action, which saved workflows import.
- `verify`: an explicit live check that returns timestamped evidence.

The registry finds the source that claims the address and resolves the connection in the caller's
scope. The scope, not the address, decides whose data an address reaches: the same Connector address
in another person's scope selects that person's account. Sources list in parallel, and the registry
combines their pages behind one opaque cursor.

A source implements listing, resolution, actions, and verification, and declares setup, reconfigure,
and disconnect as supported or unsupported. Shared code stores no credentials, binding records, or
setup state: everything a source needs is read again from its own store on each request.

## Connector: OAuth providers through OOMOL

Connector is the source for OAuth providers such as Gmail, Google Calendar, and Outlook. OOMOL's
hosted gateway holds the OAuth clients and each user's tokens; Backoffice holds which accounts each
person has and calls the gateway with its project key.

```mermaid
sequenceDiagram
  participant C as Codemode
  participant S as Connector source
  participant O as PROJECT_CONNECTOR object
  participant G as OOMOL gateway
  participant P as Provider (Outlook)

  C->>S: integrations.execute({ connectionId, actionId, input })
  S->>O: POST /accounts/:accountId/actions/:actionId<br/>(as the caller, integrations.execute)
  O->>G: executeRaw(externalUserId, actionId, input,<br/>providerConfigId, connectedAccountId)
  G->>G: check input against the action's schema
  G->>P: request with the user's OAuth token
  P-->>G: response
  G-->>O: output
  O-->>S: output
  S-->>C: output, unchecked against the output schema
```

### The layers

Each layer talks only to the one below it:

| Layer                      | Code                                                                      | Owns                                                        |
| -------------------------- | ------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Connector source           | `app/fragno/runtime-tools/families/integrations/connector-integration.ts` | addresses, setup, published actions, permission checks      |
| `PROJECT_CONNECTOR` object | `workers/project-connector-object.ts`, `app/fragno/project-connector.ts`  | one Durable Object per scope, its SQLite, route permissions |
| Connector Fragment         | `packages/project-connector-fragment/src/routes.ts`, `schema.ts`          | routes, tables, and hooks                                   |
| Gateway client             | `packages/project-connector-fragment/src/project-connector-client.ts`     | every call to OOMOL                                         |

Connector exists only in user scope, because provider accounts belong to a person. An organization's
Connector object serves only the catalog, which its API-key providers are set up from.

### Configuration and identity

The object configures the Fragment only when `OOMOL_CONNECTOR_BASE_URL` and `OOMOL_PROJECT_API_KEY`
are set:

- `OOMOL_CONNECTOR_BASE_URL` is the gateway's origin followed by `/v1`.
- `OOMOL_PROJECT_API_KEY` is Backoffice's project key. It connects accounts, runs actions, and
  deletes accounts.
- `OOMOL_CONNECTOR_CATALOG_API_KEY` reads OOMOL's catalog of action definitions. It is optional and
  has different authority, so neither key ever stands in for the other. Without it, accounts still
  work, but a configuration with allowed actions fails discovery with `catalog_not_configured`.
- `OOMOL_CONNECTOR_WEBHOOK_SECRET` is the project webhook's `whsec_` secret, which signs trigger
  deliveries to `/api/connector-webhook`. Without it, deliveries are refused with `503` and OOMOL
  retries them. See [Provider events through Connector triggers](adr/0001-connector-triggers.md).

OOMOL knows a person as `externalUserId`. The object derives it from its own Durable Object ID, so
no caller can choose whose accounts it acts for.

### What Backoffice stores

OOMOL keeps the OAuth clients and tokens. The Fragment keeps only which accounts belong to whom:

| Table               | Holds                                                                                                                                                       |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `connectionRequest` | one consent attempt: provider configuration, service, connection name, authorization URL, expiry, and state (`initiated`, `connected`, `failed`, `expired`) |
| `connectedAccount`  | a confirmed account under a connection name. Its ID is OOMOL's connected account ID                                                                         |
| `deletedAccount`    | every account a disconnect removed, so a late consent can never bind it again                                                                               |

### Connecting an account

```mermaid
sequenceDiagram
  participant B as Browser
  participant O as PROJECT_CONNECTOR object
  participant G as OOMOL gateway
  participant M as Provider (Microsoft)

  B->>O: POST /connection-requests<br/>{ providerConfigId, connectionName, returnUri, replace }
  O->>G: connect.oauth(externalUserId, ...)
  G-->>O: request ID, authorizationUrl, expiresAt
  O->>O: save the request as initiated
  O-->>B: authorizationUrl
  B->>M: consent, through OOMOL
  M-->>B: redirect to <scope>/oauth/callback/<connection ID>
  B->>O: POST /connection-requests/:requestId/refresh
  O->>G: getConnectionRequest(requestId)
  G-->>O: connected, connectedAccountId
  O->>O: save the account under the name,<br/>fire onConnectionReadinessChanged
```

- The start checks the return URL against `allowedReturnUrls`, and checks that the gateway's answer
  names the same person, connection name, and configuration.
- `replace: true` deletes the name's earlier requests in the same transaction, so an abandoned
  consent link finds nothing to bind.
- The gateway does not report consent or revocation. Backoffice notices them only when it refreshes
  a request: on the OAuth return, or on a setup check. The refresh reads the gateway in
  `afterRetrieve`, inside the route's one retrieval and one mutation round.
- A refresh that confirms an account in `deletedAccount` marks the request `failed` instead.
- When a name gains or loses its account, the `onConnectionReadinessChanged` hook records an
  `integrations.connection.*` event in the scope's Automations.

### Discovering actions

A configuration's actions come from two reads:

1. `GET /v1/saas/oauth/provider-configs` with the project key lists the project's provider
   configurations: `id`, `service`, `effectiveScopes`, `proxyAvailable`, and `actionIds`, the
   configuration's allowlist.
2. The catalog key reads the service's whole catalog. The client keeps only the allowlisted actions,
   in allowlist order, with their input and output schemas. An allowlisted action missing from the
   catalog fails discovery.

The allowlist is set per configuration at OOMOL. An action OOMOL adds to its catalog reaches
Backoffice only once the configuration allows it.

The source publishes each action as `input-checked`, and refuses any whose input schema is not an
object, since the execution route accepts only objects.

### Running an action

1. The source decodes the address into project, configuration, and connection name, finds the
   account, and checks that the action belongs to the account's service.
2. It calls `POST /accounts/:accountId/actions/:actionId` on the object as the caller, which needs
   `integrations.execute`.
3. The route checks that the account belongs to this person and, again, that the action belongs to
   its service: pinning the configuration turns off the gateway's own service check.
4. The client calls
   `executeRaw(externalUserId, actionId, input, { providerConfigId, connectedAccountId })`, which is
   `POST /v1/saas/actions/{actionId}`.
5. The gateway checks the input against the action's schema and calls the provider with the person's
   token.

A refused input comes back as `INVALID_ACTION_INPUT`, 400 or 404 for an unknown action, naming the
field to fix, so callers do not retry it. Every other gateway failure is
`PROJECT_CONNECTOR_ERROR`, 502.

### Disconnecting

`DELETE /connections/by-name` deletes the name's requests and accounts, records the accounts in
`deletedAccount`, and fires `onConnectionDeleted`. After the commit, the `deleteGatewayAccount` hook
calls `DELETE /v1/saas/connected-accounts/{id}` so OOMOL drops the token. Durable hooks retry it,
and the gateway accepts repeated deletes.

### Talking to the gateway

| Call                                             | Through                                                         |
| ------------------------------------------------ | --------------------------------------------------------------- |
| Connect, read a request, read a profile, execute | `ProjectConnector` from `@oomol-lab/connector`                  |
| List provider configurations, delete an account  | `fetch` to `/v1/saas/...`, since the SDK has no method for them |
| Catalog providers and actions                    | the SDK's `Connector.catalog`, with the catalog key             |

Every call runs without retries and under one timeout. Direct calls refuse redirects, so the project
key never follows one to another host.

### Limits

Connector can only do what OOMOL's catalog offers and the configuration allows. Backoffice calls the
gateway's actions and connection routes, not its proxy, `POST /v1/saas/proxy/{service}`, which the
project SDK does not wrap. OOMOL's triggers do not run on hosted connections, so no provider event
reaches Backoffice through Connector. A provider event, such as a new email, has to be polled
through an action. OOMOL's documentation now describes hosted triggers;
[Provider events through Connector triggers](adr/0001-connector-triggers.md) proposes using them.

## The other sources

- **API**: Backoffice's own HTTP connections, with an API key or Backoffice's own OAuth client, in
  organization, user, and project scopes. One generic `request` action and a `connection.describe`
  action. The `request` action can send a blob as its body; see
  [Files through integrations](files-through-integrations.md). Connect offers the catalog providers
  listed in `app/routes/backoffice/integrations/working-catalog-providers.ts`.
- **Webhook**: the API Fragment's inbound endpoints. Each delivery becomes an `api.webhook.received`
  event that automations can start from.
- **MCP**: remote MCP servers, one action per cached tool, with the tool's own schemas.
- **GitHub, Telegram, Resend, email addresses, Workers AI, apps**: built-in services over
  Backoffice's own clients. Telegram, GitHub, and email also bring events in.

## Events

Each source reports a connection's state, `ready` or `unavailable`, and a removal as
`integrations.connection.*` events. The Integrations and Dashboard pages read connections from these
local events instead of calling every source. Inbound data from a service, such as a webhook
delivery or a Telegram message, arrives as an event of that source, and automations subscribe to it
like any other event.

## Testing

Every source has a scenario test beside it, `*-integration.scenario.test.ts`. Connector's tests run
against a fake gateway,
`packages/project-connector-fragment/src/testing/project-connector-test-gateway.ts`, set up through
`app/fragno/runtime-tools/families/project-connector-scenario.test-utils.ts`.

## Proposal: custom requests on every Connector connection

Status: proposed, not built.

### Why

A Connector connection can only run the actions OOMOL's catalog defines and the provider
configuration allows. When an agent needs an endpoint the catalog lacks, such as an Outlook
message's attachments, the only path today is a change to OOMOL's catalog, a release, and an
allowlist change at OOMOL. The OAuth account that could make the call already exists.

OOMOL's gateway already offers a proxy, `POST /v1/saas/proxy/{service}`: it sends one request to the
provider with the connected account's token. Each provider configuration reports whether it supports
this as `proxyAvailable`, which discovery already reads and drops.

### What

Every Connector connection whose configuration has `proxyAvailable: true` publishes one more action,
`request`, owned by the source rather than the catalog. Its contract is the API source's `request`
action, so agents and generated clients use one shape for every custom HTTP call:

- Input: `method` (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`), `path` relative to the provider's API,
  `query`, `headers`, and `body` (`empty`, `json`, or `text`).
- Output: `{ ok, response: { status, statusText, headers, body }, error }`. An upstream error status
  is a result with `ok: false` and `HTTP_ERROR`, not a thrown failure, so callers can read the
  provider's message.

Because Backoffice owns this contract, the action is `checked`, unlike the catalog's `input-checked`
actions. Its description says paths are relative to the provider's API base URL, with Outlook's
`/me/messages` as the example, until the live test settles the base URL (see Decisions).
`statusText` is always empty: the gateway does not report it.

```mermaid
sequenceDiagram
  participant C as Codemode
  participant S as Connector source
  participant O as PROJECT_CONNECTOR object
  participant G as OOMOL gateway
  participant P as Provider (Outlook)

  C->>S: integrations.execute({ connectionId, actionId: "request", input })
  S->>O: POST /accounts/:accountId/proxy<br/>(as the caller, integrations.execute)
  O->>G: POST /v1/saas/proxy/outlook<br/>{ providerConfigId, userId, connectedAccountId,<br/>request: { endpoint, method, query, headers, body } }
  G->>P: request with the user's OAuth token
  P-->>G: response
  G-->>O: { status, headers, data }, meta { executionId, service }
  O-->>S: response envelope
  S-->>C: { ok, response, error }
```

### Changes by layer

| Layer             | Change                                                                                                                                                                                                                                                                                                                                  |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Gateway client    | A `proxy(account, request)` method in `project-connector-client.ts`. The SDK's project API has no proxy, so it extends `sendProjectConnectorSaas` to `POST` with a JSON body, keeps redirects refused, and checks that `meta.service` matches the account. It runs with the proxy's own timeout and response bound; see Gateway limits. |
| Fragment          | A `POST /accounts/:accountId/proxy` route beside the action route: the same ownership check, one gateway call, and no writes. Malformed requests fail as `INVALID_PROXY_REQUEST`; gateway failures as `PROJECT_CONNECTOR_ERROR`.                                                                                                        |
| Backoffice object | The route's permission in `app/fragno/project-connector.ts`: `integrations.execute`, as for actions. An organization's object refuses it, like every account route.                                                                                                                                                                     |
| Connector source  | `connector-integration.ts` keeps `proxyAvailable` from discovery and adds the `request` action to the connection's actions when it is true.                                                                                                                                                                                             |
| Tests             | The fake gateway in `project-connector-test-gateway.ts` answers the proxy route; scenario tests cover a request, an upstream error status, a configuration without proxy, and another person's account.                                                                                                                                 |
| Agent skill       | `content/static/skills/configuring-integrations/SKILL.md` tells agents when to reach for `request`; see below.                                                                                                                                                                                                                          |

The route stays within Fragno's limits: one retrieval round for the account, no mutation, and one
gateway call.

### Agent skill

Agents learn how to use connections from the `configuring-integrations` skill. Its "Use the
connection" section covers typed actions and the API source's `request`, but says nothing about a
Connector connection's `request`. The skill changes in the same pull request as the action, never
before: an agent told about `request` would call it on connections that lack it.

A new subsection under "Use the connection", after "Direct API connections". This was the draft; the
skill now holds the shipped text:

> ### Open Connector connections
>
> Prefer the connection's catalog actions: their schemas are typed and checked. When none covers the
> task, such as reading an Outlook message's attachments, use the connection's `request` action if
> it lists one. It sends one call to the provider's own API with the connected account, and takes
> and returns the same shapes as a direct API connection's `request`. Its description names the
> provider's base URL; build `path` relative to it from the provider's API documentation.
>
> - A connection without `request` in its actions cannot make custom calls; tell the user.
> - Do not send `Authorization` or other credential headers: the gateway adds the account's token.
> - The account's OAuth scopes still limit what a call may do. A `403` names a missing scope;
>   reconnect with the scope, or tell the user.
> - Obtain the user's instruction before a request that writes or sends, as for any action.
> - Responses decode as JSON or text. Ask for a provider's JSON form of a file, such as Microsoft
>   Graph's base64 `contentBytes`, rather than a binary download.

### Gateway limits

Today every gateway call shares one 10-second timeout, `PROJECT_CONNECTOR_TIMEOUT_MS` in
`project-connector-client.ts`, and the client reads each answer whole with `response.json()`, with
no size bound. That suits account and catalog calls, not a proxy call that returns a file. The proxy
gets its own limits; every other call keeps the current ones:

| Limit         | Today               | Proxy calls | Why                                                                                                                                                    |
| ------------- | ------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Timeout       | 10 s for every call | 120 s       | A large attachment takes longer than 10 s to come through two hops. 120 s is the API source's largest `timeoutMs`.                                     |
| Response size | unbounded           | 48 MiB      | A 25 MB attachment is about 34 MB as base64 `contentBytes`. A bound fails a larger answer clearly instead of exhausting the Worker's 128 MB of memory. |

The response is read in bounded chunks and refused with `proxy_response_too_large` past the limit,
before it is parsed. Decoding `contentBytes` happens once, in the override.

OOMOL's gateway has its own response cap and timeout. Backoffice's limits only help once OOMOL's are
at least as large; see the questions for OOMOL below.

### Rules checked before the gateway

- `path` must start with `/`. The hosted gateway also accepts absolute URLs; Backoffice refuses
  them, so a request cannot carry the token to another host.
- No authentication headers: `authorization`, `proxy-authorization`, `cookie`, `host`, or
  `x-api-key`. The gateway adds the token itself.
- Bodies are JSON or UTF-8 text. Query values are strings.

### Limits

- Responses are JSON or text. Binary bodies, such as Graph's `$value` for an attachment, are out of
  scope: the open-source runtime refuses them on hosted connections, and whether the hosted gateway
  returns them base64-encoded is unconfirmed. A provider's JSON form usually covers the need; Graph
  returns an attachment's bytes as base64 `contentBytes` from
  `GET /me/messages/{id}/attachments/{attachmentId}`.
- A proxy response is bounded by Backoffice's limits below and by OOMOL's own cap, which answers
  `proxy_response_too_large` and is not documented.
- The request can do anything the account's OAuth scopes allow. For Outlook that includes sending
  and deleting mail.

### Overrides: Leyway-owned actions

The proxy also lets Backoffice define its own actions for a Connector service. An override is a
typed action, written in Backoffice under the provider's action namespace, that runs one or more
proxy calls. Agents and generated clients see it as an ordinary action.

```text
outlook connection's actions =
    OOMOL catalog actions, as the configuration allows
  + Backoffice overrides for "outlook"    outlook.list_attachments, outlook.get_attachment
  + request                               the raw proxy
```

- **Add or replace.** An override whose ID the catalog lacks adds an action. One with a catalog
  action's ID replaces it, for when OOMOL's version is broken or too narrow. If OOMOL later ships an
  action with an override's ID, the override keeps winning until we delete it.
- **Checked.** Backoffice owns an override's contracts, so its output is validated like any
  `checked` action.
- **Only with the proxy.** Overrides are published only when the configuration has `proxyAvailable`;
  otherwise the connection would list actions it cannot run.

The proxy stays the Fragment's primitive; overrides are Backoffice product code:

```text
app/fragno/runtime-tools/families/integrations/
  connector-overrides.ts           service to override actions; merges them over the catalog
  connector-overrides/outlook.ts   outlook.list_attachments, outlook.get_attachment
  connector-integration.ts         actions() and runAction() consult the overrides
```

An override is a definition from `checkedIntegrationActionDefinition` and a `run(input, proxy)`,
where `proxy` calls `POST /accounts/:accountId/proxy` for the resolved account. Building the
provider request from the input and the output from the provider response are pure functions; `run`
only sequences the proxy calls. In `connector-integration.ts`, `actions()` merges the service's
overrides over the catalog actions, and `runAction` sends an overridden action ID to its `run`
instead of the gateway's action route.

#### First overrides: Outlook attachments

| Action                                                      | Microsoft Graph call, through the proxy                                                            | Output                                                                                                                            |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `outlook.list_attachments` `{ messageId }`                  | `GET /me/messages/{id}/attachments?$select=id,name,contentType,size,isInline,lastModifiedDateTime` | `{ attachments: [{ id, kind, name, contentType, size, isInline }] }`; `kind` is `file`, `item`, or `reference` from `@odata.type` |
| `outlook.get_attachment` `{ messageId, attachmentId, key }` | `GET /me/messages/{id}/attachments/{attachmentId}`                                                 | `{ key, name, contentType, size }`: the decoded `contentBytes`, stored as the blob `key`                                          |

From Microsoft's documentation:

- Both calls need `Mail.Read`, which the Outlook configuration already requests.
- The list's `$select` keeps every file's `contentBytes` out of the listing.
- `contentType` can be null, so the output allows it.
- Only file attachments carry `contentBytes`. An item attachment, such as an attached email, and a
  reference attachment, a link to a cloud file, fail with an error that names their kind.
- `$value` would return raw bytes, which the proxy cannot carry, so the overrides use the JSON form.

Scenario tests in `connector-integration.scenario.test.ts` run against the fake gateway's proxy
handler, answering with Graph-shaped JSON: both actions appear for an Outlook configuration with the
proxy and not without it, listing maps the three kinds, `get_attachment` stores a file's bytes as
the requested blob and refuses the other kinds, and an override replaces a catalog action with the
same ID.

### Order of work

Steps 1 and 5 shipped together, with the skill change below, then step 2; the rest follow.

1. The proxy: client method, Fragment route, and Backoffice permission.
2. A direct blob write, `blobs.write`, so agents and sources store bytes in the caller's scope.
3. The overrides registry and its merge into `actions()` and `runAction`.
4. The Outlook attachment overrides and their scenario tests.
5. The `request` action, with the skill change described above. Overrides need no skill change:
   agents find them as ordinary typed actions.

### Decisions

Decided:

- **Methods.** `request` allows every method, `GET`, `POST`, `PUT`, `PATCH`, and `DELETE`, like the
  API source's `request`. It is as powerful as the account's OAuth scopes, so the skill tells agents
  to obtain the user's instruction before a request that writes or sends.
- **Files go to blob storage.** Every file an integration action fetches, such as an Outlook
  attachment, is stored in the caller's scope's blob storage, and the action returns its key and
  metadata, never the bytes. One shape for every file, whatever its size:
  - The workspace holds at most 1.9 MB per file (`STATE_FILE_MAX_BYTES`, one SQLite row), and a tool
    result reaches codemode only up to about 7.9 MB (`CODEMODE_LIMITS.maxRpcPayloadBytes`).
    Attachments are often larger.
  - Model tools take a blob as `{ blob }` as readily as a workspace `{ path }`, and
    `blobs.createDownloadUrl` shares one. An agent that wants a small file in the workspace copies
    it with `blobs.read` and `state.writeFileBytes`.
  - The caller chooses the key, so a workflow names its files predictably, such as
    `outlook/<messageId>/<name>`, and can find and delete them.
  - Presigned uploads need a network, which agent code lacks, so blobs also take a direct write: the
    Blobs Fragment's `PUT /blobs/by-key` streams a body of a stated `Content-Length` to storage, up
    to R2's 5 GiB less 5 MiB for one PUT, and `blobs.write` exposes it to agents and sources under
    the caller's `upload.modify`. Bytes a caller holds pass inside one call, as base64 over HTTP, so
    `blobs.write` stops at 8 MiB to keep decoding inside a Worker's memory.
  - Catalog downloads already return a transit file: `gmail.download_attachment`,
    `outlook.download_attachment`, `googledrive.files.export`, and `slack.download_file` answer with
    `transitUrl`, `mimeType`, and `sizeBytes`. The Connector source publishes every such action with
    a required `blobKey`, streams the transit file into that blob, and returns the blob in place of
    the URL, which opens without credentials. The file passes through neither codemode nor a
    Worker's memory, so OOMOL's transit limit is the only size limit.

Still open:

- **Base URL.** A proxy call sends only a path; the gateway puts the provider's base URL in front of
  it, such as `https://graph.microsoft.com/v1.0` for Outlook or
  `https://gmail.googleapis.com/gmail/v1` for Gmail, as open-connector's provider proxies define
  them. The gateway's discovery does not report it, so an agent cannot know whether Microsoft's
  documented `/me/messages` or `/v1.0/me/messages` is right. Either OOMOL adds it to discovery, or
  Backoffice keeps a small map for the providers it supports and leaves the description generic for
  the rest. The live test below settles what the hosted gateway does.

### To test against the live gateway

Run with a test account connected in the OOMOL project, before building on the assumptions:

1. **Base URL.** For Outlook, send `GET /me` and `GET /v1.0/me` through the proxy. The one that
   answers with the profile shows whether the base URL includes the version, and so what a path is
   relative to. Repeat for Gmail with `GET /users/me/profile`, and for each provider before
   `request` publishes its base URL.
2. **Absolute URLs.** Send `GET https://graph.microsoft.com/v1.0/me` as the endpoint. The SDK says
   the hosted gateway accepts absolute URLs; whether it limits them to the provider's host decides
   how much Backoffice's relative-path rule protects.
3. **Attachment sizes.** Fetch file attachments of about 1, 10, and 25 MB through
   `GET /me/messages/{id}/attachments/{attachmentId}`, and time each. This finds OOMOL's response
   cap and timeout, `proxy_response_too_large` or a timeout, against the 48 MiB and 120 seconds
   proposed above.
4. **Binary bodies.** Send the same attachment's `/$value` and record whether the gateway refuses it
   or returns it base64-encoded with `bodyEncoding`.
5. **Methods.** Send one harmless write, such as marking a test message read with `PATCH`, to
   confirm the gateway accepts methods other than `GET`.

### Questions for OOMOL

- Who controls `proxyAvailable`. In the project the local keys reach (December 2026), 79 of 88
  configurations have it, Outlook and Outlook Calendar included; the 9 without are mostly MCP-backed
  services.
- Whether the hosted proxy returns binary bodies, and in which form, if the live test leaves it
  unclear.
- Whether proxy calls are billed and rate limited like actions.
- The proxy's response size limit and timeout, and whether they can be raised to at least 48 MiB and
  120 seconds, so a 25 MB attachment fits.

### Alternatives considered

- **Add each missing action to OOMOL's catalog.** Keeps every call typed, but every endpoint waits
  for an upstream change, a release, and an allowlist change. Worth doing for endpoints many
  workflows use, alongside `request`.
- **Use the API source with Backoffice's own OAuth app.** Removes OOMOL from the path but needs our
  own app registration and consent per provider, and moves token storage to Backoffice.
