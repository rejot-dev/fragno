import "@fragno-private/design-system/components.css";

import { AuthorizationDecision } from "@fragno-private/design-system/authorization/authorization-decision";
import {
  DeviceAuthorizationOutcome,
  type DeviceAuthorizationPermission,
  DeviceAuthorizationReview,
} from "@fragno-private/design-system/authorization/device-authorization";
import { Button, ButtonLink } from "@fragno-private/design-system/controls/button";
import { StandalonePageAccount } from "@fragno-private/design-system/layout/standalone-page";
import {
  data,
  Form,
  isRouteErrorResponse,
  redirect,
  useActionData,
  useLoaderData,
  useNavigation,
  useRouteError,
} from "react-router";
import { z } from "zod";

import { callBetterAuth } from "@/fragno/auth/auth-server";
import { requireBackofficeBrowserSession } from "@/fragno/auth/browser-session.server";
import { useBackofficeSignOut } from "@/fragno/auth/use-backoffice-sign-out";
import { BackofficeStandaloneLayout } from "@/layouts/backoffice-standalone-layout";
import { getAuthDurableObject } from "@/worker-runtime/durable-objects";

import type { Route } from "./+types/device";

const AUTHORIZED_APPLICATIONS_PATH = "/backoffice/settings/authorized-applications";
const noStoreHeaders = { "cache-control": "no-store", "referrer-policy": "no-referrer" };

const deviceUserCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
const deviceAuthorizationSchema = z.object({
  user_code: z.string().min(1),
  status: z.string().min(1),
  client_id: z.string().min(1),
  scope: z.string().default(""),
});
const deviceActionInputSchema = z.object({
  // Switching accounts denies the request: Better Auth binds a code to the first account that
  // opens it, so the next account must start a new sign-in.
  intent: z.enum(["approve", "deny", "switch-account"]),
});

type BackofficeDeviceLoaderData = {
  /** `name` is null for people who never gave one. */
  account: { name: string | null; email: string };
  /** `firstParty` is the deployment's own client, which acts as the person everywhere. */
  client: { name: string; firstParty: boolean };
  userCode: string;
  scopes: string[];
};

type BackofficeDeviceActionData =
  | { status: "denied" }
  | { status: "switching-account" }
  | { status: "error"; message: string };

async function loadBackofficeDeviceAuthorization(
  request: Request,
  context: Route.LoaderArgs["context"],
  url: URL,
): Promise<BackofficeDeviceLoaderData> {
  const userCode = deviceUserCodeSchema.safeParse(url.searchParams.get("user_code"));
  if (!userCode.success) {
    throw new Response("A valid device user code is required.", { status: 400 });
  }

  const user = await requireBackofficeBrowserSession({ request, context, url });

  const deviceResponse = await callBetterAuth(
    request,
    context,
    `/device?user_code=${encodeURIComponent(userCode.data)}`,
  );
  if (!deviceResponse.ok) {
    throw new Response("This device authorization request is invalid or expired.", {
      status: 400,
    });
  }

  const deviceAuthorization = deviceAuthorizationSchema.safeParse(await deviceResponse.json());
  if (!deviceAuthorization.success) {
    throw new Response("This device authorization request is invalid or expired.", {
      status: 400,
    });
  }
  const client = await getAuthDurableObject(context).commands.getOAuthClientFacts({
    clientId: deviceAuthorization.data.client_id,
  });
  if (client === null || client.disabled) {
    throw new Response("The application asking to sign in is not available.", { status: 400 });
  }

  return {
    // Better Auth keeps an empty name for people who never gave one.
    account: { name: user.name.trim() || null, email: user.email },
    client: { name: client.name ?? client.clientId, firstParty: client.managedByBackoffice },
    userCode: userCode.data,
    scopes: deviceAuthorization.data.scope.split(/\s+/).filter(Boolean),
  };
}

export async function loader({ request, context, url }: Route.LoaderArgs) {
  return await loadBackofficeDeviceAuthorization(request, context, url);
}

export async function action({ request, context, url }: Route.ActionArgs) {
  const formData = await request.formData();
  const input = deviceActionInputSchema.safeParse(Object.fromEntries(formData));
  if (!input.success) {
    return data(
      {
        status: "error",
        message: "Choose whether to approve or deny this request.",
      } satisfies BackofficeDeviceActionData,
      { status: 400 },
    );
  }

  const authorization = await loadBackofficeDeviceAuthorization(request, context, url);
  const endpoint = input.data.intent === "approve" ? "/device/approve" : "/device/deny";
  const response = await callBetterAuth(request, context, endpoint, {
    method: "POST",
    body: JSON.stringify({ userCode: authorization.userCode }),
  });
  if (!response.ok) {
    const error = await response.json<{
      error_description?: string;
      message?: string;
    }>();
    return data(
      {
        status: "error",
        message: error?.error_description ?? error?.message ?? "Unable to update this request.",
      } satisfies BackofficeDeviceActionData,
      { status: response.status },
    );
  }

  // An approved application is listed among the authorized ones, where it can be revoked.
  if (input.data.intent === "approve") {
    return redirect(AUTHORIZED_APPLICATIONS_PATH, { headers: noStoreHeaders });
  }
  if (input.data.intent === "switch-account") {
    return { status: "switching-account" } satisfies BackofficeDeviceActionData;
  }
  return { status: "denied" } satisfies BackofficeDeviceActionData;
}

