import "./blog-post.css";
import "@leyway/design-system/components.css";

import { isLocale, useLocale } from "@leyway/design-system/i18n/locale";
import { LandingFooter } from "@leyway/design-system/layout/landing-footer";
import { LandingHeader } from "@leyway/design-system/layout/landing-header";

import { SiteDocumentMarkdown } from "../../site-document";
import type { Route } from "./+types/blog-post";
import { BLOG_FIGURE_RENDERER } from "./blog-figures";
import { BLOG_POSTS, formatPublishedOn } from "./blog-posts";

/**
 * A post's introduction, everything before its first section heading, and the sections after it.
 * The page sets the introduction in the header, apart from the rest, so it gets the link
 * definitions from the end of the post too: a link in it may name one.
 */
function splitIntroduction(markdown: string): { introduction: string; sections: string } {
  const firstSection = markdown.indexOf("\n## ");
  if (firstSection === -1) {
    // The posts are ours: one without sections is a mistake to see while writing.
    throw new Error("The post has no section heading to end its introduction.");
  }
  const linkDefinitions = markdown.match(/^\[[^\]\n]+\]:.*(?:\n[ \t]+.+)*/gm) ?? [];
  return {
    introduction: `${markdown.slice(0, firstSection)}\n\n${linkDefinitions.join("\n")}`,
    sections: markdown.slice(firstSection),
  };
}

/** A post in the path's language. */
export function loader({ params, url }: Route.LoaderArgs) {
  const post = BLOG_POSTS.find((post) => post.slug === params.post);
  // The language layout turns any other language away too; loaders run side by side.
  if (!post || !isLocale(params.lang)) {
    throw new Response("Not Found", { status: 404 });
  }
  const { title, description, markdown } = post.text[params.lang];
  return {
    origin: url.origin,
    publishedOn: post.publishedOn,
    author: post.author,
    title,
    description,
    ...splitIntroduction(markdown),
  };
}

export function meta({ loaderData, params, location }: Route.MetaArgs) {
  if (!loaderData) {
    return [];
  }
  const { origin, title, description, publishedOn, author } = loaderData;
  // Exported per language from the design system's "Brand/Blog post image" story. Link previews
  // need absolute URLs; the page's own is the canonical one the language layout names.
  const image = `${origin}/og/blog/${params.post}.${params.lang}.jpg`;
  return [
    { title: `${title} · Leyway` },
    { name: "description", content: description },
    { name: "author", content: author },
    { property: "og:type", content: "article" },
    { property: "og:url", content: `${origin}${location.pathname}` },
    { property: "og:title", content: title },
    { property: "og:description", content: description },
    { property: "og:image", content: image },
    { property: "og:image:width", content: "2400" },
    { property: "og:image:height", content: "1260" },
    { property: "og:image:alt", content: title },
    { property: "article:published_time", content: publishedOn },
    { name: "twitter:card", content: "summary_large_image" },
    { name: "twitter:title", content: title },
    { name: "twitter:description", content: description },
    { name: "twitter:image", content: image },
  ];
}

export default function BlogPost({ loaderData }: Route.ComponentProps) {
  const post = loaderData;
  const locale = useLocale();
  return (
    <div
      data-backoffice-root
      className="flex min-h-svh flex-col bg-[var(--bo-bg)] font-sans text-[var(--bo-fg)]"
    >
      <LandingHeader startsOverDark={false} nav="product" />
      <main className="flex-1">
        <article>
          {/* The title, the byline and the introduction stand apart as the post's header: a white
              band across the page, with the sections on the page's ground under
              it. Both keep to about 90 characters a line, with the line height (blog-post.css)
              opened up to match. */}
          <header className="bg-[var(--bo-panel)] px-page pt-space-600 pb-space-800 lg:pt-space-800">
            <div className="mx-auto max-w-[56rem]">
              <div className="site-document blog-post">
                <h1>{post.title}</h1>
                <p>
                  <time dateTime={post.publishedOn}>
                    {formatPublishedOn(locale, post.publishedOn)}
                  </time>{" "}
                  · {post.author}
                </p>
                <SiteDocumentMarkdown
                  markdown={post.introduction}
                  renderers={[BLOG_FIGURE_RENDERER]}
                />
              </div>
            </div>
          </header>
          <div className="px-page pb-section">
            <div className="site-document blog-post mx-auto max-w-[56rem]">
              <SiteDocumentMarkdown markdown={post.sections} renderers={[BLOG_FIGURE_RENDERER]} />
            </div>
          </div>
        </article>
      </main>
      <LandingFooter />
    </div>
  );
}
