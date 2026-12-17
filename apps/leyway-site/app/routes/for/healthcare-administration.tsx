import "@leyway/design-system/components.css";

import { isLocale, type Locale } from "@leyway/design-system/i18n/locale";
import { LandingHealthcareAdministration } from "@leyway/design-system/landing/healthcare-administration";
import { LandingFooter } from "@leyway/design-system/layout/landing-footer";
import { LandingHeader } from "@leyway/design-system/layout/landing-header";

import iso27001Url from "../landing/logos/certifications/iso-27001.png?url";
import iso42001Url from "../landing/logos/certifications/iso-42001.png?url";
import type { Route } from "./+types/healthcare-administration";

const COPY: Record<Locale, { title: string; description: string }> = {
  en: {
    title: "Leyway for healthcare administration",
    description:
      "Audit every eligibility decision against its evidence and criteria, find missing evidence before a case is decided, and see how the process performs.",
  },
  nl: {
    title: "Leyway voor zorgadministratie",
    description:
      "Toets elk besluit over extra ondersteuning aan het bewijs en de criteria, vind ontbrekend bewijs voordat een dossier wordt besloten en zie hoe het proces presteert.",
  },
};

export function meta({ params }: Route.MetaArgs) {
  // The language layout turns any other language away with a 404; meta reads the path on its own.
  const copy = COPY[isLocale(params.lang) ? params.lang : "en"];
  return [
    { title: copy.title },
    { name: "description", content: copy.description },
    { property: "og:title", content: copy.title },
    { property: "og:description", content: copy.description },
  ];
}

export default function HealthcareAdministrationPage() {
  return (
    <div
      data-backoffice-root
      className="flex min-h-svh flex-col bg-[var(--bo-bg)] font-sans text-[var(--bo-fg)]"
    >
      <LandingHeader startsOverDark={true} nav="product" />
      <main className="flex-1">
        <LandingHealthcareAdministration
          certificationMarks={{ "27001": iso27001Url, "42001": iso42001Url }}
        />
      </main>
      <LandingFooter />
    </div>
  );
}
