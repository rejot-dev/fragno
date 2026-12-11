import "./docs-page.css";
import "@fragno-private/design-system/components.css";

import {
  isLocale,
  type Locale,
  localizedPath,
  useLocale,
  useLocalizedPath,
} from "@fragno-private/design-system/i18n/locale";
import { Icon } from "@fragno-private/design-system/icon";
import { LandingHeader } from "@fragno-private/design-system/layout/landing-header";
import type { MDXComponents, MDXContent } from "mdx/types";
import { type ReactNode, Suspense, use } from "react";
import { Link, NavLink, redirect } from "react-router";

import { LandingFooter } from "../landing/landing-footer";
import type { Route } from "./+types/docs-page";
import { AssistantAccess, AssistantIntro } from "./docs-assistant";
import { DocsCode } from "./docs-code";
import { VsCodeInstallButton } from "./docs-mcp-install";
import { DOCS_SECTIONS, type DocsContentLoader, type DocsPage } from "./docs-pages";
import {
  DashboardOverviewPreview,
  InvestigatePreview,
  RequestToWorkflowPreview,
} from "./docs-previews";
import { DocsScreenshot } from "./docs-screenshot";

const DOCS_PAGES = DOCS_SECTIONS.flatMap((section) =>
  section.pages.map((page) => ({ page, section: section.title })),
);

const COPY: Record<
  Locale,
  { docs: string; menu: string; pager: string; previous: string; next: string }
> = {
  en: {
    docs: "Leyway docs",
    menu: "Docs menu",
    pager: "Previous and next page",
    previous: "Previous",
    next: "Next",
  },
  nl: {
    docs: "Leyway-documentatie",
    menu: "Menu",
    pager: "Vorige en volgende pagina",
    previous: "Vorige",
    next: "Volgende",
  },
};

// What the docs' MDX can place without importing it: the previews, code blocks that copy when
// pressed, and links that stay in the app.
// The MDX links to other docs pages without a language, as `/docs/mcp`; they open in the page's own.
const MDX_COMPONENTS: MDXComponents = {
  a: DocsLink,
  pre: DocsCode,
  h2: (props) => <DocsHeading level={2} {...props} />,
  h3: (props) => <DocsHeading level={3} {...props} />,
  AssistantAccess,
  AssistantIntro,
  DashboardOverviewPreview,
  DocsScreenshot,
  InvestigatePreview,
  VsCodeInstallButton,
  RequestToWorkflowPreview,
};

// Each page's content, once loaded, and the loads under way. Shared by every render, so a page
// loads once per server or browser, and a load's promise stays the same while React waits on it.
const LOADED_CONTENT = new Map<DocsContentLoader, MDXContent>();
const LOADING_CONTENT = new Map<DocsContentLoader, Promise<MDXContent>>();

function loadContent(load: DocsContentLoader): Promise<MDXContent> {
  const loading =
    LOADING_CONTENT.get(load) ??
    load().then((module) => {
      LOADED_CONTENT.set(load, module.default);
      return module.default;
    });
  LOADING_CONTENT.set(load, loading);
  return loading;
}

export async function loader({ params }: Route.LoaderArgs) {
  const first = DOCS_PAGES[0];
  if (first === undefined) {
    throw new Error("The docs have no pages.");
  }
  // The language layout checks the language too, but its loader runs beside this one.
  if (!isLocale(params.lang)) {
    throw new Response("Not Found", { status: 404 });
  }
  if (params.page === undefined) {
    throw redirect(localizedPath(params.lang, `/docs/${first.page.slug}`));
  }
  const index = DOCS_PAGES.findIndex((entry) => entry.page.slug === params.page);
  const entry = DOCS_PAGES[index];
  if (entry === undefined) {
    throw new Response("Not Found", { status: 404 });
  }
  // Loaded before rendering, so the server renders the page whole.
  await loadContent(entry.page.Content[params.lang]);
  return { index, locale: params.lang };
}

/** Loads the page's content alongside its data, so a navigation shows it as soon as it lands. */
export async function clientLoader({ params, serverLoader }: Route.ClientLoaderArgs) {
  const entry = DOCS_PAGES.find((candidate) => candidate.page.slug === params.page);
  const [data] = await Promise.all([
    serverLoader(),
    entry === undefined || !isLocale(params.lang)
      ? null
      : loadContent(entry.page.Content[params.lang]),
  ]);
  return data;
}

