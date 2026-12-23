---
name: building-sites
description:
  "Sites: web apps at an address of their own, built from /workspace/**/<name>.site directories. Use
  when the user asks for a website or web app, to change or fix one, or for a link to one. A view of
  automation data inside Backoffice is a page instead."
---

# Building sites

A site is an artifact: a `<name>.site` directory anywhere under `/workspace`, built into a snapshot
served at its scope's own address, at the directory's path under `/workspace`, such as
`https://quiet-amber-falcon.ley.run/tools/todo.site/`. Only people signed in to Backoffice who may
read the scope's workspace open it, unless it is public, as Public sites describes. A site cannot be
inside another site.

```text
/workspace/tools/todo.site/
  site.json           settings, such as { "public": true }; leave it out for none
  public/index.html   the file at …/tools/todo.site/
  src/main.jsx        a frontend script, built into …/tools/todo.site/main.js
  src/app.css         a frontend stylesheet, built into …/tools/todo.site/app.css
  worker.js           handles every request, such as …/tools/todo.site/api/todos
  lib/todos.js        a saved module worker.js imports
```

A site's pages are React on Leyway's design system, `@leyway/design-system`: its components, its
Tailwind CSS theme, and its spacing tokens, starting from the starter site in
`/static/skills/building-sites/examples/starter/`, unless the user asks for another look. Read this
whole file before writing: Frontend says how pages are built; Serving, Public sites, and Writing
data cover the Worker.

## Steps

1. **Plan.** Split the site into files the browser loads as they are, which go under `public/`, and
   requests that need code on the server, such as reads of automation data, which `worker.js`
   answers. A site of files alone, its built pages included, needs no `worker.js`. List each page's
   parts as design-system components from
   `/static/skills/building-sites/references/design-system.md`, such as `SurfaceFacts` for the
   figures and a `SurfaceTable` of orders. What viewers add or change, such as TODOs, is kept as
   Writing data describes. The site serves the people who send and read; what the scope's own people
   do with what was sent, such as accepting or denying a request, happens in the workflow its event
   starts, as Starting workflows describes. Complete when every URL the site requests is a file
   under `public/`, a built frontend entry, or a route `worker.js` answers itself, every change a
   viewer makes has its event and the read that shows it, every decision on what viewers send waits
   in a workflow, and every part of every page is a component.
2. **Write.** Copy the starter's files into the site's directory, then save each file with
   `state.writeFile`, following Frontend and Serving below. Complete when every link between its
   files is relative, as Links defines, `site.json` lists the pages' scripts and stylesheet under
   `frontend.entries`, and `frontend.dependencies` holds `@leyway/design-system` with every other
   package, each at its version, as Versions defines, with no `<latest>` left.
3. **Build.** Run `artifacts.buildSite({ path })` with the site's directory, such as
   `/workspace/tools/todo.site`. Complete when it returns `{ status: "built", url }`; a `failed`
   result's `message` names what to fix, such as an import of a package `site.json` does not list.
4. **Check.** Request the site's `/` and every route its pages call with
   `artifacts.requestSite({ path, url })`, such as `url: "/api/todos?page=2"`, adding `method`,
   `headers`, and a text `body` for a route that takes a form or JSON, and `viewer` for a route that
   reads who is viewing, as Viewers defines. Each answer has the status, headers, and body a viewer
   would get from the latest build; `log`: what the Worker printed and threw while answering, or
   null when the host answered before the Worker ran, such as a 404 for a site without a build; and
   `events`: what the Worker fired, kept instead of fired unless the request sets `fire: true`, as
   Writing data describes. Fix what a 4xx or 5xx status, a wrong body, an exception in `log`, or a
   missing event names, then build and check again. To see a page as viewers do, open it in a real
   browser: `artifacts.createSiteLink({ path, url })`, adding `viewer` as for `requestSite` unless
   the site is public, returns a `url` that opens the site without signing in, for anyone who holds
   it during its 10 minutes, so pass it only to the tool; pass it to
   `cloudflare.browserRunCapture({ action: "screenshot", input: { url, gotoOptions: { waitUntil: "networkidle0" } } })`,
   so the page's scripts finish what they fetch, save the base64 `data`, decoded to bytes, with
   `state.writeFileBytes`, and look at it with `state.viewImage`. Then read what that visit
   requested and what its page would have fired, which is kept rather than fired, with
   `artifacts.siteLogs({ path, link })`; every opening of the link is a `visit` of its own. Browser
   Run reaches only sites whose build `url` starts with `https://`. Complete when every route
   answers as the pages expect and fires what it should, no `log` has an exception, and you have
   looked at a screenshot of every page, where Browser Run reaches the site: the design system's
   components on its background and font, with every value in place.
