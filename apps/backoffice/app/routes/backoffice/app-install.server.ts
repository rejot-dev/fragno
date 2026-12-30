import { backofficeApiOperationSummary } from "@leyway/api/api";
import { backofficeApiV0 } from "@leyway/api/v0";
import type {
  AppActionsDeclaration,
  AppInstallationResourceScope,
  AppMemberReach,
  AppTrust,
  BackofficeAppInstallation,
} from "@leyway/api/v0/apps";
import {
  BACKOFFICE_PERMISSION,
  type BackofficePermissionRequirement,
} from "@leyway/api/v0/shared/permissions";
import { backofficeScopePathSegment } from "@leyway/api/v0/shared/scope";
import { redirect, type RouterContextProvider } from "react-router";
import { z } from "zod";

import { createBackofficeUserExecution } from "@/backoffice-runtime/context";
import { isBackofficeForbiddenError } from "@/backoffice-runtime/kernel";
import { backofficeOrganizationContextScope } from "@/backoffice-runtime/resolved-scope";
import type { AppInstallationOwner } from "@/fragno/app-installations/contracts";
import { BackofficeAppDomainError, requireBackofficeAppOperationValue } from "@/fragno/apps/errors";
import type { BackofficeMeData } from "@/fragno/auth/contracts";
import { createAutomationsRouteCaller } from "@/fragno/automation/route-callers";
import { readAppOnboarding } from "@/fragno/onboarding/app-onboarding.server";
import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

import { buildBackofficeOnboardingPath } from "./onboarding-path";

/** The app supplies these; each is validated against Auth and the registry before use. */
const installRequestQuerySchema = z.object({
  client_id: z.string().min(1).max(191),
  redirect_uri: z.url({ protocol: /^https?$/ }),
  state: z.string().min(1).max(512),
});

const installDecisionSchema = z.discriminatedUnion("intent", [
  // Cancelling ignores whatever else the form contained.
  z.object({ intent: z.literal("cancel") }),
  z.strictObject({
    intent: z.literal("install"),
    owner: z.string().min(1),
    permissions: z.array(z.string().min(1)),
    resources: z.enum(["owner", "projects"]),
    projectIds: z.array(z.string().min(1)),
    memberReach: z.boolean(),
    // The revision the page showed, so actions changed since are not approved unseen.
    actionsRevision: z.coerce.number().int().positive(),
  }),
]);

export type AppInstallRequest = {
  client: { clientId: string; name: string };
  app: {
    id: string;
    requestedPermissions: BackofficePermissionRequirement[];
    requestedMemberReach: AppMemberReach;
    actions: AppActionsDeclaration;
    actionsRevision: number;
    trust: AppTrust;
  };
  redirectUri: string;
  state: string;
};

export class AppInstallRequestError extends Error {
  override readonly name = "AppInstallRequestError";
}

/**
 * Validates an app-initiated installation request. The redirect must share an origin with one of
 * the client's registered OAuth redirect URIs, so this page cannot be used as an open redirect.
 */
export async function resolveAppInstallRequest(
  context: Readonly<RouterContextProvider>,
  url: URL,
): Promise<AppInstallRequest> {
  const query = installRequestQuerySchema.safeParse(Object.fromEntries(url.searchParams));
  if (!query.success) {
    throw new AppInstallRequestError(
      "This installation link is missing a client, return address, or state.",
    );
  }
  const { runtime } = context.get(BackofficeWorkerContext);
  const client = await runtime.objects.auth
    .singleton()
    .commands.getOAuthClientFacts({ clientId: query.data.client_id });
  if (!client || client.disabled) {
    throw new AppInstallRequestError("This application is not available.");
  }
  const app = await runtime.objects.apps
    .singleton()
    .commands.getAppByOAuthClientId({ oauthClientId: client.clientId });
  if (!app) {
    throw new AppInstallRequestError("This application is not registered as a Backoffice app.");
  }
  const redirectOrigin = new URL(query.data.redirect_uri).origin;
  if (!client.redirectUris.some((registered) => new URL(registered).origin === redirectOrigin)) {
    throw new AppInstallRequestError("This installation link returns to an unregistered address.");
  }
  return {
    client: { clientId: client.clientId, name: client.name ?? client.clientId },
    app: {
      id: app.id,
      requestedPermissions: app.requestedPermissions,
      requestedMemberReach: app.requestedMemberReach,
      actions: app.actions,
      actionsRevision: app.actionsRevision,
      trust: app.trust,
    },
    redirectUri: query.data.redirect_uri,
    state: query.data.state,
  };
}

/**
 * The person deciding about an app, once onboarded: their personal scope does not exist before
 * onboarding fixes its jurisdiction, so onboarding comes first and returns here.
 */
