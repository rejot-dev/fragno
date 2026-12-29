import { z } from "zod";

import type { OverrideDefinition } from "@/fragno/overrides/definition";

/** Flags turn code on and off while it rolls out, on any scope; remove them once it ships. */
function featureFlag(input: { description: string; default: boolean }) {
  return {
    ...input,
    schema: z.boolean(),
    scopes: ["system", "org", "user", "app", "project"],
  } satisfies OverrideDefinition<z.ZodBoolean>;
}

export const featureFlagDefinitions = {
  "event-expiry": featureFlag({
    description:
      "Delete events 30 days after they were stored, with the route dispatches they matched and their sync history.",
    default: false,
  }),
  "run-expiry": featureFlag({
    description:
      "Delete the steps, events, and step emissions of workflow runs 30 days after they finished, and drop the runs from browsers. The server keeps the runs.",
    default: false,
  }),
  "organization-access-summary": featureFlag({
    description: "Show the organization access summary on the organization overview.",
    default: true,
  }),
  "connector-triggers": featureFlag({
    description:
      "Show Connector triggers: subscribing to provider events, pausing them, and sharing them with an organization, to agents and on the Integrations page. Read in the person's own scope; the backend runs either way.",
    default: false,
  }),
  "scope-probe": featureFlag({
    description:
      "Show a badge in the top bar naming the scope whose override turned this flag on, to check feature flags live.",
    default: false,
  }),
};

export type FeatureFlagKey = keyof typeof featureFlagDefinitions;
export const featureFlagKeySchema = z.enum(Object.keys(featureFlagDefinitions) as FeatureFlagKey[]);
