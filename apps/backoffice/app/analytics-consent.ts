import { useEffect, useSyncExternalStore } from "react";

import type { AnalyticsConsent } from "@/fragno/auth/contracts";

// The choice is stored on the person, so it follows them across browsers. The signed-in layout
// passes it here for PostHog, which starts outside React Router, above any route's data.
let signedInConsent: AnalyticsConsent | null = null;
const listeners = new Set<() => void>();

/**
 * The signed-in person's choice about session recordings as this tab last loaded it. Null until a
 * signed-in page loads, and while they have not chosen; either way no session is recorded.
 */
function readAnalyticsConsent(): AnalyticsConsent | null {
  return signedInConsent;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useAnalyticsConsent(): AnalyticsConsent | null {
  return useSyncExternalStore(subscribe, readAnalyticsConsent, () => null);
}

/** Passes the signed-in person's choice on, again whenever their record reloads with a new one. */
export function useSignedInAnalyticsConsent(consent: AnalyticsConsent | null) {
  useEffect(() => {
    signedInConsent = consent;
    for (const listener of listeners) {
      listener();
    }
  }, [consent]);
}
