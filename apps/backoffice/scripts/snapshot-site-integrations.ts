// Snapshots the integrations Leyway's docs and landing page list: the Connector catalog's providers
// that the Connect screen offers, by the same rule (connect.tsx), and, for the site's page on each,
// its description, links, and actions. The site ships this snapshot rather than reading the catalog
// live; rerun after the catalog or WORKING_CATALOG_PROVIDERS changes:
//
//   pnpm --filter @fragno-apps/backoffice-rr site-integrations:snapshot
//   pnpm exec oxfmt packages-private/leyway-docs/content/integrations.json
//
// It reads OOMOL_CONNECTOR_BASE_URL, OOMOL_PROJECT_API_KEY, and OOMOL_CONNECTOR_CATALOG_API_KEY from
// the environment or .dev.vars.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseEnv } from "node:util";

import { z } from "zod";

import { WORKING_CATALOG_PROVIDERS } from "../app/routes/backoffice/integrations/working-catalog-providers";

const OUT_FILE = resolve(
  import.meta.dirname,
  "../../../packages-private/leyway-docs/content/integrations.json",
);
// Apart from the list, which the landing page ships to the browser: only the pages' loaders read
// the details.
const DETAILS_FILE = resolve(
  import.meta.dirname,
  "../../leyway-site/app/routes/integrations/integration-details.json",
);
// How many providers' actions are read at once.
const CONCURRENCY = 8;
// The actions a page lists; some providers have over a thousand, and the page counts the rest.
const SHOWN_ACTIONS = 30;

// Only what the site shows; the gateway's records carry more.
const providersSchema = z.object({
  success: z.literal(true),
  data: z.array(
    z.object({
      service: z.string().min(1),
      displayName: z.string().min(1),
      description: z.string().nullable(),
      homepageUrl: z.url().nullable(),
      documentationUrl: z.url().nullable(),
      iconUrl: z.url().nullable(),
      categories: z.array(z.object({ id: z.string().min(1), displayName: z.string() })),
      authTypes: z.array(z.string().min(1)),
    }),
  ),
});

const actionsSchema = z.object({
  success: z.literal(true),
  data: z.array(z.object({ name: z.string().min(1), description: z.string().nullable() })),
});

function setting(name: string): string {
  const devVars = parseEnv(readFileSync(resolve(import.meta.dirname, "../.dev.vars"), "utf8"));
  const value = (process.env[name] ?? devVars[name])?.trim();
  if (!value) {
    throw new Error(`${name} is not set in the environment or .dev.vars.`);
  }
  return value;
}

const response = await fetch(`${setting("OOMOL_CONNECTOR_BASE_URL")}/saas/providers`, {
  headers: { authorization: `Bearer ${setting("OOMOL_PROJECT_API_KEY")}` },
  // The key must not follow a redirect to another host.
  redirect: "error",
});
if (!response.ok) {
  throw new Error(`The Connector answered ${response.status} for its provider catalog.`);
}
const { data } = providersSchema.parse(await response.json());

const providers = data.filter(
  (provider) =>
    WORKING_CATALOG_PROVIDERS.has(provider.service) &&
    provider.authTypes.some((type) => ["api_key", "custom_credential", "no_auth"].includes(type)),
);

const integrations = providers
  .map((provider) => ({
    id: provider.service,
    name: provider.displayName,
    iconUrl: provider.iconUrl,
    categories: provider.categories.map((category) => category.displayName),
  }))
  .sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));

writeFileSync(OUT_FILE, `${JSON.stringify(integrations, null, 2)}\n`);
console.log(`Wrote ${integrations.length} integrations to ${OUT_FILE}`);

/** A provider's actions, as the catalog names and describes them. */
async function actionsOf(service: string) {
  const actions = await fetch(
    `${setting("OOMOL_CONNECTOR_BASE_URL")}/actions?${new URLSearchParams({ service }).toString()}`,
    {
      headers: { authorization: `Bearer ${setting("OOMOL_CONNECTOR_CATALOG_API_KEY")}` },
      redirect: "error",
    },
  );
  if (!actions.ok) {
    throw new Error(`The Connector answered ${actions.status} for ${service}'s actions.`);
  }
  return actionsSchema
    .parse(await actions.json())
    .data.map((action) => ({ name: action.name, description: action.description }));
}

const details: Record<string, unknown> = {};
const queue = [...providers];
await Promise.all(
  Array.from({ length: CONCURRENCY }, async () => {
    for (let provider = queue.shift(); provider; provider = queue.shift()) {
      const actions = await actionsOf(provider.service);
      details[provider.service] = {
        description: provider.description,
        homepageUrl: provider.homepageUrl,
        documentationUrl: provider.documentationUrl,
        // One past the limit is kept too: the action itself reads better than "and 1 more".
        actions: actions.length === SHOWN_ACTIONS + 1 ? actions : actions.slice(0, SHOWN_ACTIONS),
        actionCount: actions.length,
      };
    }
  }),
);
// Keyed in the list's order, so a rerun's diff shows only what changed.
const ordered = Object.fromEntries(integrations.map(({ id }) => [id, details[id]]));
writeFileSync(DETAILS_FILE, `${JSON.stringify(ordered, null, 2)}\n`);
console.log(`Wrote the details of ${integrations.length} integrations to ${DETAILS_FILE}`);