5. **Hand off.** Give the user the `url` the build returned; selecting the directory in Files also
   shows an "Open site" link. Where `url` is null, tell them the site is built and checked, but this
   Backoffice cannot show it to people. Complete when the user has the URL, or knows why there is
   none.

## Branches

- To change a site, edit its files, then build again. Viewers see the previous build until the new
  one succeeds, and the new one within a second after; a failed build keeps the previous one
  serving. The system keeps builds, under `/workspace/.build` or in storage of its own; leave them
  to it.
- When the build fails with "This deployment does not serve sites", tell the user this Backoffice
  does not serve sites; a page may serve the need instead.
- When a site fails or answers wrongly for the user, read what its Worker logged and threw with
  `artifacts.siteLogs({ path, errorsOnly: true })` before changing its code; pass
  `since: <ISO time of the last build>` to leave out requests the previous build handled. Each entry
  is one request: its path, status, outcome (`exception` when it threw, or a limit such as
  `exceededCpu`), console lines, and exceptions with their stacks. Logs keep the last day and the
  latest 200 requests, without those that printed nothing and answered below 500. Fix what the
  entries name, build again, and request the failing route with `artifacts.requestSite` before
  asking the user to reload.
- When building a site with `worker.js`, requesting it, or reading its logs fails as not granted a
  permission such as `store.read`, tell the user: a Worker reads all of the scope's automation data,
  so these need the read permissions of all of it. Give the agent those permissions, or build a site
  of files only.
- When the user asks for a site anyone may open, such as a landing page or a public form, make it
  public, as Public sites describes.
- When a site answers 503 or shows old data, check `artifacts.siteDataStatus({})`: whether the copy
  of the scope's data for sites is still running, how far it got, and its last error. Request again
  once it is `caught-up`.

## Frontend

The build bundles the scripts and compiles the stylesheets that `site.json` lists under
`frontend.entries`, with the npm packages under `frontend.dependencies`; the Worker installs none of
them. The starter in `/static/skills/building-sites/examples/starter/` is a complete page on the
design system: read its files with `state.readFile` and write them into the site's directory.

```text
examples/starter/
  site.json           the entries, and the packages at "<latest>"
  public/index.html   the page, linking the built main.js and app.css
  src/app.css         the design system's stylesheet
  src/main.jsx        a heading, figures, a chart, and a table from the design system
```

- **Versions:** each package at its stable release: the version npm tags `latest`, read from the
  registry, such as
  `web.extract({ url: "https://registry.npmjs.org/@leyway/design-system/latest" })`, and written
  exactly in place of the starter's `"<latest>"`, which no build installs. Versions under other
  tags, such as `canary`, are previews that may change.
- **Entries:** scripts (`.js`, `.jsx`, `.ts`, `.tsx`) and stylesheets (`.css`) under `src/`, served
  at their path without `src/`: `src/main.jsx` at `main.js`, `src/app.css` at `app.css`.
  `public/index.html` links them relatively, with `<script type="module" src="main.js">` and
  `<link rel="stylesheet" href="app.css">`. The modules they import live under `src/` too, at most 1
  MB in all. A file under `public/` at a built entry's path fails the build.