export function meta({ loaderData }: Route.MetaArgs) {
  const entry = loaderData ? DOCS_PAGES[loaderData.index] : undefined;
  if (entry === undefined || loaderData === undefined) {
    return [];
  }
  const { locale } = loaderData;
  const title = `${entry.page.title[locale]} · ${COPY[locale].docs}`;
  const description = entry.page.description[locale];
  return [
    { title },
    { name: "description", content: description },
    { property: "og:title", content: title },
    { property: "og:description", content: description },
  ];
}

export default function DocsPageRoute({ loaderData }: Route.ComponentProps) {
  const entry = DOCS_PAGES[loaderData.index];
  if (entry === undefined) {
    throw new Error("The loader returned a page the docs do not have.");
  }
  const { locale } = loaderData;
  const copy = COPY[locale];
  const { page, section } = entry;
  const previous = DOCS_PAGES[loaderData.index - 1]?.page ?? null;
  const next = DOCS_PAGES[loaderData.index + 1]?.page ?? null;

  return (
    // Headings in the body's Plus Jakarta Sans, not the theme's Outfit, as on the landing page.
    <div
      data-backoffice-root
      className="flex min-h-svh flex-col bg-[var(--bo-bg)] font-sans text-[var(--bo-fg)] [--font-heading:var(--font-sans)]"
    >
      <LandingHeader startsOverDark={false} nav="product" />
      <div className="mx-auto flex w-full max-w-landing flex-1 gap-cards px-page pt-space-600 pb-section lg:pt-space-800">
        <aside className="hidden w-56 shrink-0 lg:block">
          {/* Below the sticky header, which is 16 spacing units and its border tall. */}
          <div className="sticky top-[calc(var(--spacing)*16+1px+var(--spacing-space-400))]">
            <DocsNavigation />
          </div>
        </aside>
        {/* A query container, so an enlarged preview knows how far it can widen (docs-page.css). */}
        <main className="@container/docs min-w-0 flex-1">
          <div className="mx-auto max-w-[46rem]">
            {/* Below lg the sidebar folds into a menu above the page. */}
            <details className="docs-menu mb-space-400 rounded-[10px] border border-[var(--bo-border)] lg:hidden">
              <summary className="flex cursor-pointer items-center justify-between px-space-200 py-space-150 text-sm font-semibold">
                {copy.menu}
                <Icon name="chevron-down" className="docs-menu-chevron size-4" />
              </summary>
              <div className="border-t border-[var(--bo-border)] px-space-200 py-space-200">
                <DocsNavigation />
              </div>
            </details>
            <p className="text-sm font-semibold text-[var(--bo-muted)]">{section[locale]}</p>
            <h1 className="docs-title mt-space-100">{page.title[locale]}</h1>
            <p className="mt-stack text-lg text-[var(--bo-muted)]">{page.description[locale]}</p>
            <article className="docs-article mt-space-500">
              {/* Hydrating, the content's chunk may still be on its way; until it lands, the
                  server's HTML stays. */}
              <Suspense fallback={null}>
                <DocsContent load={page.Content[locale]} />
              </Suspense>
            </article>
            <DocsPager previous={previous} next={next} />
          </div>
        </main>
      </div>
      <LandingFooter />
    </div>
  );
}

/**
 * A section heading that links to itself, so a reader can point at it: choosing it puts its id in
 * the URL and scrolls to it, as opening a link with that id does. The ids come from the headings'
 * text (rehype-slug), so they follow the page's language.
 */
function DocsHeading({ level, id, children }: { level: 2 | 3; id?: string; children?: ReactNode }) {
  const Heading = level === 2 ? "h2" : "h3";
  if (id === undefined) {
    throw new Error("A docs heading has no id; rehype-slug gives every heading one.");
  }
  return (
    <Heading id={id} className="group/heading">
      <a href={`#${id}`} className="docs-heading-link" onClick={scrollSmoothlyOnce}>
        {children}
        <Icon
          name="link"
          className="docs-heading-link-icon ml-space-100 inline-block size-4 align-middle opacity-0 transition-opacity duration-150 group-hover/heading:opacity-100"
        />
      </a>
    </Heading>
  );
}