export function headers() {
  return noStoreHeaders;
}

export function meta() {
  return [
    { title: "Authorize device · Leyway" },
    { name: "description", content: "Approve an application signing in from another device." },
  ];
}

/**
 * What the requested scopes let the application do, most consequential first; an undescribed scope
 * keeps its name. Only the deployment's own client acts everywhere: any other acts only through an
 * app an organization installed.
 */
function describeDeviceScopes(
  scopes: readonly string[],
  firstParty: boolean,
): DeviceAuthorizationPermission[] {
  const descriptions = [
    [
      "backoffice",
      firstParty
        ? "Act as you in your workspace and every organization you belong to"
        : "Act as you in organizations that installed its app",
    ],
    ["offline_access", "Stay signed in until you revoke it"],
    ["openid", "See your name and email address"],
  ] as const;
  const known = descriptions.filter(([scope]) => scopes.includes(scope));
  const unknown = scopes.filter((scope) => !known.some(([described]) => described === scope));
  return [
    ...known.map(([scope, description]) => ({ scope, description })),
    ...unknown.map((scope) => ({ scope, description: null })),
  ];
}

export default function BackofficeDeviceAuthorization() {
  const authorization = useLoaderData<BackofficeDeviceLoaderData>();
  const actionData = useActionData<BackofficeDeviceActionData>();
  const navigation = useNavigation();

  const { email } = authorization.account;
  const { name } = authorization.client;

  if (actionData?.status === "denied") {
    return (
      <BackofficeStandaloneLayout
        headerEnd={
          <StandalonePageAccount email={email} signOut={<DeviceSignOut variant="ghost" />} />
        }
      >
        <DeviceAuthorizationOutcome
          tone="muted"
          icon="x"
          title="Sign-in denied"
          description={`${name} was not signed in and received no access. You can close this page.`}
          action={null}
        />
      </BackofficeStandaloneLayout>
    );
  }
  if (actionData?.status === "switching-account") {
    return (
      <BackofficeStandaloneLayout
        headerEnd={
          <StandalonePageAccount email={email} signOut={<DeviceSignOut variant="ghost" />} />
        }
      >
        <DeviceAuthorizationOutcome
          tone="muted"
          icon="log-out"
          title="Start the sign-in again"
          description={`Opening this request linked it to ${email}, so it was cancelled. Sign out, sign in with the account you want, then start the sign-in again on your device.`}
          action={<DeviceSignOut variant="accent" />}
        />
      </BackofficeStandaloneLayout>
    );
  }
  return (
    <BackofficeStandaloneLayout
      headerEnd={
        <StandalonePageAccount
          email={email}
          signOut={
            <Form method="post">
              <Button variant="ghost" type="submit" name="intent" value="switch-account">
                Use another account
              </Button>
            </Form>
          }
        />
      }
    >
      <DeviceAuthorizationReview
        account={authorization.account}
        clientName={name}
        userCode={authorization.userCode}
        permissions={describeDeviceScopes(authorization.scopes, authorization.client.firstParty)}
        error={actionData?.status === "error" ? actionData.message : null}
        decision={
          <Form method="post">
            <AuthorizationDecision
              approveLabel="Approve sign-in"
              pendingLabel="Updating…"
              pending={navigation.state !== "idle"}
            />
          </Form>
        }
        authorizedApplicationsHref={AUTHORIZED_APPLICATIONS_PATH}
      />
    </BackofficeStandaloneLayout>
  );
}

function DeviceSignOut({ variant }: { variant: "ghost" | "accent" }) {
  const { signOut, signingOut } = useBackofficeSignOut();
  return (
    <Button variant={variant} type="button" disabled={signingOut} onClick={signOut}>
      {signingOut ? "Signing out…" : "Sign out"}
    </Button>
  );
}

export function ErrorBoundary() {
  const error = useRouteError();
  return (
    <BackofficeStandaloneLayout
      headerEnd={
        <ButtonLink variant="ghost" to="/backoffice">
          Go to dashboard
        </ButtonLink>
      }
    >
      <DeviceAuthorizationOutcome
        tone="failed"
        icon="alert-triangle"
        title="This sign-in link no longer works"
        description={`${
          isRouteErrorResponse(error) && typeof error.data === "string"
            ? error.data
            : "This sign-in request could not be loaded."
        } Start the sign-in again on your device for a new code.`}
        action={null}
      />
    </BackofficeStandaloneLayout>
  );
}
