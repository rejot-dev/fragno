import {
  type Locale,
  LocaleProvider,
  localizedPath,
  useLocalizedPath,
} from "@leyway/design-system/i18n/locale";
import { defaultHandlers, type Handle, type NodeHandle } from "hast-util-to-mdast";
import type { MDXComponents } from "mdx/types";
import type { ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import rehypeParse from "rehype-parse";
import rehypeRemark from "rehype-remark";
import remarkGfm from "remark-gfm";
import remarkStringify from "remark-stringify";
import { unified } from "unified";

import { AssistantAccessList } from "./docs-assistant";
import { SupportedIntegrations } from "./docs-integrations";
import { VsCodeInstallButton } from "./docs-mcp-install";
import { DOCS_SECTIONS } from "./docs-pages";
import { DocsScreenshot } from "./docs-screenshot";

// The docs as markdown, for agents: the page is rendered from the same MDX as its HTML, with the
// components below in place of the page's, and the HTML converted. Each of the page's components
// needs one here; MDX throws on a page that places a component this map lacks.
const MARKDOWN_COMPONENTS: MDXComponents = {
  a: MarkdownLink,
  AssistantAccess: AssistantAccessList,
  AssistantIntro: Children,
  DocsScreenshot,
  SupportedIntegrations: () => <SupportedIntegrations variant="markdown" />,
  VsCodeInstallButton,
  // The previews show what the prose around them says, as an animated screen.
  DashboardOverviewPreview: Omitted,
  IntegrationsConnectPreview: Omitted,
  InvestigatePreview: Omitted,
  ManagedScopeMenuPreview: Omitted,
  RequestToWorkflowPreview: Omitted,
  ScopeSwitchPreview: Omitted,
};

const MARKDOWN_TYPE = "text/markdown";

/**
 * Whether the request asks for markdown over HTML, as agents' `Accept: text/markdown, text/html`
 * does. Browsers list HTML and never markdown. On a tie, the type listed first wins.
 */
export function prefersMarkdown(request: Request): boolean {
  const accepted = (request.headers.get("accept") ?? "").split(",").map((entry, order) => {
    const [type = "", ...parameters] = entry.trim().split(";");
    const weight = parameters.find((parameter) => parameter.trim().startsWith("q="));
    return {
      type: type.trim().toLowerCase(),
      weight: weight === undefined ? 1 : Number(weight.trim().slice(2)),
      order,
    };
  });
  const markdown = accepted.find((entry) => entry.type === MARKDOWN_TYPE);
  if (markdown === undefined || markdown.weight <= 0) {
    return false;
  }
  // HTML is accepted by its own type, or else by the most specific wildcard that covers it.
  const html = ["text/html", "text/*", "*/*"]
    .map((type) => accepted.find((entry) => entry.type === type))
    .find((entry) => entry !== undefined);
  if (html === undefined) {
    return true;
  }
  return (
    markdown.weight > html.weight ||
    (markdown.weight === html.weight && markdown.order < html.order)
  );
}

/** The docs page `slug` in `locale` as a markdown response, or null when the docs have no such page. */
export async function docsMarkdownResponse(
  request: Request,
  locale: Locale,
  slug: string,
): Promise<Response | null> {
  const markdown = await docsPageMarkdown({ origin: new URL(request.url).origin, locale, slug });
  if (markdown === null) {
    return null;
  }
  return new Response(markdown, {
    headers: { "Content-Type": `${MARKDOWN_TYPE}; charset=utf-8` },
  });
}

/**
 * The docs page `slug` in `locale` as markdown, its links and images on `origin`, or null when the
 * docs have no such page.
 */
export async function docsPageMarkdown({
  origin,
  locale,
  slug,
}: {
  origin: string;
  locale: Locale;
  slug: string;
}): Promise<string | null> {
  const page = DOCS_SECTIONS.flatMap((section) => section.pages).find(
    (candidate) => candidate.slug === slug,
  );
  if (page === undefined) {
    return null;
  }
  const Content = page.Content[locale];
  // Workers' React renders to streams only; the whole page is synchronous, so it is ready at once.
  const stream = await renderToReadableStream(
    <LocaleProvider locale={locale}>
      {/* The page's links and images name paths on this site, and its own headings as `#id`; the
          conversion resolves them against the page's HTML URL, so the markdown works wherever it
          is read. */}
      <base href={`${origin}${localizedPath(locale, `/docs/${page.slug}`)}`} />
      <h1>{page.title[locale]}</h1>
      <p>{page.description[locale]}</p>
      <Content components={MARKDOWN_COMPONENTS} />
    </LocaleProvider>,
  );
  await stream.allReady;
  const html = await new Response(stream).text();
  const markdown = await unified()
    .use(rehypeParse, { fragment: true })
    .use(rehypeRemark, {
      handlers: { img: image, pre: codeBlock },
      nodeHandlers: { comment: omitted },
    })
    .use(remarkGfm)
    .use(remarkStringify, { bullet: "-", emphasis: "_" })
    .process(html);
  return String(markdown);
}

// React separates adjacent text with empty comments, which markdown would keep as HTML.
const omitted: NodeHandle = () => undefined;

/** An image without alt text is decoration, such as a button's icon; markdown leaves it out. */
const image: Handle = (state, node) =>
  node.properties.alt ? defaultHandlers.img(state, node) : undefined;

/**
 * A code block keeps its language and title, which the docs' highlighting moved onto the `pre`
 * (vite-docs-mdx.ts), in its fence: ```` ```text title="MCP server URL" ````, as the MDX writes it.
 */
const codeBlock: Handle = (state, node) => {
  const result = defaultHandlers.pre(state, node);
  if (result === undefined || Array.isArray(result) || result.type !== "code") {
    throw new Error("A docs code block did not convert to markdown code.");
  }
  const { dataLanguage, dataTitle } = node.properties;
  result.lang = typeof dataLanguage === "string" ? dataLanguage : null;
  result.meta = typeof dataTitle === "string" ? `title="${dataTitle}"` : null;
  return result;
};

/** A link in the docs' MDX, localized as on the page; see DocsLink in docs-page.tsx. */
function MarkdownLink({ href, children }: { href?: string; children?: ReactNode }) {
  const localized = useLocalizedPath();
  return <a href={href?.startsWith("/docs") ? localized(href) : href}>{children}</a>;
}

function Children({ children }: { children: ReactNode }) {
  return children;
}

function Omitted() {
  return null;
}
