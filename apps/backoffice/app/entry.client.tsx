import { PostHogContext } from "@posthog/react/slim";
import type { PostHog } from "posthog-js";
import {
  startTransition,
  StrictMode,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { hydrateRoot } from "react-dom/client";
import type { ClientOnErrorFunction } from "react-router";
import { HydratedRouter } from "react-router/dom";

import { readAnalyticsConsent, useAnalyticsConsent } from "@/analytics-consent";
import { loadPostHog } from "@/posthog.client";

// Analytics runs only with the signed-in person's consent, so the SDK is downloaded once they have
// given it.
let posthogLoad: Promise<PostHog | null> | null = null;
const capturedRouteErrors = new WeakSet<Error>();

function startPostHog(): Promise<PostHog | null> {
  posthogLoad ??= loadPostHog();
  return posthogLoad.then((posthog) => {
    // Consent withdrawn earlier, in this tab or a previous visit, left PostHog opted out.
    if (posthog?.has_opted_out_capturing()) {
      posthog.opt_in_capturing();
      posthog.startSessionRecording();
    }
    return posthog;
  });
}

function stopPostHog() {
  void posthogLoad?.then((posthog) => {
    if (!posthog) {
      return;
    }
    posthog.stopSessionRecording();
    // Forgets who was followed, then remembers the opt-out, which a reset would also clear.
    posthog.reset();
    posthog.opt_out_capturing();
  });
}

const onError: ClientOnErrorFunction = function reportClientError(error, { pattern, errorInfo }) {
  console.error(error, errorInfo);
  if (!(error instanceof Error) || capturedRouteErrors.has(error)) {
    return;
  }
  capturedRouteErrors.add(error);
  if (readAnalyticsConsent() !== "granted") {
    return;
  }
  void startPostHog().then((posthog) => {
    if (!posthog) {
      return;
    }
    try {
      // Route patterns describe the failure without exposing query strings or route parameter values.
      posthog.captureException(error, { route_pattern: pattern });
    } catch {
      console.warn("PostHog browser exception capture failed.");
    }
  });
};

/**
 * Provides the PostHog client once consent is given and it loads. Until then, and after consent is
 * withdrawn, it passes on the context's default, which holds no client, so `usePostHog()` callers
 * see one appear and go without the app remounting.
 */
function DeferredPostHogProvider({ children }: { children: ReactNode }) {
  const withoutClient = useContext(PostHogContext);
  const consent = useAnalyticsConsent();
  const [client, setClient] = useState<PostHog | null>(null);
  useEffect(() => {
    if (consent === "granted") {
      let current = true;
      void startPostHog().then((posthog) => {
        if (current) {
          setClient(posthog);
        }
      });
      return () => {
        current = false;
      };
    }
    // Also when someone who has not chosen signs in after someone who allowed it, in this tab.
    stopPostHog();
    return undefined;
  }, [consent]);
  const value = useMemo(
    () => (consent === "granted" && client ? { client } : withoutClient),
    [consent, client, withoutClient],
  );
  return <PostHogContext value={value}>{children}</PostHogContext>;
}

startTransition(() => {
  hydrateRoot(
    document,
    <StrictMode>
      <DeferredPostHogProvider>
        <HydratedRouter onError={onError} />
      </DeferredPostHogProvider>
    </StrictMode>,
  );
});
