import "@fragno-private/design-system/components.css";

import { isLocale } from "@fragno-private/design-system/i18n/locale";
import { LANDING_CASES, LandingCase } from "@fragno-private/design-system/landing/cases";
import { LandingHeader } from "@fragno-private/design-system/layout/landing-header";

import { LandingFooter } from "../landing/landing-footer";
import type { Route } from "./+types/case";

type CaseSlug = keyof (typeof LANDING_CASES)["en"];

export function loader({ params }: Route.LoaderArgs) {
  // The locale layout validates the language too, but its loader runs beside this one, not before.
  if (!isLocale(params.lang) || !Object.hasOwn(LANDING_CASES[params.lang], params.case)) {
    throw new Response("Not Found", { status: 404 });
  }
  return { locale: params.lang, slug: params.case as CaseSlug };
}

export function meta({ loaderData }: Route.MetaArgs) {
  if (!loaderData) {
    return [];
  }
  const { headline, summary } = LANDING_CASES[loaderData.locale][loaderData.slug];
  return [
    { title: `${headline} · Leyway` },
    { name: "description", content: summary },
    { property: "og:title", content: headline },
    { property: "og:description", content: summary },
  ];
}

export default function CasePage({ loaderData }: Route.ComponentProps) {
  return (
    <div
      data-backoffice-root
      className="flex min-h-svh flex-col bg-[var(--bo-bg)] font-sans text-[var(--bo-fg)]"
    >
      <LandingHeader startsOverDark={false} nav="product" />
      <main className="mx-auto w-full max-w-landing flex-1 px-space-300 pt-space-600 pb-space-800 sm:px-space-300 lg:px-space-500 lg:pt-space-800">
        <LandingCase slug={loaderData.slug} />
      </main>
      <LandingFooter />
    </div>
  );
}
