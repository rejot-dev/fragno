import "@leyway/design-system/components.css";

import { isLocale, type Locale } from "@leyway/design-system/i18n/locale";
import { LandingAbout } from "@leyway/design-system/landing/about";
import { LandingFooter } from "@leyway/design-system/layout/landing-footer";
import { LandingHeader } from "@leyway/design-system/layout/landing-header";

import type { Route } from "./+types/about";

const COPY: Record<Locale, { title: string; ogTitle: string; description: string }> = {
  en: {
    title: "About us · Leyway",
    ogTitle: "About us",
    description: "Who builds Leyway, and why.",
  },
  nl: {
    title: "Over ons · Leyway",
    ogTitle: "Over ons",
    description: "Wie Leyway bouwt, en waarom.",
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
      <LandingHeader startsOverDark={true} nav="product" />
      <main className="flex-1">
        <LandingAbout />
      </main>
      <LandingFooter />
    </div>
  );
}
