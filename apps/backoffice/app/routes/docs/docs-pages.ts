import type { Locale } from "@fragno-private/design-system/i18n/locale";
import type { MDXContent } from "mdx/types";

/** Loads a page's content in one language, a chunk of its own, so a reader downloads only what they open. */
export type DocsContentLoader = () => Promise<{ default: MDXContent }>;

/** A page of the docs. Its slug is the same in every language, so switching keeps the reader's place. */
export type DocsPage = {
  slug: string;
  title: Record<Locale, string>;
  description: Record<Locale, string>;
  Content: Record<Locale, DocsContentLoader>;
};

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
        Content: {
          en: () => import("../../../content/docs/en/introduction.mdx"),
          nl: () => import("../../../content/docs/nl/introduction.mdx"),
        },
      },
      {
        slug: "mcp",
        title: { en: "Connect your own agent", nl: "Je eigen agent koppelen" },
        description: {
          en: "Use Leyway from Claude Code or another MCP client: connect it, approve it, and revoke it.",
          nl: "Gebruik Leyway vanuit Claude Code of een andere MCP-client: koppel hem, geef toestemming en trek die weer in.",
        },
        Content: {
          en: () => import("../../../content/docs/en/mcp.mdx"),
          nl: () => import("../../../content/docs/nl/mcp.mdx"),
        },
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
        Content: {
          en: () => import("../../../content/docs/en/dashboard.mdx"),
          nl: () => import("../../../content/docs/nl/dashboard.mdx"),
        },
      },
    ],
  },
];
