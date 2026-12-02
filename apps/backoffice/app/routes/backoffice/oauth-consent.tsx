import "@fragno-private/design-system/components.css";

import { AuthorizationDecision } from "@fragno-private/design-system/authorization/authorization-decision";
import {
  OAuthConsentReview,
  OAuthConsentUnavailable,
} from "@fragno-private/design-system/authorization/oauth-consent";
import {
  Form,
  data,
  redirect,
  useNavigation,
  isRouteErrorResponse,
  useRouteError,
} from "react-router";
import { z } from "zod";

import { callBetterAuth } from "@/fragno/auth/auth-server";
import { requireBackofficeBrowserSession } from "@/fragno/auth/browser-session.server";
import { LEYWAY_MCP_OAUTH_SCOPE } from "@/fragno/auth/mcp-oauth";
import { backofficeOAuthConsentDetailsSchema } from "@/fragno/auth/oauth-consent";

import type { Route } from "./+types/oauth-consent";

const consentDecisionSchema = z.strictObject({
  intent: z.enum(["approve", "deny"]),
});
const consentRedirectSchema = z.object({
  url: z.string().min(1),
});
const consentErrorSchema = z.object({
  message: z
    .string()
    .default("This authorization request could not be completed. Start the login again."),
});

const noStoreHeaders = { "cache-control": "no-store", "referrer-policy": "no-referrer" };

export async function loader({ request, context, url }: Route.LoaderArgs) {
  await requireBackofficeBrowserSession({ request, context, url });
  const response = await callBetterAuth(request, context, "/backoffice/oauth/consent-details", {
    method: "POST",
    body: JSON.stringify({ oauth_query: url.search.slice(1) }),
  });
  if (!response.ok) {
    throw new Response(
      "This authorization request is invalid, expired, or unavailable. Start the login again from the application.",
      { status: response.status },
    );
  }
  const consent = backofficeOAuthConsentDetailsSchema.parse(await response.json());
  if (consent.firstParty) {
    // Backoffice operates the client, so there is nothing to ask: Better Auth records the consent
    // its token endpoint requires and returns to the client, as an approval here would.
    const decision = await submitConsentDecision(request, context, url, "approve");
    if (!decision.ok) {
      throw new Response(decision.message, { status: decision.status });
    }
    return redirect(decision.url, { headers: noStoreHeaders });
  }
  return data(consent, { headers: noStoreHeaders });
}

export async function action({ request, context, url }: Route.ActionArgs) {
  const input = consentDecisionSchema.safeParse(Object.fromEntries(await request.formData()));
  if (!input.success) {
    return data({ message: "Choose whether to approve or deny this request." }, { status: 400 });
  }
  await requireBackofficeBrowserSession({ request, context, url });
  const decision = await submitConsentDecision(request, context, url, input.data.intent);
  if (!decision.ok) {
    return data({ message: decision.message }, { status: decision.status });
  }
  return redirect(decision.url, { headers: noStoreHeaders });
}

/** Better Auth verifies the signed query and owns callback validation for both decisions. */
async function submitConsentDecision(
  request: Request,
  context: Route.LoaderArgs["context"],
  url: URL,
  intent: "approve" | "deny",
): Promise<{ ok: true; url: string } | { ok: false; status: number; message: string }> {
  const response = await callBetterAuth(request, context, "/oauth2/consent", {
    method: "POST",
    body: JSON.stringify({ accept: intent === "approve", oauth_query: url.search.slice(1) }),
  });
  if (!response.ok) {
    return {
      ok: false,
      status: response.status,
      message: consentErrorSchema.parse(await response.json()).message,
    };
  }
  return { ok: true, url: consentRedirectSchema.parse(await response.json()).url };
}

export function headers() {
  return noStoreHeaders;
}

export function meta() {
  return [{ title: "Authorize application · Leyway" }];
}

export default function BackofficeOAuthConsent({
  loaderData: consent,
  actionData,
}: Pick<Route.ComponentProps, "loaderData" | "actionData">) {
  const navigation = useNavigation();
  return (
    <OAuthConsentReview
      request={consent}
      grantSummary={
        consent.scopes.includes(LEYWAY_MCP_OAUTH_SCOPE)
          ? "Approval allows this MCP client to run Codemode as you, including in the Leyway workspaces you can access."
          : "Approval allows this client to use the scopes and any additional requests listed here. It does not install an app or approve organization permissions; an app can act in an organization only after an owner or admin installs it there."
      }
      error={actionData?.message ?? null}
      decision={
        <Form method="post">
          <AuthorizationDecision
            approveLabel="Approve"
            pendingLabel="Completing…"
            pending={navigation.state !== "idle"}
          />
        </Form>
      }
      authorizedApplicationsHref="/backoffice/settings/authorized-applications"
    />
  );
}

export function ErrorBoundary() {
  const error = useRouteError();
  return (
    <OAuthConsentUnavailable
      message={
        isRouteErrorResponse(error) && typeof error.data === "string"
          ? error.data
          : "This authorization request could not be loaded."
      }
    />
  );
}
