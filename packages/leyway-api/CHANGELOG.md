# @leyway/api

## 0.3.0

### Minor Changes

- 57a006f: feat: `marketplaceSiteCatalogSchema`, `marketplaceSiteListingSchema`, and
  `marketplaceSiteListingRefsSchema` describe what Leyway's public site reads to show the public
  Marketplace: the featured listings or a page of search results, one listing, and every listing's
  ref.
- de078ae: feat!: Backoffice relays and records Reson8 realtime transcription.
  `reson8.realtime.token` is replaced by `reson8.realtime.ticket`, which opens the new
  `reson8.realtime.stream` WebSocket. Transcription is recorded at Reson8's price in euros
  (`BACKOFFICE_TRANSCRIPTION_METERS`), and `BillingAiCost` gains `transcription`, its audio and
  cost, apart from the nano-USD total.

### Patch Changes

- 58b3b5d: feat: a Marketplace listing shows its latest release's pictures.
  `marketplaceListingMediaSchema` names a release's icon and screenshots, each with alt text, as
  `.png`, `.jpg`, or `.webp` files under `.marketplace/`; published listings carry them as `media`,
  and `MARKETPLACE_NO_MEDIA` is what a listing without pictures has.
- 38826a9: feat: `pi.prompt.submit` gives a prompt without a request ID a UUIDv7, so generated IDs
  sort by time.
- a92b8d7: feat!: a subagent's transcript is named by the request ID that started it, at
  `/workspace/agents/<agent>/subagents/<requestId>.md`, continuing in `<requestId>.2.md`, so whoever
  submits the prompt knows the file without searching. A subagent's request ID must now hold only
  letters, digits, `_`, `:`, and `-`, and not be only a number: prefix one like `42`, as in
  `issue-42`. `piSubagentRequestIdSchema` validates one. Older transcripts keep their numbered
  names.
- 376247c: feat: the System scope has a `/workspace` like every other scope, which the client now
  uploads to and downloads from. `FILE_ROOTS.system` and `SYSTEM_PATHS` are removed, and agent
  exports write under `/workspace` only; use `FILE_ROOTS.workspace` and `WORKSPACE_PATHS` instead.

## 0.2.0

### Minor Changes

- edd94c8: feat: a `CodemodeRun` names the scope it ran in, `scope`, null for the conversation's
  own, so a run a program showed in another scope is read from there; runs recorded before name none
  and read as the conversation's own. `codemodeRunKey` names a run by its scope and instance, as
  runs in two scopes may share an instance ID.
- edd94c8: feat: a codemode run's tool call can name the system scope, `{ kind: "system" }`, which
  `context.system()` reaches for the system scope's agents. Clients reading `js.runs.get` need this
  version to parse such calls.
- edd94c8: feat: `renderPiAgentPrompt` takes the scope a person had open as they wrote, as
  `PiAgentPageScope` (its label and the codemode expression that reaches it), or null, and ends the
  prompt with a `<backoffice-page-scope>` block naming it. `parsePiAgentPrompt` leaves the block out
  of the text, as it is for the agent alone. Callers pass the new third argument; null keeps the
  prompt as before.

### Patch Changes

- 43656d6: fix: `events.get` says events are deleted 30 days after they were stored, rather than
  that "old events" are.
- e2d915a: feat: remove the `hooks` operations (`hooks.list`, `hooks.get`, `hooks.scopes.list`) and
  the `hooks.read` permission. Durable hooks are administered only from System scope now, with the
  Backoffice `admin.hooks.*` tools; to migrate, drop references to `hooksOperations` and
  `BACKOFFICE_PERMISSION.hooks.read`.

## 0.1.0

### Minor Changes

- f5e13c6: feat!: attribute agent usage to its scope's root owner. Remove `billingOrganizationId`
  from Pi config and prompt inputs; read the manager agent's `provisioned` boolean instead of
  `provisioning`.

### Patch Changes

- e0cd22e: feat: add `billing.allocations.branch`, which reads a node's children in
  `children.periods`, which may be fewer of the months the node is read in, such as only the latest
  of a history. Its children, the others, and the node's own cost are reported in those months only,
  the own cost in a top-level `own`. `billing.allocations.node` is deprecated: to move, call
  `billing.allocations.branch` with `children.periods` in place of `children.rankedBy`, and read
  `own` instead of `periods[i].own`.
- 5cda732: fix: document that `authentication_failed` is answered before an operation runs,
  including for a credential whose app installation was uninstalled or installed again since, so a
  client may renew the credential and send the call again.
