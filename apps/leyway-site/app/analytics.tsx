import { type Locale, LocaleProvider } from "@leyway/design-system/i18n/locale";
import {
  CookieSettingsProvider,
  LandingAnalyticsConsent,
} from "@leyway/design-system/landing/analytics-consent";
import type { PostHog } from "posthog-js";
import { type ReactNode, useEffect, useState } from "react";
import { useMatches } from "react-router";

import { LEGAL_DOCUMENT_ROUTE_ID } from "./route-ids";

// The "Website" data stream of the Leyway property in Google Analytics.
const MEASUREMENT_ID = "G-7PY23XGDVH";
// Backoffice's project too, reached through our reverse proxy, as Backoffice reaches it: Backoffice
// serves leyway.com/backoffice on the same host, so a visitor's way from the site into the app
// stays one journey.
const POSTHOG_HOST = "https://e.leyway.com";
// Both report from leyway.com only; local and preview builds ask, but report nothing.
const PRODUCTION_ORIGIN = "https://leyway.com";
const CONSENT_KEY = "leyway-analytics-consent";

type Consent = "granted" | "denied";

// Why the banner shows: the visitor has not answered yet, or opened the footer's cookie settings.
type Asking = "no" | "unanswered" | "settings";

declare global {
  interface Window {
    dataLayer: unknown[];
    gtag: (...args: unknown[]) => void;
  }
  // Global Privacy Control, not in TypeScript's DOM types yet: https://privacycg.github.io/gpc-spec/
  interface Navigator {
    globalPrivacyControl?: boolean;
  }
}

/** The visitor's own answer, or null while they have given none. */
function readConsent(): Consent | null {
  const value = window.localStorage.getItem(CONSENT_KEY);
  return value === "granted" || value === "denied" ? value : null;
}

/**
 * Loads Google Analytics, or turns it back on after the visitor withdrew and allowed again. Only
 * after consent: before it, Google receives nothing, not even Consent Mode's cookieless pings.
 * Page views on client-side navigation come from the stream's enhanced measurement, which follows
 * the history API.
 */
