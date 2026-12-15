# Sites: building, serving, and access

A site is a `<name>.site` directory under a scope's `/workspace`, with an optional `site.json`, an
optional `worker.js` and the modules it imports, and the static files under `public/`. This document
covers when a site is built, what a build does, and how a request reaches the site and who it lets
in. The agent-facing rules live in the `building-sites` skill
(`content/static/skills/building-sites/SKILL.md`).

| Concern                       | Code                                                               |
| ----------------------------- | ------------------------------------------------------------------ |
| Build tool                    | `app/fragno/runtime-tools/families/artifacts.ts`                   |
| Build queue, URL, data warmup | `workers/codemode-object.ts` (`buildSite`)                         |
| Build steps                   | `app/artifacts/sites/build.server.ts`                              |
| Build storage and pointer     | `app/artifacts/sites/site-store.server.ts`, `site-build.server.ts` |
| Routing to the site host      | `workers/app.ts`                                                   |
| Site host: access, headers    | `app/artifacts/sites/site-host.server.ts`                          |
| Hostnames                     | `app/artifacts/sites/site-host-names.ts`, `site-hosts.server.ts`   |
| Sign-in on Backoffice's side  | `app/routes/backoffice/sites/open.server.ts`                       |
| Tokens and cookies            | `app/artifacts/sites/site-session.server.ts`                       |
| Running the Worker            | `app/artifacts/sites/serve.server.ts`, `assets.server.ts`          |

## When a site is built

Nothing builds a site on its own. Writing files doesn't build it, a marketplace install that ships
one doesn't, and neither does opening it. A build runs only when someone calls the
`artifacts.sites.build` operation: an agent's Codemode run calls `artifacts.buildSite({ path })`,
and the Leyway API exposes the same operation. Until the first build, the site's URL answers "has
not been built". After a build, viewers keep getting that build until the next one succeeds.

```mermaid
flowchart TD
  A["Agent's Codemode run<br/>artifacts.buildSite({ path })"] --> T
  B["Leyway API / CLI<br/>artifacts.sites.build"] --> T
  T["buildSite tool<br/>(runtime-tools/families/artifacts.ts)"] --> AU["siteBuilderAuthority<br/>may the builder read site data, call site tools, emit events?"]
  AU --> DO["Scope's Codemode object<br/>CodemodeObject.buildSite"]
  DO --> Q{"Is a build of this<br/>site already running?"}
  Q -- yes --> W["Wait for it<br/>(one build per site at a time)"] --> S
  Q -- no --> S["Take one of the scope's<br/>SITE_BUILDS_AT_ONCE (2) slots"]
  S --> BS["build.server.ts buildSite"]
  BS --> R{"Outcome"}
  R -- rejected/failed --> F["Return the message.<br/>The previous build keeps serving."]
  R -- built --> WARM["If there's a worker.js:<br/>start copying the scope's data for sites<br/>(SITE_REPLICA.warm)"]
  WARM --> URL["Claim the scope's subdomain if new,<br/>return the site's url"]
```

Builds run in the scope's Codemode Durable Object, not in the Worker serving the request, so a
build's memory and CPU stay apart from Backoffice's request handling. When the builder lacks the
permissions a Worker needs, a site with `worker.js` fails to build: reading site data takes
`ARTIFACT_SITE_DATA_PERMISSIONS` plus the site tools' permissions. Emitting events (`firesEvents`)
is recorded in the build, so the Worker fires only when the person who built it could.

## What a build does

```mermaid
sequenceDiagram
  autonumber
  participant DO as Codemode object
  participant B as build.server.ts
  participant FS as Workspace files
  participant C as Codemode module builder
  participant L as Worker loader
  participant FC as Frontend compiler (cf-sandbox-bridge)
  participant ST as Site store (R2, or /workspace/.build)

  DO->>B: buildSite(sitePath, authority)
  B->>FS: read site.json (public, embedOrigins, dependencies, frontend)
  B->>FS: read worker.js and the .js modules it imports
  alt has worker.js
    B->>DO: authorizeWorker() and mayFire()
  end
  B->>FS: list public/** (≤ 1000 files, 50 MB, 1.9 MB each)
  opt frontend entries
    B->>FS: read src/** (≤ 1 MB) and public/**/*.html as text
  end
  B->>B: fingerprint sources + settings + builder + layout
  B->>ST: read pointer
  alt fingerprint equals the served build
    B-->>DO: built (nothing new written)
  else sources changed
    B->>C: bundle worker.js with site.json dependencies (npm install)
    C-->>B: Worker bundle
    B->>L: load the bundle once to check it starts
    opt frontend entries
      B->>FC: compileFrontend(src, public HTML, frontend.entries, frontend.dependencies)
      FC-->>B: main.js, app.css, assets/*
    end
    B->>ST: write builds/NEW_ID/worker.json
    B->>ST: write the frontend's files to builds/NEW_ID/public/...
    B->>ST: copy public/** byte for byte to builds/NEW_ID/public/...
    B->>ST: write builds/NEW_ID/index.json (last, so a build with an index is complete)
    B->>ST: swap the pointer (compare-and-swap in R2) to the new build, retire the old one
    B-->>DO: built
  end
```