- 118bb3e: feat: replace the `admin.signUpInvitationsManage` permission
  (`sign-up-invitations.manage`) with `admin.accessCodesManage` (`access-codes.manage`). To migrate,
  reference `BACKOFFICE_PERMISSION.admin.accessCodesManage` instead.
- 7e0c547: feat: add the `account.orgs.leave` operation, which leaves an organization you belong to
  and ends its access to your personal workspace.
- 3393aa3: feat: add the `admin.users.manage` permission, which lets system administrators verify a
  user's email address.
- acb44dd: feat: agent definitions take a `category` (null for an assistant) and `disabledSkills`,
  built-in skills the agent is not offered; add `pi.agent.skills`, listing every skill an agent
  finds, where it found it, and whether it is offered.
- e1aa128: feat: Pi agent definitions name `skills` folders, such as a share's, whose skills the
  agent is offered besides `/static/skills` and the workspace's, and `pi.agent.reload` reloads the
  skills an agent is offered, returning them with the files and folders it could not read.
- 2230e86: feat!: Pi agent definitions report their `steward` (`members`, `package`, or `backoffice`
  for built-in agents) instead of `managedBy`, packages declare agents in
  `.marketplace/installation.json` as `agents`, and `packages.uninstall` returns `removedAgents`.
  Read `steward` where you read `managedBy`, and declare a package's agents instead of passing
  `managedBy` to `pi.agent.create` or `pi.agent.update`, which now refuse it.
- 1eea1c3: feat: Pi agent definitions have a `thinkingLevel`, the reasoning effort their turns run
  at, which `pi.agent.create`, `pi.agent.update`, and package-declared agents may set and default to
  `low`.
- 246aae9: feat: `backofficeAllocationNodeSchema` validates a node of any owner's allocation tree:
  its owner, axis, and a path of segments a ledger can hold.
- 204ad35: feat: `BackofficeAllocation` holds each owner's labels under its own key: `app:<appId>`
  for an installed app and `backoffice` for Backoffice, which labels each workflow run with its
  file; `{}` is unallocated. To migrate, read an app's paths as `allocation[`app:${appId}`]` instead
  of checking `kind === "app"`; `storedBackofficeAllocationSchema` reads the previous shape as the
  new one.
- 78714b7: feat: `billing.allocations.node` ranks children by their cost summed over
  `children.rankedBy`, which is now a list of distinct periods read: pass `[month]` where you passed
  `month`.
- 442b950: feat: installed apps allocate their requests' work to their own customers and tasks with
  the `leyway-allocation` header (`client.allocate({ paths })`), and read what it cost with
  `billing.allocations.node` under the new `billing.read` permission. Automation events carry an
  `allocation`; events stored without one read as unallocated.
- bd4b1e9: feat: page `api.connections.list` with a cursor, report mode-specific API auth status,
  and validate API connection slugs as the API fragment does.
- 5b2ef28: feat: remove the `api.*` connection, auth, and request operations and the `mcp.*` and
  `connector.*` operations; `integrations.*` replaces them. The `api.webhooks.*` operations remain.
- 7396bd5: feat: declare app actions with revisions, require `actionsRevision` for `apps.install`,
  add `apps.installations.approveActions`, give `BackofficeApp` a permanent `slug`
  (`appSlugSchema`), and add `v0/app-actions` to verify Backoffice's signed action requests.
- ba6e349: feat: add `branding` to first-party app trust, so Backoffice's sign-in speaks in the
  app's name.
- fe4cc48: feat: apps request `requestedMemberReach` and installations carry `memberReach`,
  `{ kind: "none" }` or `{ kind: "consenting" }`: an organization's installation may reach the
  personal workspaces of members who let the app in, acting for them with its granted permissions.
  `apps.install` defaults it to none; `apps.installations.update` requires it.
- b7a76b2: feat!: add the app scope; projects may be owned by an organization, a user, or an app.
- 4236841: docs: state that `app:` event sources belong to installed apps.
- b9041e4: feat: add app `trust`, which marks apps Backoffice operates as first-party.
- 113b0e2: feat: export `isLoopbackUrl`; app action endpoints share the app URL rule and its "App
  URLs use HTTPS" message.
- 35df3ae: feat: add the `artifacts.pages.build` operation, which builds a workspace page as
  Backoffice does when it opens and reports the error viewers would see.
- 6e4b8d4: feat: `integrations.backfillConnectionEvents` records `disconnected` for connections
  whose integration was removed.
