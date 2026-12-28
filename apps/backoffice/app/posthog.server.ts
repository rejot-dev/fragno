import {
  backofficeScopeOrganization,
  type BackofficeContextScope,
} from "@leyway/api/v0/shared/scope";
import type { PostHog } from "posthog-node";
import {
  createContext,
  type RouterContext,
  type RouterContextProvider,
  type ServerInstrumentation,
} from "react-router";

import {
  backofficeScopeFields,
  type BackofficeScopeFields,
} from "./backoffice-runtime/backoffice-telemetry";
import {
  backofficeRuntimeScopeFromResolvedScope,
  type BackofficeResolvedScope,
} from "./backoffice-runtime/resolved-scope";

type BackofficePostHogRequest = {
  client: PostHog;
  requestId: string;
  userId: string | null;
  /** The matched route pattern, such as `/backoffice/dashboard/:scopeKind/:scopeId`. */
  route: string | null;
  /** The authenticated scope the request's URL names, with its organization's readable slug. */
  scope: (BackofficeScopeFields & { orgSlug: string | null }) | null;
  capturedErrors: WeakSet<Error>;
  waitUntil(promise: Promise<unknown>): void;
};

const contextKey = Symbol.for("fragno.backoffice.posthog-context");

/** Only the Cloudflare entry point installs a client; other runtimes inherit the null default. */
export const BackofficePostHogContext = ((globalThis as Record<symbol, unknown>)[contextKey] ??=
  createContext<BackofficePostHogRequest | null>(
    null,
  )) as RouterContext<BackofficePostHogRequest | null>;

/** Call once the scope a request's URL names is authenticated. */
export function recordBackofficeRequestScope(
  context: Readonly<RouterContextProvider>,
  scope: BackofficeResolvedScope,
): void {
  const analytics = context.get(BackofficePostHogContext);
  if (analytics) {
    analytics.scope = {
      ...backofficeScopeFields(backofficeRuntimeScopeFromResolvedScope(scope)),
      orgSlug: backofficeScopeOrganization(scope)?.organization.slug ?? null,
    };
  }
}

/** Records the route React Router matched, so request events group by page, not by URL. */
export const backofficePostHogServerInstrumentation: ServerInstrumentation = {
  handler(handler) {
    handler.instrument({
      async request(execute, { context }) {
        const result = await execute();
        const analytics = context?.get(BackofficePostHogContext);
        if (analytics && result.meta) {
          analytics.route = result.meta.pattern;
        }
      },
    });
  },
};

/** How a request's events name the scope its URL names; all null for a request that names none. */
export function backofficeRequestScopeProperties(scope: BackofficePostHogRequest["scope"]) {
  return {
    scope: scope?.scope ?? null,
    scope_kind: scope?.scopeKind ?? null,
    organization_id: scope?.orgId ?? null,
    organization_slug: scope?.orgSlug ?? null,
    project_id: scope?.projectId ?? null,
    app_id: scope?.appId ?? null,
    ...(scope?.orgId ? { $groups: { organization: scope.orgId } } : {}),
  };
}

/**
 * Call after successful server operations, with identity from established request authority. The
 * event names the person who acted and the scope the work happens in, which is not always the one
 * the page is in: someone can prompt their personal assistant from a project's page.
 */
export function captureBackofficeServerEvent(
  context: Readonly<RouterContextProvider>,
  input: {
    event: string;
    userId: string;
    /** Null for what happens in no workspace, such as onboarding, which comes before one. */
    scope: BackofficeContextScope | null;
    properties: Record<string, string | number | boolean | null>;
  },
): void {
  const analytics = context.get(BackofficePostHogContext);
  if (!analytics) {
    return;
  }

  const scope = backofficeScopeFields(input.scope);
  try {
    analytics.client.capture({
      distinctId: input.userId,
      event: input.event,
      properties: {
        ...backofficeRequestScopeProperties({
          ...scope,
          // Only the request's own scope was loaded with its organization's slug.
          orgSlug: analytics.scope?.orgId === scope.orgId ? analytics.scope.orgSlug : null,
        }),
        ...input.properties,
        user_id: input.userId,
        request_id: analytics.requestId,
        source: "cloudflare-worker",
      },
    });
  } catch {
    console.warn("PostHog backend event capture failed.");
  }
}

export function captureBackofficeServerException(
  context: Readonly<RouterContextProvider>,
  error: unknown,
): void {
  const analytics = context.get(BackofficePostHogContext);
  if (!analytics || !(error instanceof Error) || analytics.capturedErrors.has(error)) {
    return;
  }

  analytics.capturedErrors.add(error);
  try {
    // Rendering can fail after headers were returned and the request's event batch was shut down.
    analytics.waitUntil(
      analytics.client
        .captureExceptionImmediate(error, {
          distinctId: analytics.userId ?? analytics.requestId,
          properties: {
            request_id: analytics.requestId,
            source: "cloudflare-worker",
            // A request ID is nobody: processing it would create a profile per request.
            $process_person_profile: analytics.userId !== null,
          },
        })
        .catch(() => {
          console.warn("PostHog backend exception delivery failed.");
        }),
    );
  } catch {
    console.warn("PostHog backend exception capture failed.");
  }
}
