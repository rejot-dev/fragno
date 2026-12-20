import "@leyway/design-system/components.css";

import { LocaleProvider } from "@leyway/design-system/i18n/locale";
import { requestLocale } from "@leyway/design-system/i18n/request-locale";
import { LandingAgenticWorkspace } from "@leyway/design-system/landing/agentic-workspace";
import { LandingFooter } from "@leyway/design-system/layout/landing-footer";
import { LandingHeader } from "@leyway/design-system/layout/landing-header";

import type { Route } from "./+types/agentic-workspace";

const TITLE = "Concept: Leyway as the agentic workspace";
const DESCRIPTION =
  "Everyone gets a personal assistant, and people reach each other through those assistants: @mention a colleague and their assistant decides whether, when, and how to reach them.";

/**
 * An internal concept, shared by link: no page links to it, the sitemap leaves it out, and search
 * engines are asked not to index it. Anyone with the link can still read it. The page is English
 * only; the header and footer follow the visitor's language, as on the legal pages.
 */
export function loader({ request }: Route.LoaderArgs) {
  return { locale: requestLocale(request) };
}

export function headers() {
  return { "X-Robots-Tag": "noindex, nofollow" };
}

export function meta() {
  return [
    { title: `${TITLE} · Leyway` },
    { name: "description", content: DESCRIPTION },
    { name: "robots", content: "noindex, nofollow" },
  ];
}

export default function AgenticWorkspaceConcept({ loaderData }: Route.ComponentProps) {
  return (
    <LocaleProvider locale={loaderData.locale}>
      <div
        data-backoffice-root
        className="flex min-h-svh flex-col bg-[var(--bo-bg)] font-sans text-[var(--bo-fg)]"
      >
        <LandingHeader startsOverDark={true} nav="product" />
        <main lang="en" className="flex-1">
          <LandingAgenticWorkspace />
        </main>
        <LandingFooter />
      </div>
    </LocaleProvider>
  );
}
