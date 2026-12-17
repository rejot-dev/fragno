# Leyway site

Leyway's public site at leyway.com: the landing page, About, the cases and sales pages, the docs
(English and Dutch MDX in `content/docs`), the legal pages, the sitemap, and the public Marketplace.
A React Router app on its own Cloudflare Worker, drawn from `@leyway/design-system`. The app itself
is [Backoffice](../backoffice).

## Pages and languages

Pages live under their language, `/en/…` and `/nl/…`. A path without one, such as `/` or `/docs`,
redirects to the visitor's language: the one they chose with the switcher, else their browser's,
else English. The legal pages are English only.

## The public Marketplace

Listings live in Backoffice. The site reads them from Backoffice's `/api/site/marketplace` routes,
whose responses `@leyway/api/v0/marketplace` defines (`marketplaceSite*Schema`), and validates what
it reads, as the two deploy separately. Deployed, it reaches Backoffice through the `BACKOFFICE`
service binding.

## Sharing leyway.com with Backoffice

The site's Worker owns leyway.com as a custom domain. Backoffice's web Worker answers its own paths
there, `/backoffice*`, `/api/*`, `/.well-known/*`, `/assets/*`, and its PWA and email files, through
routes, which run before a custom domain (Backoffice's `wrangler.web.jsonc`). So the two never claim
one path:

- The site's build files are served from `/site-assets`.
- Backoffice's route manifest is at `/backoffice/__manifest`; the site's at `/__manifest`.
- Links from one app to the other load it as a document (`reloadDocument`), since neither router
  knows the other's routes.

## Local development

```sh
pnpm exec turbo dev --filter=@fragno-apps/leyway-site
```

The dev server's port is Backoffice's plus 1000 (6173 in the main worktree;
`@fragno-private/dev-server-port`). The Marketplace pages and the sitemap read this worktree's
Backoffice dev server over HTTP, so run it too for those. Wrangler's dev registry, which would
connect the service binding, names one Backoffice for every worktree. Links into Backoffice, such as
Log in, point at the site's own port in development.

## Deploy

The [Backoffice deploy workflow](../../.github/workflows/backoffice-deploy.yml) deploys the site
after Backoffice when its package changed since its live version.