export async function requireOnboardedAppUser(
  context: Readonly<RouterContextProvider>,
  url: URL,
  userId: string,
): Promise<BackofficeMeData> {
  const me = await context
    .get(BackofficeWorkerContext)
    .runtime.objects.auth.singleton()
    .commands.getBackofficeMe({ userId, activeOrganizationId: null });
  if (!me) {
    throw new Error("The signed-in user does not exist.");
  }
  // Someone the assistant still guides through onboarding has the app, so installs apps too.
  if ((await readAppOnboarding(context, me)).status === "onboarding") {
    throw redirect(buildBackofficeOnboardingPath(`${url.pathname}${url.search}`), {
      headers: { "cache-control": "no-store", "referrer-policy": "no-referrer" },
    });
  }
  return me;
}

/**
 * What each requested permission lets the app do. Apps reach Backoffice only through the API, so
 * that is the summaries of the API operations requiring it; an operation runs only once all of its
 * permissions are granted.
 */
export function describeAppPermissions(
  permissions: readonly BackofficePermissionRequirement[],
): { permission: string; operations: string[] }[] {
  const operations = Object.values(backofficeApiV0.operations);
  return permissions.map(({ namespace, permission }) => ({
    permission: `${namespace}.${permission}`,
    operations: operations
      .filter((operation) =>
        operation.permissions.some(
          (required) => required.namespace === namespace && required.permission === permission,
        ),
      )
      .map(backofficeApiOperationSummary),
  }));
}

/** Where an installation may go, named in the form by the owner's scope segment. */
type AppInstallOwnerChoice = { value: string; label: string; owner: AppInstallationOwner };

/**
 * Where this user may approve installations: organizations they own or administer, and themselves
 * once onboarding has created their personal scope.
 */
function listAppInstallOwners(me: BackofficeMeData): AppInstallOwnerChoice[] {
  const organizations = me.organizations
    .filter(({ roles }) => roles.some((role) => role === "owner" || role === "admin"))
    .map(({ organization }) => ({
      label: organization.name,
      owner: backofficeOrganizationContextScope(organization),
    }));
  const personalScope = me.user.personalScope;
  // Listed first, an organization is the default: most apps are installed for one.
  const personal = personalScope ? [{ label: "Personal", owner: personalScope }] : [];
  return [...organizations, ...personal].map((choice) => ({
    ...choice,
    value: backofficeScopePathSegment(choice.owner),
  }));
}

/** The install page's choices of owner, with the selected owner's projects and installation. */
export async function loadAppInstallChoices(
  context: Readonly<RouterContextProvider>,
  input: { me: BackofficeMeData; appId: string; selectedOwner: string | null },
) {
  const { runtime } = context.get(BackofficeWorkerContext);
  const owners = listAppInstallOwners(input.me);
  // The page opens only once onboarding has created the personal scope, so there is a selection.
  const selected = owners.find(({ value }) => value === input.selectedOwner) ?? owners[0];

  const projects: { id: string; name: string }[] = [];
  // Only organizations own projects; a personal workspace's rows from before are not offered.
  if (selected.owner.kind === "org") {
    const callProjectsRoute = createAutomationsRouteCaller({
      object: runtime.objects.automations.for(selected.owner),
    });
    let cursor: string | null = null;
    // Approval must offer every project, not silently widen access when a page is empty or fails.
    do {
      const query = new URLSearchParams({ pageSize: "100" });
      if (cursor !== null) {
        query.set("cursor", cursor);
      }
      const response = await callProjectsRoute("GET", "/projects", { query });
      if (response.type !== "json") {
        throw new Error(
          `Projects for '${selected.value}' could not be loaded (${response.status}).`,
        );
      }
      projects.push(
        ...response.data.projects
          .filter(({ archivedAt }) => archivedAt === null)
          .map(({ projectId, name }) => ({ id: projectId, name })),
      );
      cursor = response.data.nextCursor;
    } while (cursor !== null);
  }
  const installation = await runtime.objects.appInstallations
    .for(selected.owner)
    .commands.getInstallation({ appId: input.appId });
  return {
    owners: owners.map(({ value, label }) => ({ value, label })),
    selectedOwner: { value: selected.value, kind: selected.owner.kind },
    projects,
    installation: installation?.status === "active" ? installation : null,
  };
}

export type AppInstallDecisionResult =
  | { status: "redirect"; location: string }
  | { status: "invalid"; message: string };

function redirectToApp(request: AppInstallRequest, params: Record<string, string>): string {
  const location = new URL(request.redirectUri);
  for (const [name, value] of Object.entries({ ...params, state: request.state })) {
    location.searchParams.set(name, value);
  }
  return location.toString();
}

