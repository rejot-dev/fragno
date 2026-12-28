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

import { useAnalyticsConsent } from "@/analytics-consent";
import { applyPostHogConsent, loadPostHog } from "@/posthog.client";

// Events are sent for everyone; the SDK is downloaded after hydration starts, never before it.
let posthogLoad: Promise<PostHog | null> | null = null;
const capturedRouteErrors = new WeakSet<Error>();

function startPostHog(): Promise<PostHog | null> {
  posthogLoad ??= loadPostHog();
  return posthogLoad;
}

const onError: ClientOnErrorFunction = function reportClientError(error, { pattern, errorInfo }) {
  console.error(error, errorInfo);
  if (!(error instanceof Error) || capturedRouteErrors.has(error)) {
    return;
  }
  capturedRouteErrors.add(error);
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
 * Provides the PostHog client once it loads. Until then it passes on the context's default, which
 * holds no client, so `usePostHog()` callers see one appear without the app remounting. Session
 * recording follows the signed-in person's choice: off until they allow it, and off again when they
 * withdraw or someone who has not chosen signs in after them in this tab.
 */
function DeferredPostHogProvider({ children }: { children: ReactNode }) {
  const withoutClient = useContext(PostHogContext);
  const consent = useAnalyticsConsent();
  const [client, setClient] = useState<PostHog | null>(null);
  useEffect(() => {
    let current = true;
    void startPostHog().then((posthog) => {
      if (current) {
        setClient(posthog);
      }
    });
    return () => {
      current = false;
    };
  }, []);
  useEffect(() => {
    if (client) {
      applyPostHogConsent(client, consent);
    }
  }, [client, consent]);
  const value = useMemo(() => (client ? { client } : withoutClient), [client, withoutClient]);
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
