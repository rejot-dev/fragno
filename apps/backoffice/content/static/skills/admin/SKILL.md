---
name: admin
description: >
  Administer Backoffice. Use for admin.* tools, Marketplace curation, System-only publication
  overrides, bundled Marketplace seeding, or reading the feedback people and agents sent.
---

# Backoffice Administration

Read `/static/codemode/providers/admin.d.ts` before authoring admin calls. It defines the available
invitation, organization, feature flag, app, OAuth client, and Marketplace administration
operations.

For Marketplace operations, also read `/static/codemode/providers/marketplace.d.ts`.

## Feature flags and entitlements

Feature flags turn code on and off while it rolls out. Entitlements are what an account may do
beyond the defaults, such as `email.recipients`, which lets a person's address email anyone. Both
are overrides of a default, set on a scope: `system`, `org:<slug>`, `user:<userId>`,
`app:org:<slug>:<appId>`, or `project:org:<slug>:<projectId>`. Flags accept every scope; each
entitlement names the scopes it accepts. The most specific override on a scope's chain decides: a
project's, then its app's, then its organization's or user's, then the system's.

From System context, list the flags in a scope with `admin.feature-flags.list --scope org:acme`, and
see one, with the overrides that decide it, with
`admin.feature-flags.get --scope org:acme --key scope-probe`. Override it with
`admin.feature-flags.set --scope org:acme --key scope-probe --value on` (or `off`), and remove the
scope's override with `admin.feature-flags.clear --scope org:acme --key scope-probe`.

Entitlements have the same commands under `admin.entitlements`, and take any value the entitlement
accepts: `admin.entitlements.set --scope user:<userId> --key email.recipients --value anyone`. The
JavaScript methods are `admin.featureFlagsList`, `admin.featureFlagsGet`, `admin.featureFlagsSet`,
`admin.featureFlagsClear`, and the same for `admin.entitlements…`.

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

The shell command `admin.marketplace.feature` features a published listing. `--starts-at` schedules
the feature, `--until` ends it, higher `--priority` shows first, and `--note` adds a curator note.
Featuring an already featured listing replaces those settings. `admin.marketplace.unfeature` removes
an entry, and `marketplace.featured` lists every entry as active, scheduled, expired, or hidden (no
longer published). A Marketplace holds at most 24 entries; featuring removes expired and hidden
entries to make room. In JavaScript, use `admin.marketplaceFeature`, `admin.marketplaceUnfeature`,
and `marketplace.featured`.

Confirm the intended settings or removal with `marketplace.featured`. System administrators browse
the public Marketplace they curate at `/backoffice/marketplace/system/system/marketplace`.

## Publication overrides

For manifest preparation, visibility, and dry-run validation, read
`/static/skills/marketplace-publishing/SKILL.md`.

`marketplace.publish` accepts `skipAuthorCheck` / `--skip-author-check` and `skipVersionCheck` /
`--skip-version-check` only in System context. Use these overrides for authorized backfills and
version replacements.

Inspect the coordinating System workflow for execution failures. For a replacement, confirm that
workflow completed: the preexisting version in `marketplace.view` is not proof that its snapshot was
replaced. Until then, report acceptance and the workflow reference rather than completed
publication.

## Bundled seeding and replacement lifecycle

Use `admin.marketplacePushStatic` to publish bundled static Marketplace entries from System context.
Bundled seeding skips published versions unless forced, submits backfills through the System version
override, and never regresses the latest version. Its shared listing-root documents are initialized
separately; they are not part of release replacement.

`admin.marketplacePublishAppPackage` / `admin.marketplace.publish-app-package` publishes a release
from its files into a registered app's own Marketplace, which only that app's installations install
from (`packages.install` with `visibility: "app"`). The app owns the listing,
`app:<app slug>#<slug>`, and only the app uninstalls it while it is installed. Versions are
immutable there too: publish a changed package as a new version.

To let an app's CI publish those releases and replace the app's actions without you, trust its
GitHub Actions jobs with
`admin.apps.update-publishers --app-id APP_ID --publishers-json '[{"kind":"github-actions","repository":"owner/name","repositoryId":"ID","environment":"production"}]'`.
Ask the app's developer for the repository and environment, and to protect that environment;
`gh api repos/<owner>/<name> --jq .id` prints the ID. The app's action endpoint, requested
permissions, and trust stay yours to change. Publishers' action changes wait for each installation's
approval, unless you made the app's actions automatic: then they apply everywhere at once.
`admin.apps.list` shows each app's publishers, and `events.list` in System scope the `publishing`
events their releases record.

Workspace manifests and bundled System entries are capture adapters for the same release publisher.
Both freeze ownership, metadata, and file bytes before enqueueing `marketplace-package-publish`.
Replacements atomically write the complete file set and remove omitted files, then update the
catalog in a separate commit. The fingerprint covers metadata as well as files, and superseded
workflow restarts conflict instead of restoring older contents.