Things to know:

- **The Worker** is `worker.js`, or for a site of files only, a built-in Worker that serves them.
  Codemode's module builder installs the npm packages that `site.json` lists under `dependencies`
  and bundles them into it.
- **The frontend** is what `site.json` lists under `frontend.entries`: scripts and stylesheets under
  `src/`, served at their path without `src/` (`src/main.jsx` at `/main.js`). Backoffice sends them
  to the bridge's `CodemodeCompiler.compileFrontend` (`CODEMODE_COMPILER` binding, or HTTP from
  Node; an in-process esbuild compiler in tests, `compile-node-frontend.ts`). The bridge installs
  `frontend.dependencies`, which the Worker doesn't get, and then:
  - **bundles each script** for the browser with `@cloudflare/worker-bundler` (esbuild), JSX through
    React. An import of a package that isn't installed fails the build.
  - **compiles each stylesheet** with Tailwind CSS 4
    (`packages/codemode/src/compiler/frontend-build.ts`). The bridge bundles Tailwind's own
    stylesheets, so its version is the compiler's. Packages' stylesheets are resolved through their
    `exports`. Classes come from the site's files and every package `@source`. Files a stylesheet
    references with `url()`, such as the design system's fonts, are emitted under `/assets/`; the
    npm installer keeps only text, so binary files are fetched at the installed version from
    jsDelivr at build time.

  A built file can't share a path with a file under `public/`, and both count toward the site's
  limits. This is how sites use `@leyway/design-system`; the `building-sites` skill makes it the
  default.

- **`public/` is copied as is.** Nothing there is compiled.
- **Builds are immutable.** Each build gets a fresh ID and is never changed afterwards. Only the
  pointer moves. A retired build keeps its files for 15 minutes, so requests that started on it can
  finish.
- **Storage.** Deployments with R2 site storage keep the pointer and builds in the scope's bucket,
  in its jurisdiction. Others keep them in the workspace under `/workspace/.build`.
- **Unchanged sources aren't rebuilt.** The fingerprint covers the sources, the settings, whether
  the Worker may fire, the builder, and `SITE_BUILD_LAYOUT`. A rebuild of identical sources returns
  at once.

## Hostnames

Sites are served only when `SITES_DOMAIN` is set, for example `ley.run`, or `localhost:5947` under
`pnpm dev`. On a scope's first build, the scope claims a three-word subdomain, such as
`quiet-amber-falcon`. The claim is written to R2 once and never changes. The scope gets two origins:

| Origin                                      | Serves                                                 |
| ------------------------------------------- | ------------------------------------------------------ |
| `https://quiet-amber-falcon.ley.run`        | The scope's private sites, to signed-in viewers        |
| `https://quiet-amber-falcon-public.ley.run` | The scope's public sites (`"public": true`), to anyone |

A site's URL is its path below `/workspace` at its origin, such as
`https://quiet-amber-falcon.ley.run/tools/todo.site/`. Public sites get a separate origin, so a
public page, and whatever visitors type into it, never runs where a viewer's session cookie reaches.

## Serving a request

`workers/app.ts` sends every request whose host is a subdomain of `SITES_DOMAIN` to the site host,
and every other request to Backoffice. Backoffice's own host never counts as a site host, even when
both share a domain under the dev server.

```mermaid
flowchart TD
  REQ["Request to *.SITES_DOMAIN"] --> H["readSiteHost: subdomain → claimed host + public?"]
  H --> SC{"Does a scope<br/>claim this host?"}
  SC -- no --> N404["404: serves no sites"]
  SC -- yes --> P{"Path under /__ley/?"}
  P -- "/__ley/sign-in (private host)" --> SI["Verify the ticket, set the session cookie"]
  P -- "/__ley/link" --> LK["Open a site link as a visit"]
  P -- "/__ley/sign-out" --> SO["Clear the session and visit cookies"]
  P -- no --> X{"Unsafe method<br/>from another origin?"}
  X -- yes --> F403["403"]
  X -- no --> PT["Read the site's pointer<br/>(cached ≤ 1 s per isolate)"]
  PT --> PUB{"Which host, and<br/>is the site public?"}
  PUB -- "public host, private site" --> NP["404: no public site"]
  PUB -- "private host, public site" --> RD["302 to the public host"]
  PUB -- "matching host" --> AC{"Access"}
  AC -- "private host, no session" --> SIGN["302 to Backoffice<br/>/backoffice/sites/open"]
  AC -- "visit expired" --> L401["401: open a new link"]
  AC -- "signed-in viewer" --> MR{"Viewer has upload.read<br/>on the site path?"}
  AC -- "link visit" --> MV{"Link still valid<br/>for this site?"}
  AC -- "public host, nobody" --> SERVE
  MR -- no --> V403["403"]
  MR -- yes --> SERVE
  MV -- no --> V403
  MV -- yes --> SERVE
  SERVE["serveSite: load the Worker for the build,<br/>forward the request"] --> HDR["Add host headers:<br/>CSP frame-ancestors ('self' + embedOrigins on public sites),<br/>form-action, Permissions-Policy"]
```

