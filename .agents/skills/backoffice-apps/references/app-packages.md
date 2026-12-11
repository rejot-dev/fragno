# App packages

A package is how an app puts its own logic inside Backoffice: agents, Automations routes, event
definitions, workflow scripts, and files such as skills, published in the app's own Marketplace and
installed by the app into the workspaces its installation reaches. The logic calls back into the app
through its declared [actions](actions-and-events.md), so the package is the app's half of the loop
that runs in Backoffice.

Read [app packages](../../../../apps/backoffice/app/fragno/apps/README.md#app-packages) for
Backoffice's rules: visibility, stewardship, upgrades, uninstalling. Then adapt a reference:

| Reference                                                                             | Installs into                    | Upgrades                                       |
| ------------------------------------------------------------------------------------- | -------------------------------- | ---------------------------------------------- |
| CRM ([`marketplace/`](../../../../apps/crm/marketplace), third-party)                 | The organization's own workspace | After a deploy, from the `Crm` object's start  |
| Bookkeeping ([`marketplace/`](../../../../apps/bookkeeping/marketplace), first-party) | Each project it provisions       | After a deploy, and reinstalls a missing agent |

CRM's package is the small one: one agent that works through the CRM's actions, the CRM's two event
definitions, and a route that asks the agent to draft a follow-up whenever an admin asks for one in
the CRM. Read its [release reader](../../../../apps/crm/workers/backoffice/agent-package-release.ts)
and [installer](../../../../apps/crm/workers/backoffice/agent-package.ts).

## 1. Keep the package in the repository

The package lives on disk in the app's repository, beside the code that installs it, and is reviewed
like code: the repository is the audit trail of what the app puts into people's workspaces, and
every published version traces back to a reviewed commit.

```text
marketplace/<package slug>/
  manifest.json            { slug, metadata, version }: the listing and the version the app ships
  package/
    .marketplace/installation.json   permissions, agents, routes, eventDefinitions
    automations/*.workflow.js        workflow scripts its routes start
    skills/<name>/SKILL.md           files installed beside them
```

- Read the folder in one pure module, validated with `marketplacePackageDeclarationSchema` and
  `marketplaceListingMetadataSchema` from `@leyway/api/v0/marketplace`. The worker bundles the files
  with an exhaustive `import.meta.glob` (`.marketplace/` is hidden); the setup script reads them
  from disk, since `tsx` has no glob.
- Write the app's event source as `{{eventSource}}` and replace it with `app:<appId>` when
  publishing: each Backoffice assigns its own app ID.
- Bump `version` with every change under `package/`. Published versions are immutable: publishing a
  version again with other files fails. Only the shipped version is on disk; earlier ones stay
  published in Backoffice.

**Complete when:** the shipped release is reproducible from the repository alone, and both the
worker and the setup script read it through the same module.

## 2. Make the package call the app

Add each action the package needs to the app first, as
[actions](actions-and-events.md#add-an-action) describes, then name it from the package:

- **Agents:** instructions name `integrations.actions({ connectionId: "app#<slug>" })` and
  `integrations.execute({ connectionId: "app#<slug>", actionId, input })`, list the action IDs and
  what each is for, and treat what actions return as data. Give the agent `integrations.read` and
  `integrations.execute`.
- **Routes:** trigger on the app's events (`source: "{{eventSource}}"`), and declare those events'
  definitions, which give them labels and payload schemas. Pick the authority by who fired the
  event: `delegated-user` for events fired as a linked person, so the route works for them, or
  `organization-automation` for events fired as the installation. Grant `integrations.execute` on
  `{ scope: { kind: "current" }, connectionId: "app#<slug>" }` only. Whatever the authority, the
  installation that caused the event narrows the route's work to the installation's grants.
- **Declaration `permissions`:** exactly what the routes' grants use. Installing approves them, and
  the installation must hold each one.

Actions outlive package versions: a workspace keeps running the version it installed until the app
installs the next, so keep accepting calls the previous version makes.

**Complete when:** every action the package names is declared and served, and each route's grants
are the declaration's permissions.

## 3. Request what installing needs

Request `packages.install`, `packages.read` (to read what is installed with `packages.get`), and
every permission in the declaration. Installing needs none of the permissions the package's agents
list.

- **Third-party:** owners grant them. Existing installations keep their grants, and the install page
  shows newly requested permissions unchecked, so the owner checks them on "Connect again". Gate
  installing on the claimed grants, and tell the app's admin which ones are missing.
- **First-party:** grants follow the request within a minute.

## 4. Publish from `backoffice:connect`, then from CI

After registering the app, publish the shipped release from System scope, as a global administrator:
`admin.marketplace.publish-app-package` with the app ID, package slug, version, metadata, and text
files. Its listing ID is `app:<app slug>#<package slug>`; check the result names it. A release is
`requested` until Backoffice finishes publishing it, and installing it fails until then.

Releases after that come from the app's deploy, with no administrator present, once an administrator
trusts its GitHub Actions jobs to publish it
([trusted publishing](../../../../apps/backoffice/app/fragno/apps/README.md#trusted-publishing)):
one repository's jobs in one environment, which the developer protects. Ship a release script the
deploy job runs in two parts around deploying the app's new version: packages before it, since the
new version installs them on start, and actions after it, once its endpoint serves them.

1. Grant the job `id-token: write` and run it in that environment.
2. Call `createBackofficePublishingClient` from `@leyway/api/v0/client`, with
   `githubActionsIdTokenCredential` reading `ACTIONS_ID_TOKEN_REQUEST_URL` and
   `ACTIONS_ID_TOKEN_REQUEST_TOKEN`.
3. **Before deploying:** read the registration with `app.get` and stop, naming the difference, when
   its requested permissions, member reach, or trust differ from the checkout's: those changes need
   an administrator to run `backoffice:connect`. Then publish each package with `packages.publish`,
   from the same module `backoffice:connect` reads them with, and poll `packages.status` with the
   `workflowInstanceId` it answered every few seconds until it says `published`. Fail the deploy
   when it says `failed`, or after a few minutes: the new version's installs fail while a release is
   still publishing.
4. **Deploy** the app.
5. **After deploying:** replace the actions with `app.updateActions`. Installations approve the new
   revision before calling new or changed actions, but a declaration an administrator made automatic
   applies to every installation at once, so it must not name actions the endpoint does not serve
   yet. Keep serving the previous declaration's actions too: installations that have not approved
   the new revision, and workspaces still running an older package version, call them.

An administrator keeps the actions' endpoint and whether their changes apply without installations'
approval (`changeApproval: "automatic"`): a publisher's declaration keeps both as they are.

## 5. Install and upgrade from the app

Install with the installation's credential, from durable work such as a Durable Object alarm, never
in a page request:

```ts
await client.call(scope, "packages.install", {
  listingId: "app:<app slug>#<package slug>",
  version, // the shipped version; omitting it installs the latest
  installationRoot: "/workspace/<app slug>",
  permissions: declaration.permissions,
  visibility: "app",
});
```

- **Where:** a scope the installation reaches, under an organization: the organization's own
  workspace for an installation over everything it has, or each project. Personal installations
  install no packages.
- **When:** after claiming an installation (or provisioning a project), and on the object's start,
  which after a deploy shipping another version upgrades it. Connecting again is how an admin
  retries.
- **State:** keep none by default. Leyway's `packages.get` says which version a workspace has:
  install only when it is not the shipped one. Asking again while an install of a version runs
  answers with that run, so asking on every start is safe. Show the app's admin what `packages.get`
  says, live.
- **Failure:** a run fails when members defined an agent of the package's name, or edited a file an
  upgrade would replace; the package then stays missing or at its old version, and the next start or
  connection tries again. An unreachable Backoffice or an unknown outcome retries later;
  `authentication_failed` means the installation is gone.

Track installs yourself only when the app needs what Leyway's record lacks, as Bookkeeping does
across many projects: keep `installing(version, workflowInstanceId | null)` before asking, follow
the run with `packages.status` (its `workflowScope` is the organization) to show why one failed or
to stop retrying it, and finish it before installing another version, since two versions' runs race.

**Complete when:** connecting installs the shipped version, a deploy shipping another version
upgrades every workspace, and the app's admin can see which version Leyway has.

## 6. Prove it

Scenarios: `FakeBackoffice` publishes releases (`admin.publishAppPackage`), installs them, runs
their routes' workflow scripts, and exposes `installedPackages`, `agents`, `prompts`, and
`workflowRun` per workspace (`project: null` for the organization's own). `admin.defineAgent` causes
a conflict; `holdInstalls` keeps runs going. Cover connecting, a deploy's upgrade, a failed install,
and the route's prompt, then play the agent's turn by calling the app's actions as the person it
acts for, as CRM's
[agent package scenarios](../../../../apps/crm/app/settings/agent-package.scenario.test.ts) do. The
fake records prompts but runs no model.

Live: run `backoffice:connect`, connect a local organization, and check `packages.ls`,
`pi.listAgents`, and `router.list` there. Trigger the route from the app, then read the run with
`workflow.getInstance` and the agent's answer with `pi.getPrompt`, and see its calls land in the
app.