- **Scripts:** each is bundled into one browser module with the packages it imports, and JSX renders
  with React, so `react` is in `frontend.dependencies` for JSX. A package the site does not list
  fails the build, naming it.
- **Stylesheets:** compiled with Tailwind CSS 4, which the build brings, so `tailwindcss` stays out
  of `frontend.dependencies`. The design system's stylesheet starts:

  ```css
  @import "tailwindcss";
  @import "@leyway/design-system/theme.css";
  @import "@leyway/design-system/components.css";
  ```

  It gets the classes named in the site's `src/` files, its HTML under `public/`, and the design
  system's components, so write each class whole, such as `p-card`; a class built from parts at run
  time gets no CSS. Fonts the design system uses are served by the site under `assets/`.

- **Page root:** the design system's colours, such as a button variant's background, live under
  `data-backoffice-root`, so `<body>` carries it with the page's background, font, and text colour:
  `<body data-backoffice-root class="min-h-screen bg-[var(--bo-bg)] font-sans text-[var(--bo-fg)]">`.
  `class="dark"` on `<html>` switches to the dark theme.
- **Components:** each from its own entry point, named after its folder, such as
  `import { Button } from "@leyway/design-system/controls/button"`.
  `/static/skills/building-sites/references/design-system.md` lists them with their props, the
  charts there are, how to draw others, and the colours to draw with. Some components, such as
  `Button`, import `react-router`, so it is listed beside React. Tabs that switch what the page
  shows, such as `BackofficeTabHeader` items with `onSelect`, sit in Base UI's `Tabs.Root` with a
  `Tabs.Panel` per tab, so `@base-ui/react` is listed too, at its version as Versions defines.
- **Spacing:** the design system's tokens. Layout first, named for what the space is for: `px-page`
  for a column's inline padding, `py-section` between sections, `mt-heading` under a heading,
  `mt-stack` under a heading's text, `gap-cards` between cards, `p-card` inside one, `gap-gutter`
  between controls. Otherwise the 8px scale, such as `p-space-200` for 16px or `gap-space-100` for
  8px. Numeric spacing such as `p-4` lands between pixels on this theme.

## Serving

- **Worker:** `worker.js` default-exports `{ async fetch(request, env) { ... } }` and receives every
  request to the site. `new URL(request.url).pathname` is the path within the site, such as
  `/api/todos`. A site without `worker.js` serves its files and nothing else.
- **Files:** `env.ASSETS.fetch(request)` answers a `GET` or `HEAD` with the file under `public/` at
  the request's path, with a content type from its extension: a path ending in `/` gets that
  directory's `index.html`, and anything else is 404. Each file holds at most 1.9 MB, and `public/`
  at most 1000 files and 50 MB in all; a build over either fails and names it.

  ```js
  export default {
    async fetch(request, env) {
      const url = new URL(request.url);
      if (url.pathname === "/api/time") {
        return Response.json({ now: new Date().toISOString() });
      }
      const file = await env.ASSETS.fetch(request);
      // A single-page app answers its own routes with its page.
      return file.status === 404 ? env.ASSETS.fetch(new Request(new URL("/", url))) : file;
    },
  };
  ```

