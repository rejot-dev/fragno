import "@leyway/design-system/components.css";

import {
  isLocale,
  type Locale,
  useLocale,
  useLocalizedPath,
} from "@leyway/design-system/i18n/locale";
import { LandingFooter } from "@leyway/design-system/layout/landing-footer";
import { LandingHeader } from "@leyway/design-system/layout/landing-header";
import { Link } from "react-router";

import type { Route } from "./+types/blog-index";
import { BLOG_POSTS, formatPublishedOn } from "./blog-posts";

const TITLE = "Blog";
const DESCRIPTIONS: Record<Locale, string> = {
  en: "What we learn building Leyway, and how we think AI belongs in organizations.",
  nl: "Wat we leren bij het bouwen van Leyway, en hoe AI volgens ons in organisaties past.",
};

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
      <main className="w-full flex-1 px-page pt-space-600 pb-section lg:pt-space-800">
        <div className="mx-auto max-w-[56rem]">
          <h1 className="font-heading text-[clamp(2.25rem,4.5vw,3.5rem)] leading-[1.05] font-semibold tracking-[-0.02em]">
            {TITLE}
          </h1>
          <p className="mt-stack text-[var(--bo-muted)]">{DESCRIPTIONS[locale]}</p>
          <ol className="mt-heading divide-y divide-[var(--bo-border)] border-t border-[var(--bo-border)]">
            {BLOG_POSTS.map((post) => (
              <li key={post.slug}>
                <Link
                  to={localized(`/blog/${post.slug}`)}
                  className="group block py-space-400 text-[var(--bo-fg)] no-underline"
                >
                  <time dateTime={post.publishedOn} className="text-sm text-[var(--bo-muted)]">
                    {formatPublishedOn(locale, post.publishedOn)}
                  </time>
                  <h2 className="mt-space-100 font-heading text-2xl leading-tight font-medium tracking-[-0.03em] text-balance group-hover:underline group-hover:underline-offset-4">
                    {post.text[locale].title}
                  </h2>
                  <p className="mt-space-150 leading-7 text-pretty text-[var(--bo-muted)]">
                    {post.text[locale].description}
                  </p>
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
