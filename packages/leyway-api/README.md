# @leyway/api

The contract for the Leyway HTTP API: its operations, their zod input and output schemas, and an
OpenAPI description generated from them. Leyway implements this contract; other applications import
it to call Leyway with checked types.

## Versions

Each version is a separate module (`@leyway/api/v0`) served under `/api/<version>`. `v0` is
unstable: its operations and schemas may change without a new version.

Everything a version's requests and responses contain lives inside that version's directory, so a
new version starts as a copy and the old one stays frozen:

- `v0/<family>` (`@leyway/api/v0/organization`, …): one family's operations and the records they
  use.
- `v0/shared/<module>` (`@leyway/api/v0/shared/scope`, …): schemas used across families, such as
  scopes, permissions, timestamps, and page inputs.

`api`, `errors`, and `openapi` are version-independent: how any version is defined, how errors are
reported, and how a version is described as OpenAPI.

## Lazy schemas

Every module-level schema except an operation's `z.void()` is a `z.lazy(() => …)`, so importing the
contract builds no schemas until they are used. Leyway imports it on every Durable Object
activation, and a request uses only a few of its schemas. Parse, infer, describe, and convert them
like any schema. For object- or enum-specific members such as `.extend`, `.shape`, `.pick`, or
`.options`, use the built schema, `schema._zod.innerType`, which is built once and shared;
`unwrap()` builds a new copy on every call. Keep a schema lazy when you derive from it at module
level: `z.lazy(() => schema._zod.innerType.extend({ … }))`. Put a schema's `.meta({ id })` on the
lazy, not inside it, so references to the schema resolve to that id.

## Calling an operation

Every operation is `POST /api/<version>/scopes/<scope>/<operationId>` with a bearer token and the
operation's input as the JSON body. Operations whose input is `z.void()` take no body. The scope is
`system`, `user:<userId>`, `org:<orgId>`, `app:<owner>:<appId>`, or `project:<owner>:<projectId>`,
with each id URI-encoded. An app's `<owner>` is the organization or user scope that installed it; a
project's may also be an app scope, e.g. `project:app:org:<orgId>:<appId>:<projectId>`. Owning a
scope does not reach into owned apps: an organization's credential cannot act in its apps'
workspaces, and an event emitted in an app's workspace only reaches that workspace's routes. An
operation that is not available to the credential in that scope, such as an organization operation
in a project scope, answers `404`. Each operation lists the permissions it requires in the request's
scope (`permissions`, from `v0/shared/permissions`); the OpenAPI document repeats them as the roles
of the operation's `bearer` security requirement. A credential lacking one answers `403`.

Successful calls return `200` with the operation's output, or `204` when the output is `z.void()`.
Bytes travel as standard base64 strings (`v0/shared/bytes`). This is temporary: dedicated file
transfer APIs will replace it for large files. Errors return `{ error: { code, message } }`
(`@leyway/api/errors`), where the code determines the status: `invalid_request` 400,
`authentication_failed` 401, `forbidden` 403, `not_found` 404, `conflict` 409, and
`operation_failed` 422. `not_found` also covers things the request names, such as an unknown id, and
`operation_failed` is reserved for failures no other code describes. `authentication_failed` is
answered before the operation runs: for a credential that is missing, invalid, or expired, or whose
app installation was uninstalled or installed again since it was issued. A client may renew the
credential and send the call again; a `403` may come after part of the operation ran.

## Watching an agent

`pi.agent.watch` follows an agent's conversation and queue live over a WebSocket, which is not an
operation: open it with `GET /api/<version>/scopes/<scope>/pi.agent.watch?agentName=<agentName>`, an
upgrade, and a bearer token. It needs `pi.read` in the scope. A server connects with its token:

```ts
import { applyImmutable, type Op } from "@earendil-works/chord/delta";
import type { ConversationView } from "@earendil-works/pi-durable";
import { PI_AGENT_WATCH_REFUSED, type PiAgentWatchFrame } from "@leyway/api/v0/pi";

const socket = new WebSocket(
  `${origin}/api/v0/scopes/org:${orgId}/pi.agent.watch?agentName=assistant`,
  {
    headers: { authorization: `Bearer ${token}` },
  },
);
let view: ConversationView;
socket.addEventListener("message", ({ data }) => {
  const frame = JSON.parse(data) as PiAgentWatchFrame<ConversationView, Op>;
  if (frame.type === "view") view = frame.view;
  if (frame.type === "ops") view = applyImmutable(view, frame.ops);
});
socket.addEventListener("close", ({ code, reason }) => {
  if (code >= PI_AGENT_WATCH_REFUSED) throw new Error(reason);
  // Otherwise reconnect, which starts again from a whole view.
});
```