- **Data:** `env.DATA.sql` reads the scope's automation data with the SQL pages read it with: one
  SELECT, which may start with `WITH`, over the relations `PageRelations` declares in
  `/static/codemode/page-schema.d.ts`, such as `runs`, `events`, `event_state`, and `agents`. It is
  a tagged template: each `${value}` binds as a parameter, a list reads as `IN (${list})`, a `Date`
  as milliseconds since the epoch, and another `sql` query nests as its SQL. Awaiting a query
  returns its rows as objects by column, with values as SQL holds them: times as milliseconds since
  the epoch, booleans as 0 or 1, and JSON as text, read with `->>`. Reads follow changes within
  moments. The data is copied for sites from the site's first build; until that copy is done, a
  request that reads it gets 503, "unavailable while its data is copied", whatever the Worker does
  with the error. A query that writes, holds two statements, names an unknown relation, or returns
  more than 10000 rows or 4 MB throws, with a message naming what to fix. Everyone who opens the
  site sees what the Worker returns, so it returns only what the site is for.

  ```js
  export default {
    async fetch(request, env) {
      const { sql } = env.DATA;
      const url = new URL(request.url);
      if (url.pathname === "/api/runs") {
        const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
        const statuses = url.searchParams.getAll("status");
        return Response.json(
          await sql`SELECT workflowName, status, createdAt FROM runs
            WHERE createdAt >= ${since} AND status IN (${statuses})
            ORDER BY createdAt DESC LIMIT 50`,
        );
      }
      return env.ASSETS.fetch(request);
    },
  };
  ```

- **Tools:** the Worker calls the tools sites may call as programs call them, through the same
  globals, so a saved module it imports calls them as it does in a program. Calls work while the
  Worker answers a request, not while its modules load. Today these are `state`'s reads: `readFile`,
  `readFileBytes`, `readJson`, `exists`, `stat`, `readdir`, `readdirWithFileTypes`, `glob`,
  `searchText`, and `searchFiles`, which read files as they are when the request comes. Calls act
  for whoever built the site, with the permissions they hold when the call runs; calling any other
  tool throws, naming those a site may call. Changes go through events, as Writing data describes.
  Everyone who opens the site sees what the Worker returns, so it returns only what the site is for.
- **Imports:** `worker.js` imports saved `.js` modules by relative path, at most 1 MB of source in
  all, and npm packages that `site.json` lists under `dependencies` with their versions, such as
  `{ "dependencies": { "zod": "4.1.5" } }`, at their versions as Frontend's Versions defines: a
  range may install a newer version the next time the site is built. The build bundles each package
  into the Worker, which runs with Node.js compatibility. The frontend lists its own, as Frontend
  describes.
- **Viewers:** each request carries `ley-viewer-id` and `ley-viewer-email` headers naming who is
  viewing, which only the host sets. `artifacts.requestSite` sets them from its
  `viewer: { id, email }`, and refuses `ley-` headers of its own. Requests to a public site carry
  none.
- **Isolation:** the Worker has no network, so `fetch` throws, and no bindings besides `ASSETS` and
  `DATA`, and the tool globals. It receives the cookies the scope's sites set; a cookie it sets for
  the whole domain is dropped. The scope's sites share one address, and with it cookies and browser
  storage, so name cookies and storage keys after the site.
- **Host headers:** every answer carries headers the site can add to but not loosen: no other site
  may frame its pages, forms post only to its own address, and camera, microphone, location, and
  payments are off. Requests other than GET, HEAD, and OPTIONS from other sites' pages are refused.
  A service worker controls at most its site's directory: `Service-Worker-Allowed` is dropped.
- **Logs:** what the Worker prints with `console` and every exception it lets escape is kept with
  the request, for `artifacts.siteLogs`. Log what helps find a mistake, such as a query's
  parameters, and keep secrets out.
- **Memory:** module-level variables last while the Worker stays loaded, and every build starts them
  empty. Treat them as a cache.
- **Browser:** scripts in `public/` are served as written; build scripts that import packages as
  Frontend describes.

## Public sites

A site whose `site.json` sets `"public": true` serves anyone who opens its URL, without signing in,
at the scope's public address, such as `https://quiet-amber-falcon-public.ley.run/tools/todo.site/`.
Set it and build again to make a site public; remove it, or set `"public": false`, and build again
to make it private. Each build returns the site's `url`, which changes with it: give the user the
new one. Links to the old address lead to the new one while the site is public, and stop working at
the public address once it is private again.

- **Ask first.** Make a site public only when the user asked for it by name or plainly meant it,
  such as "a page our customers can open". Tell them its URL is open to anyone who has it.
