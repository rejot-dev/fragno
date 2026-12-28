import { useEffect, useSyncExternalStore } from "react";

import type { AnalyticsConsent } from "@/fragno/auth/contracts";

/**
 * The signed-in person's choice about session recordings as this tab last loaded it: unknown until
 * a signed-in page loads, then their choice, null while they have made none.
 */
export type SignedInAnalyticsConsent =
  | { known: false }
  | { known: true; consent: AnalyticsConsent | null };

const UNKNOWN: SignedInAnalyticsConsent = { known: false };

// The choice is stored on the person, so it follows them across browsers. The signed-in layout
// passes it here for PostHog, which starts outside React Router, above any route's data.
let signedInConsent: SignedInAnalyticsConsent = UNKNOWN;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useAnalyticsConsent(): SignedInAnalyticsConsent {
  return useSyncExternalStore(
    subscribe,
    () => signedInConsent,
    () => UNKNOWN,
  );
}

/** Passes the signed-in person's choice on, again whenever their record reloads with a new one. */
export function useSignedInAnalyticsConsent(consent: AnalyticsConsent | null) {
  useEffect(() => {
    signedInConsent = { known: true, consent };
    for (const listener of listeners) {
      listener();
    }
  }, [consent]);
}
