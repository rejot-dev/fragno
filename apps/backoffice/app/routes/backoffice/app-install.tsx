import "@fragno-private/design-system/components.css";

import type {
  AppActionsDeclaration,
  AppInstallationResourceScope,
} from "@fragno-dev/backoffice-api/v0/apps";
import { Button } from "@fragno-private/design-system/controls/button";
import { AuthorizationScreen } from "@fragno-private/design-system/layout/authorization-screen";
import { useState } from "react";
import {
  Form,
  data,
  isRouteErrorResponse,
  redirect,
  useNavigation,
  useRouteError,
  useSubmit,
} from "react-router";

import { requireBackofficeBrowserSession } from "@/fragno/auth/browser-session.server";

import type { Route } from "./+types/app-install";
import {
  decideAppInstallation,
  describeAppPermissions,
  loadAppInstallChoices,
  requireOnboardedAppUser,
  resolveAppInstallRequest,
} from "./app-install.server";

const noStoreHeaders = { "cache-control": "no-store", "referrer-policy": "no-referrer" };

async function requireInstallRequest(context: Route.LoaderArgs["context"], url: URL) {
  try {
    return await resolveAppInstallRequest(context, url);
  } catch (error) {
    if (error instanceof Error && error.name === "AppInstallRequestError") {
      throw new Response(error.message, { status: 400 });
    }
    throw error;
  }
}

export async function loader({ request, context, url }: Route.LoaderArgs) {
  const user = await requireBackofficeBrowserSession({ request, context, url });
  const installRequest = await requireInstallRequest(context, url);
  const me = await requireOnboardedAppUser(context, url, user.id);
  const choices = await loadAppInstallChoices(context, {
    me,
    appId: installRequest.app.id,
    selectedOwner: url.searchParams.get("owner"),
  });
  return data(
    {
      userEmail: user.email,
      clientName: installRequest.client.name,
      requestedPermissions: describeAppPermissions(installRequest.app.requestedPermissions),
      requestsMemberReach: installRequest.app.requestedMemberReach.kind === "consenting",
      actions: installRequest.app.actions,
      actionsRevision: installRequest.app.actionsRevision,
      firstParty: installRequest.app.trust.kind === "first-party",
      returnOrigin: new URL(installRequest.redirectUri).origin,
      appRequest: {
        client_id: installRequest.client.clientId,
        redirect_uri: installRequest.redirectUri,
        state: installRequest.state,
      },
      ...choices,
    },
    { headers: noStoreHeaders },
  );
}

export async function action({ request, context, url }: Route.ActionArgs) {
  const user = await requireBackofficeBrowserSession({ request, context, url });
  const installRequest = await requireInstallRequest(context, url);
  const result = await decideAppInstallation(context, {
    me: await requireOnboardedAppUser(context, url, user.id),
    request: installRequest,
    formData: await request.formData(),
  });
  if (result.status === "invalid") {
    return data({ message: result.message }, { status: 400, headers: noStoreHeaders });
  }
  return redirect(result.location, { headers: noStoreHeaders });
}

export function headers() {
  return noStoreHeaders;
}

export function meta() {
  return [{ title: "Install application · Leyway" }];
}

