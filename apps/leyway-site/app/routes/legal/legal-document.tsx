import "./legal-document.css";
import "@leyway/design-system/components.css";

import { LocaleProvider } from "@leyway/design-system/i18n/locale";
import { requestLocale } from "@leyway/design-system/i18n/request-locale";
import { LandingBookACall } from "@leyway/design-system/landing/book-a-call";
import { LandingFooter } from "@leyway/design-system/layout/landing-footer";
import { LandingHeader } from "@leyway/design-system/layout/landing-header";
import { Link } from "react-router";
import rehypeSlug from "rehype-slug";
import { type Components, defaultRehypePlugins, Streamdown } from "streamdown";

import privacyPolicy from "../../../content/legal/privacy-policy.md?raw";
import subprocessors from "../../../content/legal/subprocessors.md?raw";
import type { Route } from "./+types/legal-document";

const LEGAL_DOCUMENTS = {
  privacy: {
    title: "Privacy policy",
    description: "How Leyway handles personal data, where it is stored, and the rights you have.",
    markdown: privacyPolicy,
  },
  subprocessors: {
    title: "Subprocessors",
    description: "The service providers Leyway uses to process personal data, and where they do.",
    markdown: subprocessors,
  },
};

type LegalDocumentName = keyof typeof LEGAL_DOCUMENTS;

// Slugs come last, after Streamdown's sanitizer, which would otherwise prefix every heading id.
const rehypePlugins = [...Object.values(defaultRehypePlugins), rehypeSlug];

const components: Components = {
  // Streamdown opens every link in a new tab behind a confirmation dialog, which suits model output
  // but not our own pages linking to each other.
  a: ({ href, children }) =>
    href?.startsWith("/") ? <Link to={href}>{children}</Link> : <a href={href}>{children}</a>,
};

/**
 * The documents are English only, but the header and footer around them follow the visitor's
 * language, as on login: choosing another language reloads this same page with it.
 */
export function loader({ request, params }: Route.LoaderArgs) {
  if (!Object.hasOwn(LEGAL_DOCUMENTS, params.document)) {
    throw new Response("Not Found", { status: 404 });
  }
  return { document: params.document as LegalDocumentName, locale: requestLocale(request) };
}

export function meta({ loaderData }: Route.MetaArgs) {
  if (!loaderData) {
    return [];
  }
  const { title, description } = LEGAL_DOCUMENTS[loaderData.document];
  return [
    { title: `${title} · Leyway` },
    { name: "description", content: description },
    { property: "og:title", content: title },
    { property: "og:description", content: description },
  ];
}

export default function LegalDocument({ loaderData }: Route.ComponentProps) {
  return (
    // Headings in the body's Plus Jakarta Sans, not the theme's Outfit, as on the landing page.
    <LocaleProvider locale={loaderData.locale}>
      <div
        data-backoffice-root
        className="flex min-h-svh flex-col bg-[var(--bo-bg)] font-sans text-[var(--bo-fg)] [--font-heading:var(--font-sans)]"
      >
        <LandingHeader startsOverDark={false} nav="product" />
        <main
          lang="en"
          className="mx-auto w-full max-w-landing flex-1 px-page pt-space-600 pb-section lg:pt-space-800"
        >
          <Streamdown
            mode="static"
            className="legal-document"
            controls={false}
            rehypePlugins={rehypePlugins}
            components={components}
          >
            {LEGAL_DOCUMENTS[loaderData.document].markdown}
          </Streamdown>
        </main>
        <LandingFooter />
      </div>
      {/* Outside the language layout, which shows it on the other public pages. */}
      <LandingBookACall />
    </LocaleProvider>
  );
}