- 5459429: feat: `billing.allocations.node` now requires `billing.readAllocations`. `billing.read`
  is its deprecated name: a grant of it still satisfies `billing.readAllocations`, so request the
  new name when you next register.
- 116a5b3: feat: add the `blobs.*` operations for large files kept outside the workspace.
  `blobs.createUpload` returns a presigned URL that accepts one PUT of the bytes, straight to
  storage, without knowing their size; `blobs.completeUpload` records the stored size and ETag and
  publishes the blob. `blobs.get`, `blobs.list`, `blobs.createDownloadUrl`, and `blobs.delete` read,
  share, and remove a scope's blobs. `blobs.read` returns up to 1 MiB of a blob from an offset, so
  agents can look inside large files, such as a zip archive's directory, without downloading them.
- 63d74f1: refactor!: rename the `js.build` result's `artifactPath` to `outputPath`; read
  `outputPath` instead.
- aaa872d: feat: accept workspace image evidence in `models.classify` with per-file read
  authorization and limits.
- 6ddde13: feat: add a typed v0 client and the scope path segment encoder.
- ea4334f: feat: codemode call subjects have a `tool` kind, which records the tool's `label` and the
  input `target` it acted on, such as "Save file" and a path. `call` subjects remain for calls whose
  input the tool refused and for calls recorded before this change.
- 3234651: feat: add the `conflict` error code and report missing resources as `not_found`.
- e43c3d9: feat: remove the `api`, `mcp`, and `connector` permissions; `api.webhooks.*` requires
  `connections.read` or `connections.manage`.
- f9656e5: feat: Connector connection and account records always carry a `connectionName`.
- cc13e62: feat: add the Backoffice API v0 contract with runtime-tool operations, an error envelope,
  and OpenAPI generation.
- 5c855bf: feat: `pi.agent.create` returns `resolvedModel`, the model the created agent runs, which
  names the preferred available model when its `model` is null.
- 54cda40: feat: add the `email.send` permission, which replying from a person's inbound address
  requires.
- c9ffcf1: feat!: automation events record their `causation`: an origin, the route that derived
  them, or the workflow that fired them, linked to their parent and root events.
- 465d519: feat: event definitions report their `steward`, and packages declare them in
  `.marketplace/installation.json` as `eventDefinitions`; `packages.uninstall` also returns
  `removedEventDefinitions`. The route steward type `AutomationRouteSteward` is now
  `AutomationSteward`.
- 7e01aef: feat: event definitions take a `keyPath`, such as `$.entityId`, naming where their events
  hold the key of what they are about. Each key's latest event is kept as its state, which outlives
  the events. `events.state.list` and `events.state.delete` read and delete a type's state, and
  `events.catalog.update` changes a definition.
- 934eca9: feat: `events.get` returns the event's `routing`: `matching` until its routes are
  recorded, then each matched route's status (`pending`, `retrying`, `completed` with its outcome,
  or `failed`), failed attempts, and last error. The route outcome and state types are exported from
  `v0/events`.
- 4723a0e: feat: add `sequence` to automation events and event states

  Events whose source records several in the same millisecond carry a `sequence` that orders them,
  compared as text, such as the order of the durable hook that recorded the event. Events without
  one have `null`; stored events read without one have `null` too. Event states copy it.

- a2b68e8: feat: add the `events.state.get` operation, which reads the state of up to 50 keys of an
  event type.
- 8e26fe5: feat: automation event subjects name the scope they are about in full as `subject.scope`,
  which replaces `subject.orgId`, and `forward_event` can target `{ kind: "subject" }` to deliver an
  event to that scope. Read `subject.scope.orgId` where you read `subject.orgId`, and match
  `$.subject.scope.kind` instead of `$.subject.orgId`.
- 6bbe51d: docs: say that `events.get` returns null for an event deleted since, as old events are.
- 5936409: feat: `events.list` returns each event's `routing`, as `events.get` does.
  `events.routes.list` lists the routes in one state, such as `failed` or `retrying`, each with the
  event it matched, newest match first.
- e733e98: feat: `@leyway/api/v0/apps` exports `backofficeExecutionTokenInstallationSchema`, the
  installation an app's execution credential is bound to, which the execution-token exchange now
  returns as `installation`, so an app checks the activation and linked account against its claim
  before using the credential.
