---
name: admin
description: >
  Administer Backoffice. Use for admin.* tools, a scope's stuck or failing durable hooks,
  Marketplace curation, System-only publication overrides, bundled Marketplace seeding, or reading
  the feedback people and agents sent.
---

# Backoffice Administration

Read `/static/codemode/providers/admin.d.ts` before authoring admin calls. It defines the available
invitation, organization, feature flag, app, OAuth client, durable hook, and Marketplace
administration operations.

For Marketplace operations, also read `/static/codemode/providers/marketplace.d.ts`.

## Feature flags and entitlements

Feature flags turn code on and off while it rolls out. Entitlements are what an account may do
beyond the defaults, such as `email.recipients`, which lets a person's address email anyone. Both
are overrides of a default, set on a scope: `system`, `org:<slug>`, `user:<userId>`,
`app:org:<slug>:<appId>`, or `project:org:<slug>:<projectId>`. Flags accept every scope; each
entitlement names the scopes it accepts. The most specific override on a scope's chain decides: a
project's, then its app's, then its organization's or user's, then the system's.

From System context, list the flags in a scope with `admin.featureFlagsList({ scope: "org:acme" })`,
and see one, with the overrides that decide it, with
`admin.featureFlagsGet({ scope: "org:acme", key: "scope-probe" })`. Override it with
`admin.featureFlagsSet({ scope: "org:acme", key: "scope-probe", value: "on" })` (or `"off"`), and
remove the scope's override with
`admin.featureFlagsClear({ scope: "org:acme", key: "scope-probe" })`.

Entitlements have the same methods, `admin.entitlementsList` through `admin.entitlementsClear`, and
take any value the entitlement accepts:
`admin.entitlementsSet({ scope: "user:<userId>", key: "email.recipients", value: "anyone" })`.

## Durable hooks

Each object in a scope keeps a queue of durable hooks: work it does after a change commits, retried
until it succeeds. The `admin.hooks…` methods read and repair one object's queue in one scope, from
System context. Hooks are listed per scope only, so start from the scope in question.

To check a scope, list the `failed`, `processing`, and `pending` hooks of every object `object`
names: `admin.hooksList({ scope: "org:acme", object: "upload", status: "processing" })`.
`automations` and `workflows` are two separate queues; check both. An object the scope lacks or has
not set up fails with `<Object> has no durable hooks in <scope>`; move on to the next. Lists leave
out payloads; `admin.hooksGet` reads one hook with its payload.

Three states need action:

- **Failed**: the hook used up its attempts, or an administrator stopped it. Its `error` says why.
- **Stuck**: `processing` with `lastAttemptAt` more than 10 minutes ago. The object runs a stuck
  hook again after those 10 minutes, and each run counts an attempt, so a poison hook, one that
  takes its object down whenever it runs, fails by itself once its attempts are used up. Its `error`
  then says its previous attempt did not finish. To stop it sooner, `admin.hooksFail` stops it for
  good.
- **Overdue**: `pending` past its `nextRetryAt`, or with none and minutes old: the object's alarm
  was lost. `admin.hooksWake` fires the alarm now.

A `processing` hook younger than 10 minutes and a `pending` hook due later are healthy.

Auth keeps its own queue and has no 10-minute timeout: a running Auth hook stays `processing` until
it finishes, however long, and Auth sets interrupted hooks `pending` again only when it restarts, or
`failed` once their attempts are used up. An old `processing` Auth hook is therefore one still
running, or one whose object has not restarted since it went down; neither marks it a poison hook.

## Feedback

Feedback is kept as events in System scope, source `feedback`: `feedback.reported` for what people
sent with `feedback.report` or the sidebar's Feedback dialog, and `issue.reported` for problems
agents ran into and reported themselves with `feedback.reportIssue`. List each type newest first:

```js
async () => {
  const [people, agents] = await Promise.all(
    ["feedback.reported", "issue.reported"].map((eventType) =>
      events.list({ ofType: { source: "feedback", eventType }, limit: 50 }),
    ),
  );
  return { people: people.events, agents: agents.events };
};
```

