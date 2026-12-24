import { cn } from "@leyway/design-system/cn";
import { PillButton, PillLabel } from "@leyway/design-system/controls/pill-button";
import type { Locale } from "@leyway/design-system/i18n/locale";
import { useAppOrigins } from "@leyway/design-system/layout/app-origins";

import { answerAnalyticsConsent, useAnalyticsConsent } from "@/analytics-consent";

const COPY: Record<
  Locale,
  { title: string; body: string; privacy: string; allow: string; decline: string }
> = {
  en: {
    title: "Analytics",
    body: "With your consent we use optional analytics, including session recordings in which all text and everything you type is hidden. You can change your choice at any time in Settings, under Privacy. Details are in our",
    privacy: "Privacy policy",
    allow: "Accept",
    decline: "Decline",
  },
  nl: {
    title: "Analytics",
    body: "Met je toestemming gebruiken we optionele analytics, waaronder sessie-opnames waarin alle tekst en alles wat je typt verborgen is. Je kunt je keuze altijd wijzigen via Instellingen, onder Privacy. Meer details staan in ons",
    privacy: "Privacybeleid",
    allow: "Accepteren",
    decline: "Weigeren",
  },
};

/**
 * Asks once for analytics consent, along the bottom of every page, until the person answers. Unlike
 * the website's bar it leaves the page usable meanwhile: people come here to work.
 */
export function AnalyticsConsentBar({ locale }: { locale: Locale }) {
  const copy = COPY[locale];
  const origins = useAppOrigins();
  const open = useAnalyticsConsent() === "unanswered";

  return (
    <section
      // Rendered outside the shell, so it brings the Backoffice palette itself.
      data-backoffice-root
      aria-labelledby="analytics-consent-title"
      // Kept mounted so it can fade out. Closed, it is invisible once the fade ends, which also takes
      // it out of the tab order and the accessibility tree.
      inert={!open}
      className={cn(
        // The bottom padding clears a phone's home indicator.
        "fixed inset-x-0 bottom-0 z-50 flex flex-wrap items-center gap-x-space-400 gap-y-space-200 border-t border-[var(--bo-border)] bg-[var(--bo-panel)] px-page pt-space-200 pb-[calc(var(--spacing-space-200)+env(safe-area-inset-bottom))] font-sans text-[var(--bo-fg)] shadow-[0_-0.25rem_1rem_rgb(17_24_39/0.08),0_-1.25rem_3.5rem_rgb(17_24_39/0.12)] transition-[opacity,visibility] duration-200 ease-out",
        open ? "visible opacity-100" : "invisible opacity-0",
      )}
    >
      <div className="min-w-48 flex-1 text-pretty">
        <p id="analytics-consent-title" className="text-sm leading-5 font-medium">
          {copy.title}
        </p>
        <p className="mt-space-050 max-w-[52rem] text-[13px] leading-5 text-[var(--bo-muted)]">
          {copy.body}{" "}
          {/* The legal pages are English only, so the link says what language it opens. */}
          <a
            href={`${origins.site}/legal/privacy`}
            hrefLang="en"
            className="underline underline-offset-2 hover:text-[var(--bo-fg)]"
          >
            {copy.privacy}
          </a>
          .
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-space-150">
        <PillButton
          variant="filled"
          size="default"
          ring={false}
          onClick={() => {
            answerAnalyticsConsent("granted");
          }}
        >
          <PillLabel>{copy.allow}</PillLabel>
        </PillButton>
        <PillButton
          variant="outlined"
          size="default"
          ring={false}
          onClick={() => {
            answerAnalyticsConsent("denied");
          }}
        >
          <PillLabel>{copy.decline}</PillLabel>
        </PillButton>
      </div>
    </section>
  );
}