- 0795d97: feat: `shares.create`, `shares.accept`, `shares.list`, and `shares.revoke` share a
  `/workspace` folder, or the blobs under a key prefix, with another scope without copying them:
  once accepted, that scope reads them at `/shared/<name>/`, under a name it chooses, until either
  side revokes the share. A shared folder's files are read as files; shared blobs are read through
  `blobs.get`, `blobs.list`, `blobs.read`, and `blobs.createDownloadUrl` with keys under
  `/shared/<name>/`. `state.searchFiles` returns a `shared` page when its pattern names a share, and
  `models.extract` and `models.classify` read files and blobs under `/shared`.
- 5471de2: feat: add `router.accepts.list`, `router.accepts.create`, `router.accepts.update`, and
  `router.accepts.delete`, which manage a scope's forward accepts: which scopes of other owners may
  forward events into it, and which of their events it takes in. A forward into another owner's
  scope now fails unless an enabled accept lets it in; System's forwards, and forwards between
  scopes of one owner, need none. `AutomationIngestResult.accepted` is false for a forward no accept
  lets in.
- 7036932: feat!: events forwarded into another scope carry a `forward` causation naming the scope
  and route they came from, and start their own causal tree there, so `automationEventRootId`
  returns their own ID. Read `causation.from` where you read a forwarded event's `route` causation.
- fa87f6e: feat: remove `github.repositories.list`, `github.repositories.create-access-token`, and
  the `github.read` permission; the `github` integration source replaces them.
- 43b2c52: feat: add `resolveAutomationGrantedConnectionScope`, which resolves the scope a route
  grants a connection in from the route's own scope
- be5c0fd: feat: add `identity.external.list` to page through external identity bindings.
- ca1b553: feat: `packages.importLegacy` imports installations from the legacy
  `marketplace-lock.json` and deletes it. Installing into a workspace that still has the file is
  refused until it is imported.
- e733e98: feat: `@leyway/api/v0/apps` exports the installation claim's request, result, and error
  schemas (`backofficeAppInstallationClaimRequestSchema`, `…ResultSchema`, `…ErrorSchema`), so apps
  parse `POST /api/backoffice/app-installations/claim` with the published contract.
- f16c11b: feat!: app installations belong to an `owner`, an organization or a user, instead of an
  `organizationId`; the resource scope approving everything the owner has is now
  `{ kind: "owner" }`.
- bfb28ec: feat: integration connections report `authMethod`, one vocabulary for every source's auth
  configuration.
- 0a568be: docs: state that connection state changes arrive as `integrations` events keyed by
  `subject.connectionId`.
- e7bedb5: feat: add `integrations.backfillConnectionEvents`, which records each configured
  connection's current state as an `integrations.connection.*` event.
- 9287e40: feat: add `integrations.reconfigure` and `integrations.disconnect`.
- 9d3ab31: feat: integrations.requestInput asks the user for a connection's secrets in a form card,
  then submits them with the rest of the input as setup or reconfigure
- 4fb7788: feat: `integrations.get` returns the connection's stored `settings` that are not secret,
  so a reconfigure replacement can start from them.
- 4b0e65d: feat: report integration sources that fail to list in `integrations.list` as
  `unavailableSources` instead of failing the listing.
- 71f2263: feat: add `integrations.generateClient` to write a typed JavaScript client for a
  connection's actions.
- 551c2f1: feat: js.run and js.logs return log lines as { at, channel, text } instead of prefixed
  strings.
- 8985b9c: feat: add js.logs to read a codemode run's logs by run ID.
- a9c4bfc: feat: replace `js.logs` with `js.runs.list` and `js.runs.get`. `js.runs.get` returns one
  run with its outcome, console logs, and tool calls; use it where you called `js.logs`.
- 7e8de4b: feat: return runId from js.run and js.build, and report failures before a run as status
  rejected.
- b9cd25b: perf!: build contract schemas on first use. Module-level schemas are now `z.ZodLazy`; use
  `schema._zod.innerType` for `.extend`, `.shape`, `.pick`, and similar.
- 217130e: fix: `packages.importLegacy` keeps a `marketplace-lock.json` that changes while
  importing, reporting `lock: "changed"`, instead of deleting entries it never imported. Import
  again to pick them up.
- f95a624: feat: provisioning adds `organizations.provisionManaged` and `organizations.listManaged`,
  and `projects.provision` and `invitations.create` accept users acting through the managing
  organization. `org.get` answers `managingOrganization` and `through`.
- a4cd3d9: feat: add marketplace.featured for listing a Marketplace's feature entries, report
  `featured` on Marketplace listings, and add the `marketplace.feature` permission.