The socket sends a `queue` frame, then a `view` frame with the whole conversation view, then an
`ops` frame with each commit's changes, including partial answers while the agent generates, and a
`queue` frame whenever the queue changes (`PiAgentWatchFrame`). The `queue` frame also says how many
subagents wait for a slot (`waitingSubagents`). After the view, a `subagents` frame lists the
agent's oldest 50 subagents that wait, those that run, and the newest of the others, with `older`
naming those it leaves out (null when none); a `subagent` frame then replaces one by its request ID
whenever it changes. A request that cannot upgrade, such as one with an invalid credential, answers
with an error like an operation's. A missing permission, an agent that has had no turns, and a name
no agent has close the socket with `PI_AGENT_WATCH_REFUSED` and the reason; `pi.agent.get` says
whether an agent's first prompt provisioned its conversation yet (`provisioned`). The credential is
only checked on connecting, so an open socket outlives it, until the agent closes it as worth
reconnecting after, as when it restarts: reconnecting checks the credential again.

The same socket follows a subagent's conversation once the client sends `subscribe` with the request
ID that asked for it (`PiAgentWatchMessage`), and stops on `unsubscribe`:

```ts
socket.send(JSON.stringify({ type: "subscribe", subagent: "document-42" }));
// { type: "view", subagent: "document-42", view }, then its ops, as for the agent's own
```

A subagent that has not started, a request ID that asked for none, or a subagent whose conversation
cannot be sent is answered with an `unsubscribed` frame, and the socket goes on; subscribe again
once a `subagent` frame shows it running. A socket follows at most 16 subagents at once. After
reconnecting, subscribe again.

What Leyway writes into a conversation, beside Pi Durable's own entries, reads with
`@leyway/api/v0/pi-conversation/*`, the same modules Leyway writes it with:

- `prompt-attachments`: a prompt's files, as a `<backoffice-attachments>` block after its text.
  `renderPiAgentPrompt` writes one for `pi.prompt.submit`, so the agent reads the files by workspace
  path or blob key; `parsePiAgentPrompt` splits a user entry back into its text and files.
- `notification-entry`: the `backoffice.notification` entries that deliver events to an agent, and
  the request a turn handling them answers (`parsePiNotificationRequest`).
- `codemode-result`: what a codemode tool result records beside its result: its logs, the workflow
  runs it started or showed, and the calls it made (`getCodemodeResultDetails`).
- `compaction-summary`: a compaction's summary without the framing Pi gives the model.

A change to these formats is a change to the API, with its changeset.

The view holds a window over the newest entries, compactions and clears where they happened. A chat
that shows more keeps what it has in Pi Durable's `ConversationTranscript` and loads the pages it
asks for with `pi.agent.history`, with `subagent` for a subagent's.

Browsers cannot send a WebSocket's headers, so an app's server asks `pi.agent.watchTicket` for a
ticket, and its page connects with `ticket=<ticket>` instead of the bearer token:

