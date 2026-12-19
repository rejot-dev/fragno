import { SUPPORTED_INTEGRATIONS } from "@fragno-private/leyway-docs/integrations";
import type { LandingIntegration } from "@leyway/design-system/landing/integrations";

// The names most visitors look for, shown before the rest in each category.
const BEST_KNOWN = [
  "stripe",
  "openai",
  "anthropic",
  "shopify",
  "airtable",
  "asana",
  "jira",
  "trello",
  "calendly",
  "figma",
  "whatsapp",
  "mailchimp",
  "twilio",
  "sendgrid",
  "zendesk",
  "pipedrive",
  "clickup",
  "todoist",
  "typeform",
  "webflow",
  "wordpress",
  "paypal",
  "klaviyo",
  "freshdesk",
  "gitlab",
  "posthog",
  "supabase",
  "vercel",
  "cloudflare",
  "elevenlabs",
];

/** The integrations the landing page lists: the best-known first, then the rest by name. */
export const LANDING_INTEGRATIONS: readonly LandingIntegration[] = [
  ...BEST_KNOWN.flatMap((id) =>
    SUPPORTED_INTEGRATIONS.filter((integration) => integration.id === id),
  ),
  ...SUPPORTED_INTEGRATIONS.filter((integration) => !BEST_KNOWN.includes(integration.id)),
];