- 741100b: feat: report mode-specific MCP auth status.
- 6975d9a: feat: let `models.classify` and `models.extract` read blobs. Their `images` and `files`
  now name each file as `{ path }` for a workspace file or `{ blob }` for a blob key, instead of a
  path string.
- 21315ba: feat: add the `models.classify` operation and the `models.classify` permission.
- 9c0eb63: feat: add `models.extract`, which reads workspace PDFs and images into an answer that
  matches a JSON Schema with a chosen `model` (`MODELS_EXTRACT_MODELS`) and `thinkingLevel`, behind
  the new `models.extract` permission.
- a2329ae: feat: accept reference images, as workspace files or blobs, in `models.generateImage`.
- a0c0cb4: feat: add the `models.generateImage` operation and the `models.generateImage` permission.
- 3f46999: feat: add the `models.run` permission, which running a hosted model such as a Workers AI
  model requires.
- 9d1d002: feat: `integrations.setup` input may move setup to another address of the same source,
  such as a new connection name; the progress names the address it describes.
- 7e701f1: feat: add the `notify_agent` route action and `automationRouteActionAuthority`; scheduled
  agent notifications, like scheduled workflows, require organization-automation authority.
- cbe9474: feat: add the `notify_app` route action, which tells an installed app an event exists
  with a signed `{ type: "event", eventId }` app request, and the `app` route steward for routes an
  app manages.
- 85a6aa2: feat: give OpenAPI operations summaries and the document a license, and drop redundant
  `anyOf`/`oneOf` compositions.
- 1ca945b: feat: add `backofficeApiOperationSummary`, the one-line summary OpenAPI also uses.
- 83b90ad: feat: add the `org.members.provision` operation, which adds someone to the current
  organization, creating their account when they have none and inviting them when they have one.
- c53b1f6: feat: add `visibility` to marketplace.search, marketplace.view and packages.install, and
  record each lock entry's Marketplace.
- 833c6b8: feat: require `visibility` on marketplace.publish to publish to the public or the owning
  organization's Marketplace.
- 9464377: feat: routes report their `steward`, `members` or the package that manages them, instead
  of a `managedBy` label callers set; `router.create` and `router.update` no longer accept
  `managedBy`, so packages declare their routes in `.marketplace/installation.json` instead. Package
  installs approve the release's declared `permissions`. `packages.ls` lists installation records
  with their settings, and `packages.get` and `packages.uninstall` are new. Pi agents' `managedBy`
  is now typed `PiAgentMarketplaceManagedBy`.
- 9178cf7: feat: declare the permissions each v0 operation requires, also in the OpenAPI document.
- 45593fb: feat: `pi.agent.activity` reads the tools an agent's conversation, or one of its
  subagents', ran, oldest first and including those still running, with each codemode run's calls:
  the skills it loaded, the files it read, and the integration actions it ran. `codemodeCallsSchema`
  and `codemodeCallSubjectSchema` describe those calls.
- aca0d86: feat: add `pi.agent.backfillEvents`, which records a scope's defined agents as `pi`
  `agent.*` events where the events lack them.
- 96a0409: feat: add `pi.agent.history`, which pages through an agent's conversation from before its
  newest compaction or clear, the history `pi.agent.watch`'s view leaves out.
- 18d8170: feat!: `pi.agent.messages` reads from an agent's newest compaction or clear on, as the
  chat does, with compaction summaries as `compaction` messages; `pi.agent.export` does the same
  unless passed `history`. Read a prompt's answer with `pi.prompt.get` instead of paging messages to
  its entry.
- e767aff: feat: add `pi.agent.messages`, which reads an agent's latest messages without tool calls,
  and `pi.agent.export`, which writes its whole conversation to a workspace JSONL file.
- 63f141f: refactor: move `piAgentNameSchema` from `v0/pi` to `v0/shared/pi-agent-name`.
- ae8d097: feat: `pi.agent.get` says whether the agent's conversation is `provisioned`, which
  `pi.agent.watch` opens only once it is.
- 416ee52: feat!: a prompt receipt says whether the prompt steered the running turn or waits in the
  agent's queue, and no longer carries a Pi submission ID.
- 3a729f1: feat: add `pi.agent.resume`, which resumes an agent `pi.agent.stop` stopped, and
  `whenPaused` on `pi.prompt.submit`, whose `resume` resumes it as a person writing to the agent
  does.