```ts
// On the app's server, with the credential it acts for the person with:
const { ticket } = await backoffice.call(scope, "pi.agent.watchTicket", { agentName: "assistant" });

// In the browser:
const query = new URLSearchParams({ agentName: "assistant", ticket });
const socket = new WebSocket(
  `wss://backoffice.example/api/v0/scopes/${backofficeScopePathSegment(scope)}/pi.agent.watch?${query}`,
);
```

The ticket opens that agent's socket with the permissions of the credential that asked for it,
checked again on connecting, and only within a minute: reconnecting needs a new one. It opens the
socket only from pages on the app's registered OAuth redirect URIs' origins, or from clients that
send no origin, such as servers. A ticket that has expired or is not one answers
`authentication_failed`; one for another agent or scope, or used from another origin, `forbidden`.

## Transcribing live audio

`reson8.realtime.stream` relays Reson8's realtime speech-to-text over a WebSocket, which is not an
operation: open it with `GET /api/<version>/scopes/<scope>/reson8.realtime.stream`, an upgrade, and
a bearer token, or a ticket from `reson8.realtime.ticket` in a browser, as for `pi.agent.watch`. It
needs `reson8.transcribe` in the scope. The query describes the audio, which is raw 16-bit
little-endian PCM (`Reson8RealtimeStreamQuery`): `encoding=pcm_s16le`, `sample_rate`, and
`channels`, with Reson8's `include_interim`, `include_timestamps`, `include_words`,
`include_confidence`, and `custom_model_id`. Leyway picks the model.

```ts
// On the app's server, as the person, with the allocation their dictation counts for:
const { ticket } = await backoffice.allocate(allocation).call(scope, "reson8.realtime.ticket");

// In the browser:
const query = new URLSearchParams({
  ticket,
  encoding: "pcm_s16le",
  sample_rate: "16000",
  channels: "1",
});
const socket = new WebSocket(
  `wss://backoffice.example/api/v0/scopes/${backofficeScopePathSegment(scope)}/reson8.realtime.stream?${query}`,
);
socket.binaryType = "arraybuffer";
socket.addEventListener("open", () => socket.send(pcmChunk));
socket.addEventListener("message", ({ data }) => {
  const message = JSON.parse(data); // Reson8's: { type: "transcript", text, is_final }, ...
});
```

Send audio as binary frames and `{"type":"flush_request"}` as text; the socket passes Reson8's
messages and close codes through. Backoffice records the audio's duration, by its length in bytes,
and its cost at Reson8's price, in euros (`BACKOFFICE_TRANSCRIPTION_METERS`), for the scope's owner
and the ticket's allocation, as it streams and when the socket closes; an allocation node's cost
holds them as `transcription`. A request that cannot open the stream, such as one with an invalid
ticket or query, answers with an error like an operation's.

## Client

```ts
import { createBackofficeApiClient } from "@leyway/api/v0/client";

const backoffice = createBackofficeApiClient({
  origin: "https://backoffice.example",
  accessToken,
  fetch,
});
const receipt = await backoffice.call({ kind: "org", orgId }, "events.fire", {
  eventType: "bookkeeping.connection.tested",
  payload: { message: "Hello" },
});
```

`call` checks the operation id and input at compile time and parses the output with the operation's
schema. Error responses reject with `BackofficeApiRequestError`, whose `code` is the error
envelope's code, or `null` when the response was not an API error (for example a server failure), so
the outcome is unknown. Network failures reject with `BackofficeApiUnreachableError`, whose outcome
is also unknown. Anything else, such as a success body that does not match the client's contract, is
a bug and rejects unchanged.

## Projects

### Listing

`projects.list` lists projects in the selected organization; personal scopes have no projects. It
requires a user principal and `projects.read`; organization members receive that permission, and
delegated agents must also be granted it.

```ts
const page = await backoffice.call({ kind: "org", orgId }, "projects.list", { pageSize: 25 });
// page: { projects, nextCursor, hasNextPage }
```

```sh
projects.list --format json
projects.list --page-size 10 --cursor CURSOR --format json
```

Codemode exposes the same operation as `projects.list({ pageSize: 25 })`. Results are ordered by
slug and include archived projects, identified by a non-null `archivedAt`. Each project has a
`projectId`, slug, name, description, creator ID, and ISO timestamps. Pages default to 25 records
(maximum 100); resume using `nextCursor` with the same page size. The final page has
`nextCursor: null` and `hasNextPage: false`. Listing does not move from a project scope to its
owner.

### Creating

`projects.create` creates a project in the selected organization and returns `{ projectId, slug }`.
It requires a user principal and the `projects.create` permission. Organization members receive this
permission; delegated agents must also be granted it. The creator is derived from the principal,
never supplied in the input.

```ts
const project = await backoffice.call({ kind: "org", orgId }, "projects.create", {
  name: "Customer Support",
  slug: "support",
  description: "Support workflows",
});
```

The same operation is available as `projects.create(...)` in Codemode and in the terminal:

```sh
projects.create --name "Customer Support" --slug support --format json
```

Omitting `slug` derives it from the name; omitting `description` stores `null`. A duplicate slug
within the owner returns `conflict`. Select an organization—not a personal scope, System, an app
workspace, or a project. Creating a sibling from a project requires explicitly selecting its owner
scope, which project-restricted credentials cannot do.

## Provisioning

`v0/provisioning` is a separate contract for apps Leyway operates. Its operations are
`POST /api/<version>/provisioning/<operationId>` with the app's OAuth client-credentials token, not
a scope: they create the organizations and projects that scopes then name, and bring the app's users
into them. Users are those who authorized the app with OAuth. Each operation requires the
provisioning permission of the same name, which only a Leyway administrator grants, and is
idempotent, so a call whose outcome is unknown can be repeated.

```ts
import { createBackofficeProvisioningClient } from "@leyway/api/v0/client";

