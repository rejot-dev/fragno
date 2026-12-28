import "@leyway/design-system/components.css";

import {
  isLocale,
  type Locale,
  useLocale,
  useLocalizedPath,
} from "@leyway/design-system/i18n/locale";
import { Icon } from "@leyway/design-system/icon";
import { LandingFooter } from "@leyway/design-system/layout/landing-footer";
import { LandingHeader } from "@leyway/design-system/layout/landing-header";
import { Surface } from "@leyway/design-system/layout/surface";
import { Link } from "react-router";

import type { Route } from "./+types/blog-index";
import { BlogArticleMark } from "./blog-article-mark";
import { BLOG_POSTS, formatPublishedOn } from "./blog-posts";

const TITLE = "Blog";
// For search engines and link previews; the page itself shows only its title.
const DESCRIPTIONS: Record<Locale, string> = {
  en: "What we learn building Leyway, and how we think AI belongs in organizations.",
  nl: "Wat we leren bij het bouwen van Leyway, en hoe AI volgens ons in organisaties past.",
};

const READ: Record<Locale, string> = { en: "Read the article", nl: "Lees het artikel" };

export function meta({ params }: Route.MetaArgs) {
  // The language layout turns any other language away with a 404; meta reads the path on its own.
  const description = DESCRIPTIONS[isLocale(params.lang) ? params.lang : "en"];
  return [
    { title: `${TITLE} · Leyway` },
    { name: "description", content: description },
    { property: "og:title", content: TITLE },
    { property: "og:description", content: description },
  ];
}

export default function BlogIndex() {
  const locale = useLocale();
  const localized = useLocalizedPath();
  return (
    <div
      data-backoffice-root
      className="flex min-h-svh flex-col bg-[var(--bo-bg)] font-sans text-[var(--bo-fg)]"
    >
      <LandingHeader startsOverDark={false} nav="product" />
      <main className="w-full flex-1 pt-space-600 pb-section lg:pt-space-800">
        {/* The landing page's column, so the page lines up with the header and footer. */}
        <div className="mx-auto w-full max-w-landing px-page">
          <h1 className="font-heading text-[clamp(2.25rem,4.5vw,3.5rem)] leading-[1.05] font-semibold tracking-[-0.02em]">
            {TITLE}
          </h1>
          <ol className="mt-heading grid gap-cards md:grid-cols-2">
            {BLOG_POSTS.map((post) => (
              <li key={post.slug} className="flex">
                {/* The whole card is the link, so it has one name and one stop for the keyboard. */}
                <Link
                  to={localized(`/blog/${post.slug}`)}
                  className="flex flex-1 rounded-[10px] text-[var(--bo-fg)] no-underline"
                >
                  <Surface
                    variant="screen"
                    element="article"
                    className="flex flex-1 flex-col p-card"
                  >
                    <p className="flex items-center gap-space-100 text-sm text-[var(--bo-muted)]">
                      <BlogArticleMark className="size-[1.25rem] shrink-0 text-[var(--bo-fg)]" />
                      <span>
                        <time dateTime={post.publishedOn}>
                          {formatPublishedOn(locale, post.publishedOn)}
                        </time>{" "}
                        · {post.author}
                      </span>
                    </p>
                    <h2 className="mt-space-150 font-heading text-2xl leading-tight font-medium tracking-[-0.03em] text-balance">
                      {post.text[locale].title}
                    </h2>
                    <p className="mt-space-150 leading-7 text-pretty text-[var(--bo-muted)]">
                      {post.text[locale].description}
                    </p>
                    {/* Pushed to the foot, so cards of unequal text end alike. */}
                    <p className="mt-auto flex items-center gap-space-100 pt-space-300 text-sm font-semibold">
                      {READ[locale]}
                      <Icon name="arrow-right" className="size-[1rem]" />
                    </p>
                  </Surface>
                </Link>
              </li>
            ))}
          </ol>
        </div>
      </main>
      <LandingFooter />
    </div>
  );
}