- **Viewers:** no request names a viewer, even from someone signed in, so `viewer` is null in every
  event the Worker fires. Ask visitors for what the site needs, such as their email in a form.
- **Data:** the Worker returns what it reads to anyone on the internet. Answer each route with the
  columns and rows its page shows, selected by fixed SQL: never put SQL, a relation, or a column
  from the request into a query, never return whole rows of `kv_store`, `connections`, `agents`, or
  `events`, and leave out routes that list or debug data. Bind what a visitor sends only as a value,
  such as an id they look up.
- **Events:** every visitor shares the one count of events naming no viewer, as Writing data
  describes, so a public site fires only for what a visitor does on purpose, such as sending a form,
  not for page views.
- **Address:** the scope's public sites share their address, and with it cookies and browser
  storage, with each other but not with its other sites. Show what visitors send as text, such as
  with `textContent`, never as HTML, so no visitor's script runs in another's browser.
- **Embedding:** only the site itself may show its pages in a frame. To show a public site on
  another website, such as a booking form in a popup, list that website's origins in `site.json`,
  such as `{ "public": true, "embedOrigins": ["https://example.com"] }`, and build again. Each is a
  scheme and host alone, or `http://localhost:*` to allow any local port while the website is
  developed; a private site names none. Give the user a snippet for their website that opens the
  site's `url` in an `<iframe>`; the page in the frame asks the website to close it with
  `parent.postMessage`, which the snippet accepts only from the site's origin.

## Writing data

A site writes nothing itself: the Worker fires an **event** for each thing a viewer adds or changes,
and reads them back with `env.DATA.sql`: what each item is now from `event_state`, and what happened
from the `events` relation, in the order it was fired.

- **Fire:** `await env.DATA.fire({ type, payload, viewer })` fires an event into the scope's
  automations from the source `site:<path>`, such as `site:/workspace/tools/todo.site`, and returns
  `{ eventId }`, which is null when `artifacts.requestSite` keeps the event. Give each kind of thing
  one type, such as `todos.changed`, and put in `payload` everything the site shows, such as the
  viewer's email from `ley-viewer-email`: an object of at most 64 KB, as JSON reads it. `viewer`,
  such as `request.headers.get("ley-viewer-id")`, names whom the event concerns, as its subject. A
  viewer fires at most 60 events every 10 seconds on a site, and events naming no viewer share one
  count; past it, `fire` throws.
- **Permission:** a Worker fires only when whoever built it may emit events, which the build's
  `firesEvents` reports. When it is false for a site that fires, tell the user firing needs
  `events.emit`.
- **Items:** give each thing the site keeps an id, such as `crypto.randomUUID()` for a new guestbook
  note, and fire the whole thing with every change. Before the first fire, create its **keyed
  type**, which needs `events.manage`:
  `events.catalogCreate({ source: "site:/workspace/tools/todo.site", eventType: "todos.changed", label: "TODO changed", keyPath: "$.todo.id" })`.
  Read the site's items, whether they only grow or also change, from `event_state` by `source` and
  `eventType`, reading the payload with `->>` and leaving out deletions, as below. Read
  `/static/skills/building-automations/references/event-state.md` before changing the key path.
- **History:** `events` holds what was fired, for activity such as the latest notes or changes per
  day. Events are deleted in time, so items and all-time counts come from `event_state`.
- **Timing:** a fired event reaches reads within moments, so the page shows a change at once from
  what it sent, then reads again every second until it appears. The source is the site's path: a
  moved site reads none of the events it fired before, and needs its types created again under its
  new path.
- **Check:** `artifacts.requestSite` keeps the events its request fires, with their payloads, and
  fires none, so checking adds no data. With `fire: true` it fires them as a viewer's request does
  and gives each its `eventId`: a real change, which the site then shows like any other, so fire
  only what the user expects, such as a request marked as a test.