export default function BackofficeAppInstall({
  loaderData: install,
  actionData,
}: Pick<Route.ComponentProps, "loaderData" | "actionData">) {
  const navigation = useNavigation();
  const submit = useSubmit();
  const pending = navigation.state !== "idle";
  const current = install.installation;
  const personal = install.selectedOwner.kind === "user";
  const grantedByDefault = (permission: string) =>
    current
      ? current.grantedPermissions.some(
          ({ namespace, permission: name }) => `${namespace}.${name}` === permission,
        )
      : true;

  return (
    <AuthorizationScreen
      title={`Install ${install.clientName}`}
      description={`${install.clientName} is asking to be installed for you or one of your organizations.`}
      eyebrow="Leyway apps"
    >
      <div className="space-y-space-150">
        <p className="text-sm text-[var(--bo-muted)]">
          Signed in as <strong className="text-[var(--bo-fg)]">{install.userEmail}</strong>
        </p>
        {/* Native controls keep this consent screen usable without JavaScript, where the
            design-system pickers cannot be operated. */}
        <Form method="get" className="space-y-space-100">
          {/* Keep the app's request while switching where to install. */}
          {Object.entries(install.appRequest).map(([name, value]) => (
            <input key={name} type="hidden" name={name} value={value} />
          ))}
          <label className="block space-y-space-100 text-sm">
            <span className="font-semibold">Install for</span>
            <select
              name="owner"
              defaultValue={install.selectedOwner.value}
              className="bo-input min-h-11 w-full px-space-100 py-space-100 text-sm"
              onChange={(event) => {
                void submit(event.currentTarget.form);
              }}
            >
              {install.owners.map((owner) => (
                <option key={owner.value} value={owner.value}>
                  {owner.label}
                </option>
              ))}
            </select>
          </label>
          <noscript>
            <Button type="submit" variant="secondary">
              Switch
            </Button>
          </noscript>
        </Form>
        {current?.externalAccount ? (
          <p className="text-sm text-[var(--bo-muted)]">
            Already installed and linked to{" "}
            <strong className="text-[var(--bo-fg)]">{current.externalAccount.label}</strong>. To
            link a different account, uninstall the app first.
          </p>
        ) : null}
        <Form method="post" className="space-y-space-150" key={install.selectedOwner.value}>
          <input type="hidden" name="owner" value={install.selectedOwner.value} />
          <input type="hidden" name="actionsRevision" value={install.actionsRevision} />
          {install.firstParty ? (
            <>
              <input type="hidden" name="resources" value="owner" />
              <p className="text-sm leading-6 text-pretty text-[var(--bo-muted)]">
                {install.clientName} is part of Leyway, so it gets everything it asks for in{" "}
                {personal ? "your personal workspace" : "this organization"}, without a review.
              </p>
            </>
          ) : (
            <fieldset className="space-y-space-100 border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] p-space-150">
              <legend className="px-space-050 text-[11px] tracking-[0.22em] text-[var(--bo-muted-2)] uppercase">
                Permissions
              </legend>
              {install.requestedPermissions.length === 0 ? (
                <p className="text-sm text-[var(--bo-muted)]">This app requests no permissions.</p>
              ) : (
                install.requestedPermissions.map(({ permission, operations }) => (
                  <div key={permission} className="space-y-space-050">
                    <label className="flex items-center gap-space-100 text-sm">
                      <input
                        type="checkbox"
                        name="permission"
                        value={permission}
                        defaultChecked={grantedByDefault(permission)}
                      />
                      <span className="font-mono">{permission}</span>
                    </label>
                    {operations.length === 0 ? (
                      <p className="pl-space-200 text-xs text-[var(--bo-muted)]">
                        No API operation uses this permission yet.
                      </p>
                    ) : (
                      <ul className="list-disc space-y-space-025 pl-space-400 text-xs leading-5 text-[var(--bo-muted)]">
                        {operations.map((operation) => (
                          <li key={operation}>{operation}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))
              )}
            </fieldset>
          )}
          <ActionsSummary
            actions={install.actions}
            pendingApproval={
              current !== null && current.approvedActionsRevision !== install.actionsRevision
            }
            personal={personal}
          />
          {install.firstParty ? null : (
            <ResourceFields
              projects={install.projects}
              current={current?.resourceScope ?? null}
              personal={personal}
            />
          )}
          {install.requestsMemberReach && !personal ? (
            <MemberReachField
              appName={install.clientName}
              firstParty={install.firstParty}
              current={current ? current.memberReach.kind === "consenting" : false}
            />
          ) : null}
          <p className="text-sm leading-6 text-pretty text-[var(--bo-muted)]">
            {personal
              ? `${install.clientName} can then act for you within the access above: as itself, and on your behalf when you authorize it.`
              : `${install.clientName} can then act in this organization within the access above: as itself, and on behalf of members who authorize it, limited to what those members may do.`}{" "}
            You can change or remove this installation at any time.
          </p>
          <dl className="text-xs text-[var(--bo-muted)]">
            <dt>Returns to</dt>
            <dd className="mt-space-050 break-all">{install.returnOrigin}</dd>
          </dl>
          {actionData ? (
            <p role="alert" className="text-sm text-[var(--bo-failed)]">
              {actionData.message}
            </p>
          ) : null}
          <div className="flex flex-col gap-space-100 sm:flex-row">
            <Button variant="accent" type="submit" name="intent" value="install" disabled={pending}>
              {pending ? "Installing…" : current ? "Update installation" : "Install"}
            </Button>
            <Button
              variant="secondary"
              type="submit"
              name="intent"
              value="cancel"
              formNoValidate
              disabled={pending}
            >
              Cancel
            </Button>
          </div>
        </Form>
      </div>
    </AuthorizationScreen>
  );
}

/**
 * Members' personal workspaces are an escalation the installer chooses explicitly; each member
 * still decides for their own.
 */
function MemberReachField({
  appName,
  firstParty,
  current,
}: {
  appName: string;
  firstParty: boolean;
  current: boolean;
}) {
  const explanation = `${appName} can then ask members to let it into their personal workspaces, where it may do what it may do here, only when acting for that member. Each member decides for themselves.`;
  return (
    <fieldset className="space-y-space-100 border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] p-space-150">
      <legend className="px-space-050 text-[11px] tracking-[0.22em] text-[var(--bo-muted-2)] uppercase">
        Members' personal workspaces
      </legend>
      {firstParty ? (
        <p className="text-sm leading-6 text-pretty text-[var(--bo-muted)]">{explanation}</p>
      ) : (
        <label className="flex items-start gap-space-100 text-sm">
          <input
            type="checkbox"
            name="memberReach"
            defaultChecked={current}
            className="mt-space-050"
          />
          <span className="leading-6 text-pretty">{explanation}</span>
        </label>
      )}
    </fieldset>
  );
}

/** Actions are approved as a whole: the app serves them, so there is nothing to select. */
function ActionsSummary({
  actions,
  pendingApproval,
  personal,
}: {
  actions: AppActionsDeclaration;
  pendingApproval: boolean;
  personal: boolean;
}) {
  if (actions.kind === "none") {
    return null;
  }
  return (
    <fieldset className="space-y-space-100 border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] p-space-150">
      <legend className="px-space-050 text-[11px] tracking-[0.22em] text-[var(--bo-muted-2)] uppercase">
        Actions
      </legend>
      <p className="text-sm text-[var(--bo-muted)]">
        {personal ? "You and your agents" : "Members and agents in this organization"} can call
        these actions, which run on{" "}
        <span className="break-all">{new URL(actions.endpointUrl).origin}</span>.
        {actions.changeApproval === "automatic"
          ? " Changes to them apply without approving them again."
          : " Changes to them need your approval before they run."}
      </p>
      {pendingApproval ? (
        <p className="text-sm text-[var(--bo-fg)]">
          These actions changed since this installation was approved.
        </p>
      ) : null}
      <ul className="space-y-space-050 text-sm">
        {actions.actions.map((action) => (
          <li key={action.id}>
            <span className="font-semibold">{action.label}</span>{" "}
            <span className="font-mono text-xs text-[var(--bo-muted)]">{action.id}</span>
            <p className="text-xs leading-5 text-[var(--bo-muted)]">{action.description}</p>
          </li>
        ))}
      </ul>
    </fieldset>
  );
}

/** Keyed by owner through its form, so switching owners resets the selection. */
function ResourceFields({
  projects,
  current,
  personal,
}: {
  projects: { id: string; name: string }[];
  current: AppInstallationResourceScope | null;
  personal: boolean;
}) {
  const [resources, setResources] = useState<AppInstallationResourceScope["kind"]>(
    current?.kind ?? "owner",
  );
  return (
    <fieldset className="space-y-space-100 border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] p-space-150">
      <legend className="px-space-050 text-[11px] tracking-[0.22em] text-[var(--bo-muted-2)] uppercase">
        Access to
      </legend>
      <label className="flex items-center gap-space-100 text-sm">
        <input
          type="radio"
          name="resources"
          value="owner"
          checked={resources === "owner"}
          onChange={() => {
            setResources("owner");
          }}
        />
        {personal ? "Your whole personal workspace" : "The whole organization"}
      </label>
      <label className="flex items-center gap-space-100 text-sm">
        <input
          type="radio"
          name="resources"
          value="projects"
          checked={resources === "projects"}
          disabled={projects.length === 0}
          onChange={() => {
            setResources("projects");
          }}
        />
        Selected projects
      </label>
      {resources === "projects" ? (
        <div className="space-y-space-050 pl-space-200">
          {projects.map((project) => (
            <label key={project.id} className="flex items-center gap-space-100 text-sm">
              <input
                type="checkbox"
                name="projectId"
                value={project.id}
                defaultChecked={
                  current?.kind === "projects" && current.projectIds.includes(project.id)
                }
              />
              {project.name}
            </label>
          ))}
        </div>
      ) : null}
    </fieldset>
  );
}

export function ErrorBoundary() {
  const error = useRouteError();
  return (
    <AuthorizationScreen
      title="Installation unavailable"
      description="Return to the application and start the installation again."
      eyebrow="Leyway apps"
    >
      <p role="alert" className="text-sm text-[var(--bo-failed)]">
        {isRouteErrorResponse(error) && typeof error.data === "string"
          ? error.data
          : "This installation request could not be loaded."}
      </p>
    </AuthorizationScreen>
  );
}
