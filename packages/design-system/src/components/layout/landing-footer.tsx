import { Link } from "react-router";

import discordUrl from "../../connection-icons/discord.svg?url";
import githubUrl from "../../connection-icons/github.svg?url";
import xUrl from "../../connection-icons/x.svg?url";
import { LeywayLockup } from "../brand/leyway-lockup";
import { useLanguageOptions } from "../i18n/language-options";
import { type Locale, useLocale, useLocalizedPath } from "../i18n/locale";
import { useCookieSettings } from "../landing/analytics-consent";
import { useAppOrigins } from "./app-origins";

// The footer closes the site's pages and Backoffice's sign-in pages alike, and the two are separate
// apps, so its links to the site's pages name the site's origin and load them as documents rather
// than through the router of whichever app the footer is in.

// Like the header's links, these rest a shade softer than the ink and brighten to it on hover.
const footerLinkClassName =
  "inline-flex min-h-9 items-center gap-space-100 text-sm font-semibold text-[color-mix(in_srgb,var(--bo-fg)_68%,transparent)] no-underline transition-colors duration-150 hover:text-[var(--bo-fg)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--bo-accent)]";

const COPY: Record<
  Locale,
  {
    home: string;
    tagline: string;
    company: string;
    about: string;
    blog: string;
    connect: string;
    legal: string;
    privacy: string;
    subprocessors: string;
    cookieSettings: string;
    language: string;
    madeIn: string;
  }
> = {
  en: {
    home: "Leyway home",
    tagline: "Accelerated automation, without the risk.",
    company: "Company",
    about: "About us",
    blog: "Blog",
    connect: "Connect",
    legal: "Legal",
    privacy: "Privacy policy",
    subprocessors: "Subprocessors",
    cookieSettings: "Cookie settings",
    language: "Language",
    madeIn: "Made in Amsterdam, Netherlands",
  },
  nl: {
    home: "Leyway home",
    tagline: "Sneller automatiseren, zonder risico.",
    company: "Bedrijf",
    about: "Over ons",
    blog: "Blog",
    connect: "Volg ons",
    legal: "Juridisch",
    privacy: "Privacybeleid",
    subprocessors: "Subverwerkers",
    cookieSettings: "Cookie-instellingen",
    language: "Taal",
    madeIn: "Gemaakt in Amsterdam",
  },
};