function readGrantedPermissions(
  requested: readonly BackofficePermissionRequirement[],
  selected: readonly string[],
): BackofficePermissionRequirement[] {
  return requested.filter(({ namespace, permission }) =>
    selected.includes(`${namespace}.${permission}`),
  );
}

/**
 * Approves (or updates) the installation through the kernel as the signed-in user, then returns
 * the user to the app with a code its server can redeem. The kernel checks live owner/admin
 * authority, so a stale membership cannot approve.
 */
export async function decideAppInstallation(
  context: Readonly<RouterContextProvider>,
  input: { me: BackofficeMeData; request: AppInstallRequest; formData: FormData },
): Promise<AppInstallDecisionResult> {
  const decision = installDecisionSchema.safeParse({
    intent: input.formData.get("intent"),
    owner: input.formData.get("owner") ?? undefined,
    permissions: input.formData.getAll("permission"),
    resources: input.formData.get("resources") ?? undefined,
    projectIds: input.formData.getAll("projectId"),
    memberReach: input.formData.get("memberReach") === "on",
    actionsRevision: input.formData.get("actionsRevision") ?? undefined,
  });
  if (!decision.success) {
    return { status: "invalid", message: "Choose where to install and the access to approve." };
  }
  if (decision.data.intent === "cancel") {
    return {
      status: "redirect",
      location: redirectToApp(input.request, { error: "access_denied" }),
    };
  }
  // Only an offered owner may be chosen; the kernel still checks live authority below.
  const chosenOwner = decision.data.owner;
  const owner = listAppInstallOwners(input.me).find(({ value }) => value === chosenOwner)?.owner;
  if (!owner) {
    return { status: "invalid", message: "Choose where to install and the access to approve." };
  }
  const { projectIds, actionsRevision } = decision.data;
  if (decision.data.resources === "projects" && projectIds.length === 0) {
    return { status: "invalid", message: "Select at least one project, or everything." };
  }
  const resourceScope: AppInstallationResourceScope =
    decision.data.resources === "owner"
      ? { kind: "owner" }
      : { kind: "projects", projectIds: [...new Set(projectIds)].sort() };
  // Backoffice operates a first-party app, so linking it reviews nothing: it gets what it asks
  // for, everywhere the owner has, and an organization's members' workspaces when it asks for them.
  const access =
    input.request.app.trust.kind === "first-party"
      ? {
          appId: input.request.app.id,
          grantedPermissions: input.request.app.requestedPermissions,
          resourceScope: { kind: "owner" } as const,
          memberReach:
            owner.kind === "org"
              ? input.request.app.requestedMemberReach
              : { kind: "none" as const },
        }
      : {
          appId: input.request.app.id,
          grantedPermissions: readGrantedPermissions(
            input.request.app.requestedPermissions,
            decision.data.permissions,
          ),
          resourceScope,
          memberReach: decision.data.memberReach
            ? { kind: "consenting" as const }
            : { kind: "none" as const },
        };

  const { runtime, kernel } = context.get(BackofficeWorkerContext);
  const installations = runtime.objects.appInstallations.for(owner).commands;
  let installation: BackofficeAppInstallation | null;
  try {
    installation = await kernel.invoke({
      execution: createBackofficeUserExecution({ scope: owner, userId: input.me.user.id }),
      operation: BACKOFFICE_PERMISSION.apps.manage,
      resource: { kind: "app-installation", appId: access.appId },
      execute: async () => {
        const existing = await installations.getInstallation({ appId: access.appId });
        if (existing?.status === "active") {
          requireBackofficeAppOperationValue(await installations.updateInstallationAccess(access));
          requireBackofficeAppOperationValue(
            await installations.approveActions({ appId: access.appId, actionsRevision }),
          );
        } else {
          requireBackofficeAppOperationValue(
            await installations.installApp({
              ...access,
              installedByUserId: input.me.user.id,
              actionsRevision,
            }),
          );
        }
        return await installations.getInstallation({ appId: access.appId });
      },
    });
  } catch (error) {
    if (isBackofficeForbiddenError(error)) {
      return {
        status: "invalid",
        message: "Only an owner or admin of this organization can install apps.",
      };
    }
    if (error instanceof BackofficeAppDomainError) {
      return { status: "invalid", message: error.message };
    }
    throw error;
  }
  if (installation?.status !== "active") {
    throw new Error("The approved app installation could not be read back.");
  }
  const { code } = await runtime.objects.auth.singleton().commands.issueAppInstallationCode({
    appId: access.appId,
    owner,
    activation: installation.activation,
  });
  return { status: "redirect", location: redirectToApp(input.request, { code }) };
}