- 87ee9b4: feat!: rename the `pi.agent.abort` operation to `pi.agent.stop`, which returns
  `{ stopped: true }`; call `pi.agent.stop` instead.
- a702ad7: feat: add `pi.agent.watchTicket`, a one-minute ticket that opens `pi.agent.watch` from an
  app's browser, which cannot send a bearer header, and `piAgentWatchTicketSchema` for its output.
- ac47ed7: feat: add `PiAgentWatchFrame`, `PiAgentQueueEntry`, and `PI_AGENT_WATCH_REFUSED` for
  `pi.agent.watch`, a WebSocket that follows an agent's conversation and queue live.
- c15e311: feat: replace Pi sessions with defined agents. `pi.session.*` operations become
  `pi.agent.list`, `pi.agent.get`, and `pi.agent.abort`; prompts and submissions address an
  `agentName`, `whenBusy` accepts `followUp`, and prompt receipts report the `whenBusy` that
  applied. `pi.agent.create`, `pi.agent.update`, and `pi.agent.delete` define agents and require
  `pi.manage`.
- 855fb70: feat: add `v0/pi-conversation/*`, the formats Backoffice writes into agents'
  conversations: prompts' attachments, event notifications, codemode results, and compaction
  summaries, to write prompts with files and to read conversations from `pi.agent.watch`,
  `pi.agent.history`, and `pi.agent.export`.
- 1f91afb: feat: add the pi.manage permission for defining Pi agents.
- fee8c85: feat: a completed `pi.prompt.get` status carries the prompt's `answer`, readable however
  the agent's context changes later; read answers with it rather than through `turn.completed`'s
  `answerEntryId`.
- 89f4b91: feat!: remove `pi.prompt.run` and `pi.submission.get`, and drop the conversation `view`
  from `pi.agent.get`'s output. Submit prompts with `pi.prompt.submit` and wait for the prompt's
  `pi` turn events instead.
- a8e23eb: feat: `pi.prompt.get` tells where a prompt submitted with a request ID stands: queued,
  running, completed, or failed with the reason it will not be answered, or null when the agent
  never received it.
- d9330e8: feat: add `isPrincipalOnlyPermission` for the permissions apps never hold.
- 6cf853e: feat!: project scopes name their owner as a scope
  (`{ kind: "project", owner: { kind: "org", orgId }, projectId }`), and project segments embed the
  owner's segment (`project:org:<orgId>:<projectId>`).
- 51fc025: feat: `pi.prompt.submit` accepts `notifyWhenDone`, which notifies the calling agent, also
  in another scope, with the `turn.*` or `queue.dropped` event recording how the prompt ended.
- 5e469b1: feat: add the `invitations.create` provisioning operation, so a first-party app invites
  people as a member who authorized it.
- 38d0b8a: feat: add the `v0/provisioning` contract and `createBackofficeProvisioningClient` for
  first-party apps.
- 9ffd7fc: feat!: file links return `url` at Backoffice's public address, for people and services,
  and `sandboxUrl` for sandbox commands. Sandbox commands that used `url` switch to `sandboxUrl`.
- 47cff6f: feat!: remove the `capabilities.list` operation, the `capabilities.read` permission, and
  the `v0/capabilities` export. Use `integrations.discover` and `integrations.list` for connection
  status; `hooks.scopes.list` and `HookScopesListOutput` move to `v0/hooks`.
- 1edcf13: feat!: remove the `connections.*` operations and their schemas; configure services
  through `integrations.*`. Upload storage moves to `upload.storage.get` and
  `upload.storage.configure`.
- efdf67c: feat!: remove the `forms` permissions and the `forms.list`, `forms.create`,
  `forms.update`, and `forms.submissions.list` operations, as Backoffice no longer hosts Forms.
  Callers have no replacement; drop these operations and permissions from clients and role
  definitions.
- 80342a2: feat: export the Resend thread summary, detail, and message schemas.
- 4420fc7: feat: add the `reson8.realtime.token` operation, which mints a short-lived token for
  streaming audio to Reson8 directly.
- a8db51f: feat: add the `reson8.transcribe` permission and the `reson8.prerecorded.transcribe`
  operation, which transcribes an audio file from the workspace by path.
- 85fcbc5: feat: `events.routes.retry` runs a route that failed for good on a stored event again,
  with a fresh set of attempts, and returns the route as pending.
- eab9a21: feat: cap route ids at `AUTOMATION_EVENT_KEY_MAX_LENGTH` (512) characters, since a
  route's id keys the state of its failures; shorten longer ids before creating routes.