/** Provides the Leyway product, community, legal, language, and Fragno reference links. */
export function LandingFooter() {
  const locale = useLocale();
  const copy = COPY[locale];
  const localized = useLocalizedPath();
  const origins = useAppOrigins();
  const openCookieSettings = useCookieSettings();
  return (
    // A near-black closes the page, darker than the hero's gray so the page ends on its deepest
    // tone. It stays fixed in both themes, so the footer redefines the theme colors its content
    // reads instead of each element naming its own.
    <footer
      data-landing-dark
      className="bg-[#121211] [--bo-accent:#ffffff] [--bo-border:#2a2a28] [--bo-fg:#f1f4f9] [--bo-muted-2:#7d899c] [--bo-muted:#a8b3c5]"
    >
      <div className="mx-auto max-w-landing px-page py-space-800">
        <div className="grid gap-space-400 md:grid-cols-[1.3fr_0.7fr_0.7fr_0.7fr_0.7fr]">
          <div className="space-y-space-200">
            <Link
              to={`${origins.site}${localized("/")}`}
              reloadDocument
              className="inline-flex min-h-11 items-center gap-space-100 text-[var(--bo-fg)] no-underline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--bo-accent)]"
              aria-label={copy.home}
            >
              <LeywayLockup className="text-[length:calc(var(--spacing)*8)]" />
            </Link>
            <p className="max-w-xs text-sm leading-6 text-pretty text-[var(--bo-muted)]">
              {copy.tagline}
            </p>
          </div>

          <nav aria-labelledby="landing-footer-company">
            <h2
              id="landing-footer-company"
              className="text-[11px] font-semibold text-[var(--bo-muted-2)]"
            >
              {copy.company}
            </h2>
            <ul className="mt-space-100">
              <li>
                <Link
                  className={footerLinkClassName}
                  to={`${origins.site}${localized("/about")}`}
                  reloadDocument
                >
                  {copy.about}
                </Link>
              </li>
              <li>
                <Link
                  className={footerLinkClassName}
                  to={`${origins.site}${localized("/blog")}`}
                  reloadDocument
                >
                  {copy.blog}
                </Link>
              </li>
            </ul>
          </nav>

          <nav aria-labelledby="landing-footer-connect">
            <h2
              id="landing-footer-connect"
              className="text-[11px] font-semibold text-[var(--bo-muted-2)]"
            >
              {copy.connect}
            </h2>
            <ul className="mt-space-100">
              <li>
                <a
                  className={footerLinkClassName}
                  href="https://github.com/rejot-dev"
                  target="_blank"
                  rel="noreferrer"
                >
                  <SocialMark url={githubUrl} />
                  GitHub
                </a>
              </li>
              <li>
                <a
                  className={footerLinkClassName}
                  href="https://x.com/wilcokr"
                  target="_blank"
                  rel="noreferrer"
                >
                  <SocialMark url={xUrl} />X
                </a>
              </li>
              <li>
                <a
                  className={footerLinkClassName}
                  href="https://discord.gg/jdXZxyGCnC"
                  target="_blank"
                  rel="noreferrer"
                >
                  <SocialMark url={discordUrl} />
                  Discord
                </a>
              </li>
            </ul>
          </nav>

          <nav aria-labelledby="landing-footer-legal">
            <h2
              id="landing-footer-legal"
              className="text-[11px] font-semibold text-[var(--bo-muted-2)]"
            >
              {copy.legal}
            </h2>
            <ul className="mt-space-100">
              <li>
                {/* The legal pages are English only, so the link says what language it opens. */}
                <Link
                  className={footerLinkClassName}
                  to={`${origins.site}/legal/privacy`}
                  hrefLang="en"
                  reloadDocument
                >
                  {copy.privacy}
                </Link>
              </li>
              <li>
                <Link
                  className={footerLinkClassName}
                  to={`${origins.site}/legal/subprocessors`}
                  hrefLang="en"
                  reloadDocument
                >
                  {copy.subprocessors}
                </Link>
              </li>
              {openCookieSettings ? (
                <li>
                  <button
                    type="button"
                    className={`${footerLinkClassName} cursor-pointer`}
                    onClick={openCookieSettings}
                  >
                    {copy.cookieSettings}
                  </button>
                </li>
              ) : null}
            </ul>
          </nav>

          <FooterLanguages label={copy.language} />
        </div>

        <div className="mt-space-600 flex flex-col gap-space-150 border-t border-[color:var(--bo-border)] pt-space-300 text-xs text-[var(--bo-muted-2)] md:flex-row md:items-center md:justify-between">
          {/* Rendered on the server per request; around New Year the visitor's clock can disagree. */}
          <p suppressHydrationWarning>© {new Date().getFullYear()} ReJot Nederland B.V.</p>
          <p className="flex items-center gap-space-100">
            {copy.madeIn}
            {/* The Dutch flag, as a small rectangle at the text's size; the language menu's round
                flags are too large beside a line this small. */}
            <svg
              aria-hidden="true"
              viewBox="0 0 18 12"
              shapeRendering="crispEdges"
              className="h-[12px] w-[18px] shrink-0 rounded-[2px]"
            >
              <rect width="18" height="4" fill="#AE1C28" />
              <rect y="4" width="18" height="4" fill="#ffffff" />
              <rect y="8" width="18" height="4" fill="#21468B" />
            </svg>
          </p>
        </div>
      </div>
    </footer>
  );
}

/**
 * The languages the page can be read in, each by its own name. The header offers them too, except on
 * phones, which have the room only here.
 */
function FooterLanguages({ label }: { label: string }) {
  const options = useLanguageOptions();
  return (
    <nav aria-labelledby="landing-footer-language">
      <h2
        id="landing-footer-language"
        className="text-[11px] font-semibold text-[var(--bo-muted-2)]"
      >
        {label}
      </h2>
      <ul className="mt-space-100">
        {options.map((option) => (
          <li key={option.locale}>
            {option.current ? (
              <span aria-current="true" className={`${footerLinkClassName} text-[var(--bo-fg)]`}>
                {option.name}
              </span>
            ) : (
              <Link
                className={footerLinkClassName}
                to={option.to}
                onClick={option.choose}
                lang={option.locale}
                hrefLang={option.locale}
              >
                {option.name}
              </Link>
            )}
          </li>
        ))}
      </ul>
    </nav>
  );
}

/**
 * A social network's logo in the link's own color, so it dims and brightens with its label. The
 * logo file is the shape only: it masks a square of the text color, whatever colors it is drawn in.
 */
function SocialMark({ url }: { url: string }) {
  return (
    <span
      aria-hidden="true"
      className="size-4 shrink-0 bg-current [mask-size:contain] [mask-position:center] [mask-repeat:no-repeat]"
      // Quoted: small logos are inlined as data URLs, whose single quotes end an unquoted url().
      style={{ maskImage: `url("${url}")` }}
    />
  );
}