/** A link in the docs' MDX: another docs page in the page's own language, or anywhere else as is. */
/** A page's content, rendered as soon as it has loaded. */
function DocsContent({ load }: { load: DocsContentLoader }) {
  const Content = LOADED_CONTENT.get(load) ?? use(loadContent(load));
  return <Content components={MDX_COMPONENTS} />;
}

/**
 * Glides to the heading the link names. The browser still does the jump, so the URL, `:target`, and
 * back and forward behave as for any anchor; only this scroll is smooth. A page-wide smooth scroll
 * would also animate the jump to the top when the reader moves to another page.
 */
function scrollSmoothlyOnce() {
  const root = document.documentElement;
  root.classList.add("docs-smooth-scroll");
  // The browser fixes a scroll's behavior as the scroll starts, and it starts the anchor's scroll
  // some time after this click, not within it. The hash changes once that scroll is underway; a
  // click on the heading the URL already names changes nothing, so its scroll's end clears it.
  function done() {
    root.classList.remove("docs-smooth-scroll");
    window.removeEventListener("hashchange", done);
    window.removeEventListener("scrollend", done);
  }
  window.addEventListener("hashchange", done);
  window.addEventListener("scrollend", done);
}

function DocsLink({ href, children }: { href?: string; children?: ReactNode }) {
  const localized = useLocalizedPath();
  if (href?.startsWith("/docs")) {
    return <Link to={localized(href)}>{children}</Link>;
  }
  return href?.startsWith("/") ? <Link to={href}>{children}</Link> : <a href={href}>{children}</a>;
}

function DocsNavigation() {
  const locale = useLocale();
  const localized = useLocalizedPath();
  return (
    <nav aria-label={COPY[locale].docs} className="flex flex-col gap-space-300">
      {DOCS_SECTIONS.map((section) => (
        <div key={section.title.en}>
          <p className="text-xs font-semibold tracking-wide text-[var(--bo-muted-2)] uppercase">
            {section.title[locale]}
          </p>
          <ul className="mt-space-100 flex flex-col gap-space-025">
            {section.pages.map((page) => (
              <li key={page.slug}>
                <NavLink
                  to={localized(`/docs/${page.slug}`)}
                  className={({ isActive }) =>
                    `-mx-space-100 block rounded-md px-space-100 py-space-050 text-sm no-underline transition-colors duration-150 ${isActive ? "bg-[var(--bo-selected-bg)] font-semibold text-[var(--bo-fg)]" : "text-[var(--bo-muted)] hover:text-[var(--bo-fg)]"}`
                  }
                >
                  {page.title[locale]}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function DocsPager({ previous, next }: { previous: DocsPage | null; next: DocsPage | null }) {
  const locale = useLocale();
  const copy = COPY[locale];
  const localized = useLocalizedPath();
  return (
    <nav
      aria-label={copy.pager}
      className="mt-space-800 grid grid-cols-2 gap-gutter border-t border-[var(--bo-border)] pt-space-300"
    >
      {previous ? (
        <Link
          to={localized(`/docs/${previous.slug}`)}
          className="group/pager flex flex-col no-underline"
        >
          <span className="text-xs text-[var(--bo-muted)]">{copy.previous}</span>
          <span className="mt-space-050 flex items-center gap-space-050 font-semibold text-[var(--bo-fg)]">
            <Icon
              name="arrow-left"
              className="size-3.5 transition-transform duration-150 group-hover/pager:-translate-x-0.5"
            />
            {previous.title[locale]}
          </span>
        </Link>
      ) : (
        <span />
      )}
      {next ? (
        <Link
          to={localized(`/docs/${next.slug}`)}
          className="group/pager flex flex-col items-end text-right no-underline"
        >
          <span className="text-xs text-[var(--bo-muted)]">{copy.next}</span>
          <span className="mt-space-050 flex items-center gap-space-050 font-semibold text-[var(--bo-fg)]">
            {next.title[locale]}
            <Icon
              name="arrow-right"
              className="size-3.5 transition-transform duration-150 group-hover/pager:translate-x-0.5"
            />
          </span>
        </Link>
      ) : null}
    </nav>
  );
}