- 6573774: feat: add sandbox image and size selection with resumable workspaces.
- 62500ac: feat: make `BackofficeScope` generic over how a scope names its organization and project,
  and share one codec for scope path segments and route parameters.
- 40439d5: feat: organization and user scopes name the jurisdiction their objects are kept in
  (`"eu"`, `"us"`, or `null` for no preference), and organization records and provisioning results
  report it. Scopes parsed without one read as `null`, which is what every owner created before
  jurisdictions has; add `jurisdiction` wherever you build an organization or user scope.
- 65705da: feat: add `backofficeScopeProjectOwner`, the scope whose projects sit beside a workspace.
- b254c6c: feat: add scope parsing, comparison, and parse errors to v0/shared/scope, with strict
  scope schemas.
- 920e2b6: docs: describe what a `send_workflow_event` route sends when its `payload` is omitted:
  the whole triggering event
- 032547f: fix: a blob key's description says to give a shared blob's key whole, beginning with
  `/shared/<name>/`, leading slash included.
- 7623eb7: feat: add the `artifacts.sites.build` operation, which builds a
  `/workspace/**/<name>.site` directory into a served site
- 0dd2e37: feat: add the `artifacts.sites.dataStatus` operation, which reports the copy of a scope's
  automation data that its sites read
- 45471fa: feat: add `artifacts.sites.link`, a temporary URL that opens a built site in browsers
  outside Backoffice, and read each visit's requests and kept events with
  `artifacts.siteLogs({ path, link })`
- c1cb59a: feat: add the `artifacts.sites.logs` operation, which reads what a site's Worker logged
  and threw, request by request
- c1cb59a: feat: add the `artifacts.sites.request` operation, which requests a built site as a
  viewer would and returns its answer with what its Worker logged, threw, and fired
- 348c927: feat: add `existingRun` to `start_workflow` route actions. Omitted, or `"keep"`, a run
  with the rendered instance ID stays as it is and the route skips; `"restart_finished"` starts a
  finished run again.
- 9b33701: feat: export `STATE_FILE_MAX_BYTES`, the most bytes one workspace file holds.
- 9766eb4: feat!: `state.searchFiles` takes `keywords` (1–8 strings, matching any) instead of
  `query`; pass `keywords: [query]` to migrate.
- 169c08d: feat: remove the `telegram.*` and `resend.*` operations and the `telegram`, `resend`, and
  `reson8` permissions; the `backoffice#telegram` and `backoffice#resend` integrations replace them.
  `hooks.get` explains where an ingested event's payload sits.
- bca40c1: feat: publish each integration action's `validation` and run unchecked actions with
  `integrations.execute`'s `unchecked: true`.
- ac09cc7: feat: Add `upload.createDownloadLink` and `upload.createUploadLink`, which return
  temporary URLs that sandbox commands use to read or write workspace files.
- 61ad9ce: feat: `billing.usage.scope` reads what a scope used in a month, its meters and its
  workflows' AI cost, under the new `billing.readUsage` permission.
- 93cd522: feat: `pi.agent.watch` sends an agent's subagents and follows their conversations on the
  agent's own socket: `subagents` and `subagent` frames say where each subagent stands, and a client
  `subscribe`s to a subagent's conversation by its request ID, whose `view` and `ops` frames name
  it. The `subagents` frame lists the oldest that wait, those that run, and the newest of the
  others, with `older` saying which it leaves out; the `queue` frame counts the waiting ones
  (`waitingSubagents`); an app that asked shows by its `appSlug`. A socket follows at most
  `PI_AGENT_WATCH_SUBAGENT_LIMIT` subagents at once

  feat: `pi.agent.history` takes `subagent`, to page a subagent's conversation

- d37365b: feat: add `web.download`, which saves the file behind a public https URL into the
  workspace, behind the new `web.download` permission.
- 4c5b42e: feat: add `web.search`, which returns up to 10 pages for a query, and the `web.search`
  permission it requires.
- 4dbcbde: feat: remove the `api.webhooks.*` operations; inbound webhooks are set up as
  `webhook#<endpointId>` integrations. `secretFields` names nested secrets as dot-separated paths.
- d11b62c: feat: add the `workflow_instance_exists` route skip reason, for a `start_workflow` route
  whose rendered instance ID names a run that exists already.
- 7fe6622: feat: add the `workflow.instances.show` operation, which shows a durable workflow
  instance to the user as a card in the agent's conversation.
