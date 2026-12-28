import type { Locale } from "@leyway/design-system/i18n/locale";

import whoShouldProvideEn from "../../../content/blog/en/who-should-provide-your-organizations-ai.md?raw";
import whoShouldProvideNl from "../../../content/blog/nl/who-should-provide-your-organizations-ai.md?raw";

type BlogPost = {
  /** The same in every language, so a post's languages are each other's alternates. */
  slug: string;
  /** The day it was published, as `YYYY-MM-DD`. */
  publishedOn: string;
  author: string;
  text: Record<
    Locale,
    {
      title: string;
      /** For search results and link previews, and under the title in the blog's list. */
      description: string;
      /** The body, from the first paragraph: the page sets the title, date and author above it. */
      markdown: string;
    }
  >;
};

/** The blog's posts, newest first, each written in every language. */
export const BLOG_POSTS: readonly BlogPost[] = [
  {
    slug: "who-should-provide-your-organizations-ai",
    publishedOn: "2026-12-28",
    author: "Niklas Kors",
    text: {
      en: {
        title: "People want AI at work. Organizations should provide it.",
        description:
          "AI at work is arriving through personal subscriptions, one provider at a time. Why organizations should choose their AI deliberately, and why the obvious choice is not the best one.",
        markdown: whoShouldProvideEn,
      },
      nl: {
        title: "Mensen willen met AI werken. Organisaties moeten dat mogelijk maken.",
        description:
          "AI komt op het werk binnen via persoonlijke abonnementen, aanbieder voor aanbieder. Waarom organisaties bewust voor hun AI moeten kiezen, en waarom de voor de hand liggende keuze niet de beste is.",
        markdown: whoShouldProvideNl,
      },
    },
  },
];

const DATE_LOCALES: Record<Locale, string> = { en: "en-GB", nl: "nl-NL" };

/** A post's date as people read it, the same on the server and in every visitor's time zone. */
export function formatPublishedOn(locale: Locale, publishedOn: string): string {
  return new Date(`${publishedOn}T00:00:00Z`).toLocaleDateString(DATE_LOCALES[locale], {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}
