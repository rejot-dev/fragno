# Leyway

Leyway (leyway.com) is the AI-native automation product in `apps/backoffice`: people describe how
their business runs, and agents write it as workflows that run the same way every time, ask before
they act, and record every step. This repository exists to build Leyway.

Backoffice is Leyway's internal name. It stays the name in code, APIs, and agent files, including
the rest of this file; text people read, such as UI copy, page titles, emails, and the root README,
says Leyway.

Fragno, the framework in `packages/`, is how we build it. Backoffice's features are built from
Fragments: full-stack libraries spanning frontend hooks, backend routes, and database models. Change
Fragno when Backoffice needs a primitive.

Pre 1.0 means FULL BREAKING CHANGES in Backoffice and Fragno, even in the data layer. We want to
find the optimal API for our users.

## Components

Add UI components to the design system package (`packages/design-system`,
`@leyway/design-system`) when they are reusable or need to be designed in Storybook,
including landing page sections. Move an existing component there when Storybook work needs it.
Components that depend on Backoffice runtime data or routes stay in `apps/backoffice`.

## Spacing

Always use the design system's spacing system for margin, padding, gap, and space-between, in
Backoffice, Bookkeeping, and every package on the design system's theme. Never use numeric Tailwind
spacing (`p-4`, `mt-2.5`, `gap-6`): the theme's `--spacing` unit is 3.2px, so those land between
pixels. The `design-system-spacing/use-spacing-scale` lint rule rejects them. The tokens are defined
in `packages/design-system/src/theme.css` and shown in Storybook under Foundations → Spacing.

- **Layout tokens first**, named for what the space is for. They grow at `sm` and `lg`:
  - `page`: the content column's inline padding (`px-page`).
  - `section`: between sections, and a band's padding (`pt-section`, `py-section`).
  - `heading`: between a section's heading and its content (`mt-heading`).
  - `stack`: between a heading and the text under it (`mt-stack`).
  - `cards`: between a grid's cards or columns (`gap-cards`).
  - `card`: inside a card (`p-card`).
  - `gutter`: between adjacent controls (`gap-gutter`).
  - `pane`: an app page's padding, which its tab header's row shares (`p-pane`).
- **Otherwise the scale**, 8px based and named for its multiple of 8px: `space-025` (2px),
  `space-050` (4), `space-100` (8), `space-150` (12), `space-200` (16), `space-300` (24),
  `space-400` (32), `space-500` (40), `space-600` (48), `space-800` (64), `space-1200` (96),
  `space-1600` (128). Write `p-space-200`, `gap-space-300`, `-mt-space-100`.
- No arbitrary spacing values (`p-[13px]`). When alignment needs arithmetic, build it from the tokens,
  e.g. `pl-[calc(var(--spacing-space-200)-var(--spacing-space-150)-1px)]`, and explain it in a
  comment.
- Sizes (`w-*`, `h-*`, `size-*`) and positions (`top-*`, `inset-*`) are not spacing and keep their
  utilities.
- Need a value that isn't there? Add a step or a layout token to `theme.css`; don't work around it.
  Never name a token for a display value (`block`, `grid`, `flex`): Tailwind's `inline-*` size
  utility would turn `inline-block`, `inline-grid`, or `inline-flex` into a width too.
- On the landing page, the development grid overlay (`?grid` or Shift+G) shows the columns, the
  `page` and `cards` tokens, and the 8px base.

## Tests

In Backoffice, we test exclusively through scenario tests, unless specifically direct otherwise by me.

## Coding style

- Functional core, imperative shell.
- Apply YAGNI.
- Make illegal states unrepresentable.
- No optional fields.
- Validate or cast the data at the edges, NEVER inside domain logic. We TRUST our data.
- Name domain operations.
- Single source of truth.
- Colocate tests with their source.
- Comments explain why, not what. Add comments for surprising behavior.
- Extract functions only when they own independent behavior; keep
  local behavior local.
- No barrel files.
- Top-level functions are defined with the `function` keyword. A file should have as few exports as possible. Prefer not testing over exporting.
- NO tautological tests

Establish trust at boundaries: validate untrusted data, cast authoritative data, and keep
uninterpreted data opaque. Strengthen the source instead of compensating in every consumer.

Use canonical definitions and direct imports.

## Product principles

- **Scenario Testing** Test through real SQLite operations, routes, client-store updates, and final-state
  assertions. We test through "scenarios" (setup, steps, assert), specifically built test DSLs that allow us to test real
  user flows. Real end-to-end, but within a process. If the tests are simple enough to not need steps, we should NOT have the test at all. If a test should normally be a unit test, DO NOT ADD IT at all.
- **Primitive-first.** Build reusable primitives, not application conveniences.

## Fragno

### Constraints

We restrict authors so they can only do the right thing:

- No interactive transactions.
- No arbitrary joins.
- At most one retrieval round trip and one mutation round trip per HTTP endpoint.
- Cursor-based pagination only.
- Two-phase optimistic concurrency control.

### Architecture

Code is the source of truth for current APIs and capabilities.

- `@fragno-dev/core`: frontend/backend glue, HTTP routes, Nanostores-based stores, and React, Vue,
  Node.js, Next, and Nuxt adapters.
- `@fragno-dev/unplugin-fragno`: automatic client/server code splitting.
- `@fragno-dev/db`: optional data layer with schemas, constrained queries, migrations, two-phase
  OCC, and durable hooks. ORM adapters include Kysely, Drizzle, and Prisma; database adapters
  include SQLite, Postgres/PGLite, and MySQL.

### Fragment integration

Authors define routes, client hooks, schemas, and queries. Integrators mount the routes, migrate the
Fragment schema, and consume the hooks.

## Development

We use Turborepo + PNPM. Verify your work with:

- `pnpm exec turbo build types:check --output-logs=errors-only`
- `pnpm test:changed`

`pnpm test:changed` runs the tests of affected packages, and within Backoffice only the tests your
changes reach. Run every test with `pnpm exec turbo test --output-logs=errors-only` when you need
the full suite, such as after changing repository-root files, which make no package affected.

`pnpm test:changed` skips Backoffice's slow Cloudflare tests (`*.cloudflare.test.ts`); CI runs them.

E.g.

- `pnpm exec turbo build --filter=@fragno-dev/db --output-logs=errors-only`
- `pnpm exec turbo test --filter=./packages/fragment-workflows --output-logs=errors-only`
- `pnpm exec turbo test:changed --filter=@fragno-apps/backoffice-rr --output-logs=errors-only`

When a Backoffice test reads a file without importing it (`fs`, `?raw`, `import.meta.glob`,
subprocesses), add the file to Backoffice's `forceRerunTriggers`; see
[Changed tests](CONTRIBUTING.md#changed-tests).

Oxlint: `pnpm run lint:fix`
Oxfmt: `pnpm run format:changed`

DO NOT USE React Doctor, unless asked.

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Other rules

- If you see changes unrelated to your work, prefer to keep them.
- If I ask a question, answer it instead of implementing.
- Never start Docker. Run services such as MySQL natively, through Homebrew (`brew services`); when
  one is broken, tell me instead of working around it.

## References

- **Apps built on Leyway:** [`apps/bookkeeping (BK)`](apps/bookkeeping) is the first-party example
  app; [`apps/crm`](apps/crm) the third-party one.
