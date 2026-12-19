import { type Locale, localizedPath } from "@leyway/design-system/i18n/locale";
import type { MDXContent } from "mdx/types";

import dashboardEn from "../content/en/dashboard.mdx";
import integrationsEn from "../content/en/integrations.mdx";
import introductionEn from "../content/en/introduction.mdx";
import mcpEn from "../content/en/mcp.mdx";
import scopesEn from "../content/en/scopes.mdx";
import supportedIntegrationsEn from "../content/en/supported-integrations.mdx";
import dashboardNl from "../content/nl/dashboard.mdx";
import integrationsNl from "../content/nl/integrations.mdx";
import introductionNl from "../content/nl/introduction.mdx";
import mcpNl from "../content/nl/mcp.mdx";
import scopesNl from "../content/nl/scopes.mdx";
import supportedIntegrationsNl from "../content/nl/supported-integrations.mdx";

/** A page of the docs. Its slug is the same in every language, so switching keeps the reader's place. */
export type DocsPage = {
  slug: string;
  title: Record<Locale, string>;
  description: Record<Locale, string>;
  Content: Record<Locale, MDXContent>;
};

/** Where a docs page is as markdown, beside its HTML (docs-markdown-page.ts). */
export function docsMarkdownPath(locale: Locale, slug: string): string {
  return `${localizedPath(locale, `/docs/${slug}`)}.md`;
}

export type DocsSection = { title: Record<Locale, string>; pages: readonly DocsPage[] };

/** The docs, in the order the sidebar lists them and the next/previous links follow. */
export const DOCS_SECTIONS: readonly DocsSection[] = [
  {
    title: { en: "Getting started", nl: "Aan de slag" },
    pages: [
      {
        slug: "introduction",
        title: { en: "Introduction", nl: "Introductie" },
        description: {
          en: "What Leyway is: describe how your business runs, and agents write it as workflows that run the same way every time.",
          nl: "Wat Leyway is: beschrijf hoe je bedrijf werkt, en agents leggen het vast als workflows die elke keer op dezelfde manier lopen.",
        },
        Content: { en: introductionEn, nl: introductionNl },
      },
      {
        slug: "mcp",
        title: { en: "Connect your own agent", nl: "Je eigen agent koppelen" },
        description: {
          en: "Use Leyway from Claude Code or another MCP client: connect it, approve it, and revoke it.",
          nl: "Gebruik Leyway vanuit Claude Code of een andere MCP-client: koppel hem, geef toestemming en trek die weer in.",
        },
        Content: { en: mcpEn, nl: mcpNl },
      },
    ],
  },
  {
    title: { en: "Using Leyway", nl: "Leyway gebruiken" },
    pages: [
      {
        slug: "dashboard",
        title: { en: "Dashboard", nl: "Dashboard" },
        description: {
          en: "See what needs you, what runs next, and what your automations did lately, and hand problems to the assistant.",
          nl: "Zie wat jouw aandacht nodig heeft, wat er hierna draait en wat je automatiseringen onlangs deden, en geef problemen door aan de assistent.",
        },
        Content: { en: dashboardEn, nl: dashboardNl },
      },
      {
        slug: "scopes",
        title: { en: "Scopes", nl: "Scopes" },
        description: {
          en: "Where your workflows, files, and connections live: your personal workspace, organizations, and projects, and who can act in each.",
          nl: "Waar je workflows, bestanden en koppelingen staan: je persoonlijke workspace, organisaties en projecten, en wie er in elk kan handelen.",
        },
        Content: { en: scopesEn, nl: scopesNl },
      },
      {
        slug: "integrations",
        title: { en: "Integrations", nl: "Integraties" },
        description: {
          en: "Connect the services your business runs on, and put them to work in workflows.",
          nl: "Koppel de diensten waarop je bedrijf draait, en zet ze aan het werk in workflows.",
        },
        Content: { en: integrationsEn, nl: integrationsNl },
      },
      {
        slug: "supported-integrations",
        title: { en: "Supported integrations", nl: "Ondersteunde integraties" },
        description: {
          en: "Every service Leyway connects with a key or token, from A to Z.",
          nl: "Elke dienst waarmee Leyway koppelt via een sleutel of token, van A tot Z.",
        },
        Content: { en: supportedIntegrationsEn, nl: supportedIntegrationsNl },
      },
    ],
  },
];