### Running the site's Worker

```mermaid
sequenceDiagram
  participant V as Browser
  participant H as Site host (Backoffice Worker)
  participant WL as Worker loader
  participant SW as Site Worker (worker.js bundle)
  participant A as env.ASSETS (SiteAssets)
  participant D as env.DATA (SiteData)
  participant R as SITE_REPLICA (scope's data copy)
  participant E as Automations

  V->>H: GET /tools/todo.site/api/todos
  H->>WL: get "site:SCOPE/workspace/tools/todo.site@BUILD"
  Note over WL: Warm until the next build, because the build ID is part of the name.<br/>The bundle is read only when an isolate starts.
  H->>SW: request at site path /api/todos,<br/>ley-* headers replaced by the host's viewer headers,<br/>the host's cookies removed
  alt static file
    SW->>A: env.ASSETS.fetch(request)
    A-->>SW: file from the build (via the cache)
  else data
    SW->>D: sql`SELECT ... FROM runs ...`
    D->>R: query (503 until the copy has caught up)
  else change
    SW->>D: fire({ type, payload, viewer })
    D->>E: event from source site:path<br/>(only if the build may fire, rate-limited)
  end
  SW-->>H: response
  H-->>V: response without Set-Cookie for the host's own cookies or the whole domain
```

A site without `worker.js` gets a built-in Worker that serves `public/` and nothing else. The site's
Worker has no network access: its only bindings are `ASSETS`, `DATA`, and the read-only tool
globals, which act for whoever built the site. A tail records what it logs and throws, for
`artifacts.siteLogs`.

## How viewers get access

### Private sites: Backoffice sign-in

A private site serves only people Backoffice signed in who have `upload.read` (read the workspace)
on the site's path in its scope. The site host never sees Backoffice's cookies, so it signs viewers
in through a one-time ticket:

```mermaid
sequenceDiagram
  autonumber
  participant V as Browser
  participant H as Site host (quiet-amber-falcon.SITES_DOMAIN)
  participant BO as Backoffice (/backoffice/sites/open)

  V->>H: GET /tools/todo.site/
  H-->>V: 302 to BO ?host&next&nonceHash<br/>Set-Cookie: sign-in nonce (host only)
  V->>BO: GET /backoffice/sites/open
  Note over BO: Requires the Backoffice login.<br/>Switches the token to the scope's organization if needed.
  BO-->>V: auto-submitting form with a ticket<br/>(viewer, authority, nonceHash, valid 60 s)
  V->>H: POST /__ley/sign-in ticket=...
  H->>H: verify the ticket against the nonce cookie
  H-->>V: 303 to next<br/>Set-Cookie: session (1 h), clear the nonce and any visit
  V->>H: GET /tools/todo.site/ (with the session)
  H->>H: mayRead: upload.read on the site path<br/>(token snapshot, or a live check cached 30 s)
  H-->>V: the site, with ley-viewer-id and ley-viewer-email set
```

The session covers the scope's host, not one site. Every request still checks that the viewer may
read the site at that path. Once the authority snapshot in the session has expired, a live check
answers, cached for 30 seconds per isolate.

### Public sites: anyone

With `"public": true` in `site.json`, the build's pointer marks the site public:

- It's served only at the `-public` host. Requests for it at the private host are redirected there,
  and the public host returns 404 for private sites.
- Nobody is signed in there, so requests carry no viewer headers, and events the site fires name no
  viewer.
- Only the site itself may frame its pages, unless `embedOrigins` lists other websites, which the
  host adds to `frame-ancestors`.

Changing a site between public and private takes effect on the next build. The site's URL changes
with it.

### Site links: agents and previews

`artifacts.createSiteLink({ path, url, viewer? })` signs a link that lasts 10 minutes. Making one
takes `upload.read` plus the site data permissions. Opening it at `/__ley/link` turns it into a
**visit**: a cookie for that one site, served as the link's viewer (or nobody). The visit's requests
run in a Worker of their own, and the events they fire are kept for the agent instead of reaching
Automations. Agents use links to screenshot sites with Browser Run and to read
`artifacts.siteLogs({ link })`. A link to a public site is re-signed for the public host and
continues there. A link to a public site can't name a viewer.

```mermaid
flowchart LR
  AG["Agent: artifacts.createSiteLink"] --> TOK["Signed link token (10 min)"]
  TOK --> OPEN["Browser opens /__ley/link?token=..."]
  OPEN --> PUBQ{"Site public?"}
  PUBQ -- yes, on private host --> RESIGN["Re-sign for the public host, 303 there"] --> OPEN
  PUBQ -- matching host --> VISIT["Set the visit cookie (one site, the link's viewer)<br/>303 to the link's page"]
  VISIT --> REQS["Requests: mayVisit checks the link's maker still may<br/>→ probe Worker, events kept, not fired"]
```
