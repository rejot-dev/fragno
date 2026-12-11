import "@fragno-private/design-system/components.css";

import { isLocale, type Locale } from "@fragno-private/design-system/i18n/locale";
import { LandingAbout } from "@fragno-private/design-system/landing/about";
import { LandingHeader } from "@fragno-private/design-system/layout/landing-header";

import { LandingFooter } from "../landing/landing-footer";
import type { Route } from "./+types/about";

const COPY: Record<Locale, { title: string; ogTitle: string; description: string }> = {
  en: {
    title: "About us · Leyway",
    ogTitle: "About us",
    description: "Who builds Leyway, what we believe about automation, and who backs us.",
  },
  nl: {
    title: "Over ons · Leyway",
    ogTitle: "Over ons",
    description: "Wie Leyway bouwt, wat we geloven over automatisering en wie ons steunt.",
  },
};

export function meta({ params }: Route.MetaArgs) {
  // The language layout turns any other language away with a 404; meta reads the path on its own.
  const copy = COPY[isLocale(params.lang) ? params.lang : "en"];
  return [
    { title: copy.title },
    { name: "description", content: copy.description },
    { property: "og:title", content: copy.ogTitle },
  ];
}

export default function AboutPage() {
  return (
    <div
      data-backoffice-root
      className="flex min-h-svh flex-col bg-[var(--bo-bg)] font-sans text-[var(--bo-fg)]"
    >
      <LandingHeader startsOverDark={false} nav="product" />
      <main className="mx-auto w-full max-w-landing flex-1 px-space-300 pt-space-600 pb-space-800 sm:px-space-300 lg:px-space-500 lg:pt-space-800">
        <LandingAbout />
      </main>
      <LandingFooter />
    </div>
  );
}