```js
const SOURCE = "site:/workspace/tools/todo.site";

export default {
  async fetch(request, env) {
    const { sql, fire } = env.DATA;
    const url = new URL(request.url);
    if (url.pathname === "/api/todos" && request.method === "GET") {
      // Each TODO as it is now, latest change first, without the deleted ones.
      const rows = await sql`SELECT payload ->> '$.todo' AS todo FROM event_state
        WHERE source = ${SOURCE} AND eventType = 'todos.changed'
          AND payload ->> '$.action' != 'delete'
        ORDER BY occurredAt DESC`;
      return Response.json(rows.map((row) => JSON.parse(row.todo)));
    }
    if (url.pathname === "/api/todos" && request.method === "POST") {
      // { action: "save" or "delete", todo: { id, text, done } }
      const { action, todo } = await request.json();
      const viewer = request.headers.get("ley-viewer-id");
      await fire({ type: "todos.changed", payload: { action, todo }, viewer });
      return Response.json(todo, { status: 202 });
    }
    return env.ASSETS.fetch(request);
  },
};
```

### Starting workflows

When what a viewer sends needs work beyond keeping it, such as someone accepting or denying a
support request, its event starts a workflow, and the work happens there. Build the route and the
workflow with `/static/skills/building-automations/SKILL.md`.

- **Route:** triggered by the site's source and the event's type, with the action `start_workflow`,
  `organization-automation` authority granted only what the workflow does, and an
  `instanceIdTemplate` such as `support-${event.id}`. The event acts for nobody, so routes with
  other authority fail on it.
- **Decisions:** the workflow shows what the viewer sent and collects the decision with a form, then
  waits for it, as Collecting workflow input in `/static/skills/generating-backoffice-uis/SKILL.md`
  describes. Whoever decides acts on the run in Backoffice; `workflow.showInstance({ instanceId })`
  shows it to the user.
- **Progress:** the Worker names the run from the `eventId` that `fire` returned, and reads its
  `status` and `output` from `runs`, such as
  `` sql`SELECT status, output FROM runs WHERE instanceId = ${"support-" + eventId}` ``, so the page
  tells the viewer whether their request waits or was decided.
- **Check:** request the route that fires with `fire: true`, then follow the hand-off: the run's id
  comes from the `eventId` in the answer's `events`, as the route's `instanceIdTemplate` names it;
  read it with `workflow.getInstance({ instanceId })` once the route started it, and send it the
  decisions it waits for with `workflow.sendEvent`, as its form would. Complete when the run reached
  its end, and the Worker's progress read shows it. Tell the user about the test request it made.

### Checked changes

When a change must be checked against what is there, such as booking a free slot, the Worker fires a
request, such as `booking.requested`, and a **keyed run** decides. Its route's instance ID names
what is claimed, such as `booking-${event.payload.slotId}`, so the first request starts the run and
later ones find the slot taken. Read `/static/skills/building-automations/references/keyed-runs.md`.

The run fires what it accepted as an event of its own source, such as `bookings` `booking.changed`,
keyed on the slot and naming the accepted request's event id; only the site fires the site's source.
The Worker shows bookings from `event_state` by that source, and tells each viewer whether theirs
was the one accepted. Event state trails the events, so it shows what was decided and the run
decides.

The first request holds the slot for good, also while its run has failed, until its failed step is
retried. Where a slot can open again, keep a count of its releases in the booking, and have the run
that refuses or cancels one fire it with the count raised. The Worker reads the count from
`event_state` into each request, and the instance ID names it, such as
`booking-${event.payload.slotId}-${event.payload.releases}`: a request that read an old count finds
that run taken.

### Erasing data

Delete an item's state with `events.stateDelete`, which needs `events.manage`, and it is gone from
the site. Its events are deleted later on their own.

## Links

The site lives under a path, so every URL inside it is relative to the file that names it:
`href="app.css"`, `fetch("api/todos")`, `src="./img/logo.png"`, and `href="../"` from a
subdirectory. A URL starting with `/`, such as `/api/todos`, leaves the site. A sibling site in the
same directory is `../other.site/`.
