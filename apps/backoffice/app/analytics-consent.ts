import { useSyncExternalStore } from "react";

// Shared with leyway.com's own banner (apps/leyway-site/app/analytics.tsx), so on leyway.com an
// answer given on the site also holds in /backoffice, and the other way around.
const CONSENT_KEY = "leyway-analytics-consent";

export type AnalyticsConsent = "granted" | "denied";

/**
 * The visitor's analytics choice. `unanswered` asks; `unknown` is the server's render and hydration,
 * before the browser's storage is read, and asks nothing yet.
 */
export type AnalyticsConsentState = AnalyticsConsent | "unanswered" | "unknown";

declare global {
  interface Navigator {
    readonly globalPrivacyControl?: boolean;
  }
}

const listeners = new Set<() => void>();

/** The browser's stored choice. A Global Privacy Control signal counts as declining, as the privacy policy says. */
export function readAnalyticsConsent(): AnalyticsConsent | "unanswered" {
  const stored = window.localStorage.getItem(CONSENT_KEY);
  if (stored === "granted" || stored === "denied") {
    return stored;
  }
  return navigator.globalPrivacyControl === true ? "denied" : "unanswered";
}

export function answerAnalyticsConsent(consent: AnalyticsConsent) {
  window.localStorage.setItem(CONSENT_KEY, consent);
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  // Another tab, or the site on the same origin, may answer too.
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

export function useAnalyticsConsent(): AnalyticsConsentState {
  return useSyncExternalStore(subscribe, readAnalyticsConsent, () => "unknown");
}