const provisioning = createBackofficeProvisioningClient({ origin, accessToken, fetch });
const { organizationId } = await provisioning.call("organizations.provision", {
  externalOrganizationId: "workspace_123",
  name: "Acme",
  // The OAuth subject of a user who signed in to the app.
  ownerUserId,
});
```

`organizations.provisionForInvitee` creates one for an owner who need not have a Leyway account yet:
the organization has no members and a pending owner invitation, which the app sends with
`invitations.send` and accepts with `invitations.accept` once the owner signs in.

`organizations.provisionManaged` creates one managed by another organization where the app is
installed, such as a firm's client: the managing organization's members act in it with their role
there, owners as admins, without becoming its members. It is for an invited owner or none, and the
managing organization's owners and admins invite one later with `invitations.create`.
`organizations.listManaged` lists a managing organization's organizations where the app is
installed. In a managed organization, `org.get` answers `managingOrganization` and whether the
caller acts `through` membership or the managing organization.

Errors reject like `createBackofficeApiClient`'s.

## Publishing

`v0/publishing` lets an app's CI release the app without a Leyway administrator: replace its action
declaration (`app.updateActions`) and publish its Marketplace packages (`packages.publish`, followed
with `packages.status`). Its operations are
`POST /api/<version>/publishing/<app slug>/<operationId>` with the identity token of one of the
app's trusted publishers, which only a Leyway administrator sets: the GitHub Actions jobs of one
repository that run in one of its environments. The job needs `id-token: write`, and asks GitHub for
a token whose audience is the Leyway origin. Tokens expire within minutes, so the client asks for
one on every call. Every operation is idempotent.

```ts
import {
  createBackofficePublishingClient,
  githubActionsIdTokenCredential,
} from "@leyway/api/v0/client";

const publishing = createBackofficePublishingClient({
  origin,
  appSlug: "crm",
  credential: githubActionsIdTokenCredential({
    audience: origin,
    requestUrl: process.env.ACTIONS_ID_TOKEN_REQUEST_URL,
    requestToken: process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN,
    fetch,
  }),
  fetch,
});
// Before deploying the version that installs the release:
const { workflowInstanceId } = await publishing.call("packages.publish", {
  slug,
  version,
  metadata,
  files,
});
// Poll packages.status until it says `published`; stop on `failed`.
await publishing.call("packages.status", { workflowInstanceId });
// After deploying the version that serves the actions:
await publishing.call("app.updateActions", { actions });
```

A publisher never adds or moves the actions' endpoint, nor makes their changes apply without
installations' approval (`changeApproval: "automatic"`); those, what the app requests of
installations, and its trust stay with administrators: compare them with `app.get` before releasing.
`packages.publish` starts the publication and answers `requested`, or `published` once it is;
`packages.status` follows it, and a version that installs the release is deployed once it says
`published`. Declare actions after deploying the version that serves them: an automatic declaration
applies to every installation at once. A job the app does not trust answers `403`, and a token
GitHub did not issue for the origin, or that expired, `401`. Errors reject like
`createBackofficeApiClient`'s.

## OpenAPI

```ts
import { createOpenApiDocument } from "@leyway/api/openapi";
import { backofficeApiV0 } from "@leyway/api/v0";

const document = createOpenApiDocument(backofficeApiV0, {
  serverUrl: "https://backoffice.example",
});
```

`zod` is a peer dependency: schemas share one zod instance with your application so `.meta({ id })`
names resolve consistently.