Each event's `payload` holds the `message`, its `tags`, the scope it was reported in (`reportedIn`),
the `organizationId` that owns that scope, and the `reporter`: the person's `userId`, the
`agentName` whose turn sent it, and the installed app's `appId`, each null where none was involved.
Page further with each result's `nextCursor`. In the terminal:
`events.list --source feedback --event-type feedback.reported`.

## Featuring listings

Featured listings lead each Marketplace: the public `/marketplace` page shows only them, and
signed-in catalogs open on them. The execution scope decides which Marketplace is curated:

- System scope curates the public Marketplace and requires a System administrator.
- Organization scope curates that organization's Marketplace and requires an organization owner or
  admin.

`admin.marketplaceFeature` features a published listing. `startsAt` schedules the feature, `until`
ends it, higher `priority` shows first, and `note` adds a curator note. Featuring an already
featured listing replaces those settings. `admin.marketplaceUnfeature` removes an entry, and
`marketplace.featured` lists every entry as active, scheduled, expired, or hidden (no longer
published). A Marketplace holds at most 24 entries; featuring removes expired and hidden entries to
make room.

Confirm the intended settings or removal with `marketplace.featured`. System administrators browse
the public Marketplace they curate at `/backoffice/marketplace/system/system/marketplace`.

## Publication overrides

For manifest preparation, visibility, and dry-run validation, read
`/static/skills/marketplace-publishing/SKILL.md`.

`marketplace.publish` accepts `skipAuthorCheck` and `skipVersionCheck` only in System context. Use
these overrides for authorized backfills and version replacements.

Inspect the coordinating System workflow for execution failures. For a replacement, confirm that
workflow completed: the preexisting version in `marketplace.view` is not proof that its snapshot was
replaced. Until then, report acceptance and the workflow reference rather than completed
publication.

## Bundled seeding and replacement lifecycle

Use `admin.marketplacePushStatic` to publish bundled static Marketplace entries from System context.
Bundled seeding skips published versions unless forced, submits backfills through the System version
override, and never regresses the latest version. Its shared listing-root documents are initialized
separately; they are not part of release replacement.

`admin.marketplaceArchive` archives a listing System owns, `system#<slug>`, from System context: it
leaves the public Marketplace, its feature entry turns hidden, and installed copies keep working.
Bundled seeding fails for every entry while the bundle still holds an archived listing's entry, so
archive a bundled listing only once the deployment no longer bundles it. Organizations archive their
own listings from the listing's manage page.

`admin.marketplacePublishAppPackage` publishes a release from its files into a registered app's own
Marketplace, which only that app's installations install from (`packages.install` with
`visibility: "app"`). The app owns the listing, `app:<app slug>#<slug>`, and only the app uninstalls
it while it is installed. Versions are immutable there too: publish a changed package as a new
version.

To let an app's CI publish those releases and replace the app's actions without you, trust its
GitHub Actions jobs with `admin.appsUpdatePublishers`:

```js
await admin.appsUpdatePublishers({
  appId,
  publishers: [
    {
      kind: "github-actions",
      repository: "owner/name",
      repositoryId: "<id>",
      environment: "production",
    },
  ],
});
```

Ask the app's developer for the repository, its numeric ID, and the environment, and to protect that
environment. The app's action endpoint, requested permissions, and trust stay yours to change.
Publishers' action changes wait for each installation's approval, unless you made the app's actions
automatic: then they apply everywhere at once. `admin.appsList` shows each app's publishers, and
`events.list` in System scope the `publishing` events their releases record.

Workspace manifests and bundled System entries are capture adapters for the same release publisher.
Both freeze ownership, metadata, and file bytes before enqueueing `marketplace-package-publish`.
Replacements atomically write the complete file set and remove omitted files, then update the
catalog in a separate commit. The fingerprint covers metadata as well as files, and superseded
workflow restarts conflict instead of restoring older contents.