- 6e9ad46: feat: `workflow.instances.create` accepts `notifyWhenDone`, which notifies the calling
  agent, also in another scope, with a `workflows` `instance.completed` event naming the run's
  scope, status, output, and error.
- 1b61e2c: feat: add the `workflow.instances.terminate` operation, which terminates a durable
  workflow instance that has not ended yet and requires `workflow.modify`.
- ede5ff8: feat: add `backofficeWorkspaceOrganization`, the organization whose own workspace a scope
  is.
- dc1d027: feat!: remove the `upload.*` operations. Uploads are ordinary workspace files: read them
  with the `state.*` operations. File links move to `state.createDownloadLink` and
  `state.createUploadLink`, and the `FileLink` and `FileLinkInput` types to `v0/state`.
- fdb5fe4: feat: report the app workspaces and owned projects that Codemode context handles now name
  in `js.runs.get`. A tool call's scope can be an app workspace, `{ kind: "app", owner, appId }`,
  and a project names its owner: `current`, an organization, or an app workspace. Projects are
  created and listed on an organization from any scope, as `context.org(orgId).projects`.
- 55656fd: feat: `events.fire` takes an `idempotencyKey`, so an event fired again stores nothing
  more, and an `occurredAt`, so one sent late keeps its place in its type's state.
- fb90cf8: feat: add `@leyway/api/v0/shared/file-system`, which names the file system's roots and
  the paths in them the system gives a meaning (`FILE_ROOTS`, `WORKSPACE_PATHS`, `STATIC_PATHS`,
  `SYSTEM_PATHS`), and converts between workspace paths and Upload file keys. `SHARED_MOUNT_POINT`,
  `MARKETPLACE_LOCK_PATH`, and `piAgentAttachmentsKeyPrefix` are removed: to migrate, use
  `FILE_ROOTS.shared`, `WORKSPACE_PATHS.marketplaceLock`, and `agentAttachmentsKeyPrefix` from the
  new module. Downloading the workspace root with `@leyway/client` now fails before any request.
- 5471de2: fix: give forward accept senders a separate input type, so `acceptsCreate` and
  `acceptsUpdate` take a sender scope without a jurisdiction
- e850d12: feat: `events.list` takes `ofType: { source, eventType }` to list only one source's
  events of one type, newest first, such as
  `{ source: "feedback", eventType: "feedback.reported" }`. Its cursors continue the listing they
  came from.
- afcd4b2: feat: `feedback.report` sends a person's feedback on Leyway to the Leyway team, and
  `feedback.reportIssue` reports a problem with Leyway an agent ran into on its own, such as a tool
  that failed or a misleading declaration. Each takes a `message` and up to 10 `tags` to group
  reports by. Neither requires a permission.
- cdeb626: feat: add `pi.agent.archiveSubagents`, which transcribes each of an agent's ended
  subagents: its prose to `/workspace/agents/<agent>/subagents/<n>.md` and its entries as JSONL
  blobs under the same keys.
- cf8652a: fix: `pi.prompt.submit`, `pi.prompt.get`, and subagent reads refuse a request ID with NUL
  or a lone UTF-16 surrogate, which Pi cannot store; `piRequestIdSchema` validates one.
- e02ed86: feat: add `v0/publishing`, which lets an app's CI release the app as a trusted publisher,
  with `createBackofficePublishingClient` and `githubActionsIdTokenCredential` in `v0/client`.
- fdb5fe4: docs: describe an agent's `category` as the group it is listed under, null for none.
  People write only to the built-in `assistant` in Leyway and reach every other agent through agents
  and workflows, with `pi.submitPrompt`; an agent without a category is no longer an assistant.
- 5c22724: feat: `pi.prompt.submit` accepts `subagent`, which runs the prompt in a new conversation
  of the agent beside its own, and `pi.agent.messages` accepts `subagent` to read that conversation.
- aab1688: fix: remove `followUp` from Pi prompt `whenBusy`; busy sessions take prompts as steering
  input.
- 4c3ba00: feat: Add scoped project creation and cursor-paginated listing APIs.
- f5a9356: feat: add the `organizations.provisionForInvitee` provisioning operation, which creates
  an organization with a pending owner invitation for someone who need not have signed in yet
- 0d76b0b: feat!: rename `@fragno-dev/backoffice-api` to `@leyway/api`. Replace
  `@fragno-dev/backoffice-api` with `@leyway/api` in your dependencies and imports; the module paths
  after it are unchanged.