function enableGoogleAnalytics() {
  // The banner asks on every origin; only leyway.com reports what it records.
  if (window.location.origin !== PRODUCTION_ORIGIN) {
    return;
  }
  if (typeof window.gtag === "function") {
    window.gtag("consent", "update", { analytics_storage: "granted" });
    return;
  }
  window.dataLayer = window.dataLayer ?? [];
  window.gtag = function gtag() {
    // gtag.js reads the arguments object itself; an array of the same values is ignored.
    // oxlint-disable-next-line prefer-rest-params
    window.dataLayer.push(arguments);
  };
  // The privacy policy promises no advertising use.
  window.gtag("consent", "default", {
    analytics_storage: "granted",
    ad_storage: "denied",
    ad_user_data: "denied",
    ad_personalization: "denied",
  });
  window.gtag("js", new Date());
  window.gtag("config", MEASUREMENT_ID, {
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
  });
  const script = document.createElement("script");
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${MEASUREMENT_ID}`;
  document.head.appendChild(script);
}

// Null until the SDK has loaded.
let posthog: PostHog | null = null;

/**
 * Loads PostHog for every visitor. Until they accept, and once they decline, it runs cookieless: it
 * stores nothing in the browser, and PostHog's servers count visitors by a hash of IP address and
 * browser with a salt that changes daily, so it recognizes no one across days. That needs the
 * project's "cookieless server hash mode" setting, or PostHog drops these events.
 */
async function startPostHog() {
  if (window.location.origin !== PRODUCTION_ORIGIN) {
    return;
  }
  const projectToken = import.meta.env.VITE_POSTHOG_PROJECT_TOKEN;
  if (projectToken === undefined) {
    console.error("PostHog is disabled: configure VITE_POSTHOG_PROJECT_TOKEN.");
    return;
  }
  // Imported here, so hydration never waits for the SDK.
  const { default: client } = await import("posthog-js");
  client.init(projectToken, {
    api_host: POSTHOG_HOST,
    // The proxy serves no PostHog UI; the toolbar needs the app's host.
    ui_host: "https://eu.posthog.com",
    defaults: "2026-05-30",
    // Session recordings need consent; applyPostHogConsent starts them once it is given.
    disable_session_recording: true,
    // Opted out until the visitor accepts, and cookieless while opted out.
    opt_out_capturing_by_default: true,
    cookieless_mode: "on_reject",
  });
  posthog = client;
  // The visitor may have answered while the SDK downloaded.
  applyPostHogConsent(readConsent());
}

/**
 * Moves PostHog to cookies and records the session when the visitor accepts, and back to cookieless
 * without recording otherwise.
 */
function applyPostHogConsent(consent: Consent | null) {
  if (posthog === null) {
    return;
  }
  const status = posthog.get_explicit_consent_status();
  if (consent === "granted") {
    if (status !== "granted") {
      posthog.opt_in_capturing();
    }
    if (!posthog.sessionRecordingStarted()) {
      posthog.startSessionRecording();
    }
  } else if (status === "granted") {
    posthog.stopSessionRecording();
    // Clears the stored identity and consent alike, which returns PostHog to its default: opted
    // out, so cookieless.
    posthog.reset();
  }
}

// The app, which every link from the site into it leads to or below.
const APP_PATH = "/backoffice";
// The page in the app where an account is made; every "get started" link on the site leads there.
const SIGN_UP_PATH = `${APP_PATH}/sign-up`;

/**
 * Where this visit came from: the site that linked here and the link's `utm_source`. The app is on
 * another host with its own analytics identity, so a sign-up link carries these to it, and the
 * account made there is reported with them. Read once per page load and kept in memory only, as
 * moving around the site changes the address and nothing may be stored before consent.
 */
type VisitSource = { referringDomain: string | null; utmSource: string | null };
let visitSource: VisitSource | null = null;

function readVisitSource(): VisitSource {
  const referrer = document.referrer === "" ? null : new URL(document.referrer).hostname;
  return {
    // A page of the site reloaded from another names the site itself, which says nothing.
    referringDomain: referrer === window.location.hostname ? null : referrer,
    utmSource: new URLSearchParams(window.location.search).get("utm_source"),
  };
}

/**
 * Handles a click on a link into the app: adds the visit's source to the link, and reports a link
 * to the sign-up page, as how many visitors set out to make an account. Other links into the app
 * carry the source too, because a visitor without an account who follows one is sent to sign in
 * and makes their account from there; they are not reported, since customers follow them as well.
 * Links are found by where they lead, so one added anywhere on the site is handled too.
 */
function followAppLink(event: MouseEvent) {
  // `auxclick` also reports the right button, which opens a menu and follows nothing.
  if (event.type === "auxclick" && event.button !== 1) {
    return;
  }
  if (!(event.target instanceof Element)) {
    return;
  }
  const link = event.target.closest("a");
  if (link === null) {
    return;
  }
  const destination = new URL(link.href, window.location.origin);
  if (destination.pathname !== APP_PATH && !destination.pathname.startsWith(`${APP_PATH}/`)) {
    return;
  }
  // The names Backoffice reads, in `app/fragno/auth/sign-up-source.ts`.
  if (visitSource?.referringDomain) {
    destination.searchParams.set("ref", visitSource.referringDomain);
  }
  if (visitSource?.utmSource) {
    destination.searchParams.set("utm_source", visitSource.utmSource);
  }
  // The browser follows the link after this handler, so it goes where the link now leads.
  link.href = destination.toString();
  if (destination.pathname === SIGN_UP_PATH) {
    // The click leaves the site, so the event is sent at once, in a way that outlives the page.
    posthog?.capture("sign_up_link_clicked", {}, { transport: "sendBeacon", send_instantly: true });
  }
}

/** Stops Google Analytics for the rest of the visit and removes the cookies it set. */
function disableGoogleAnalytics() {
  if (typeof window.gtag !== "function") {
    return;
  }
  window.gtag("consent", "update", { analytics_storage: "denied" });
  // gtag.js sets its cookies on the widest domain it may, leyway.com's for the site.
  for (const name of document.cookie.split(";").map((cookie) => cookie.split("=")[0].trim())) {
    if (name === "_ga" || name.startsWith("_ga_")) {
      document.cookie = `${name}=; Max-Age=0; Path=/; Domain=.leyway.com`;
      document.cookie = `${name}=; Max-Age=0; Path=/`;
    }
  }
}

/**
 * Counts visits with cookieless PostHog, asks for analytics consent, and once the visitor gives it
 * runs Google Analytics and lets PostHog use cookies. A Global Privacy Control signal counts as
 * declining, as the privacy policy says, so those visitors are not asked; they can still allow it
 * from the footer's cookie settings.
 */
export function Analytics({ locale, children }: { locale: Locale; children: ReactNode }) {
  const [asking, setAsking] = useState<Asking>("no");
  // The legal pages are read to decide, so the banner leaves them alone until asked from the footer.
  const legalPage = useMatches().some((match) => match.id === LEGAL_DOCUMENT_ROUTE_ID);

  useEffect(() => {
    void startPostHog();
    const consent = readConsent();
    if (consent === "granted") {
      enableGoogleAnalytics();
    } else if (consent === null && navigator.globalPrivacyControl !== true) {
      setAsking("unanswered");
    }
    visitSource ??= readVisitSource();
    document.addEventListener("click", followAppLink);
    // A middle click opens the link in a new tab and is not a `click`.
    document.addEventListener("auxclick", followAppLink);
    return () => {
      document.removeEventListener("click", followAppLink);
      document.removeEventListener("auxclick", followAppLink);
    };
  }, []);

  function answer(consent: Consent) {
    window.localStorage.setItem(CONSENT_KEY, consent);
    setAsking("no");
    applyPostHogConsent(consent);
    if (consent === "granted") {
      enableGoogleAnalytics();
    } else {
      disableGoogleAnalytics();
    }
  }

  return (
    <CookieSettingsProvider
      openSettings={() => {
        setAsking("settings");
      }}
    >
      {/* First in the document, though it shows at the bottom of the screen, so screen reader and
          keyboard users meet it before the page rather than after the footer. */}
      <LocaleProvider locale={locale}>
        <LandingAnalyticsConsent
          open={asking === "settings" || (asking === "unanswered" && !legalPage)}
          onAllow={() => {
            answer("granted");
          }}
          onDecline={() => {
            answer("denied");
          }}
        />
      </LocaleProvider>
      {children}
    </CookieSettingsProvider>
  );
}
