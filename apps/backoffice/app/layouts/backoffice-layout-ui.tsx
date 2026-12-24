import { backofficeScopeOrganization } from "@leyway/api/v0/shared/scope";
import { ButtonLink } from "@leyway/design-system/controls/button";
import { BackofficePageHeader } from "@leyway/design-system/layout/page-header";
import { usePostHog } from "@posthog/react/slim";
import { type ReactNode, useEffect } from "react";
import { Outlet, isRouteErrorResponse, useRouteError, useRouteLoaderData } from "react-router";

import { useSignedInAnalyticsConsent } from "@/analytics-consent";
import { BackofficeShell } from "@/components/backoffice/shell";
import { dashboardPath } from "@/routes/backoffice/dashboard/path";
import {
  getBackofficeOrganizationNotFound,
  getRouteErrorDebugDetails,
  getRouteErrorMessage,
} from "@/routes/backoffice/route-errors";
import { BACKOFFICE_LAYOUT_ROUTE_ID } from "@/routes/backoffice/route-ids";

import type { Route } from "./+types/backoffice-layout";

export default function BackofficeLayout({
  children,
  loaderData,
}: {
  children?: ReactNode;
  loaderData: Route.ComponentProps["loaderData"];
}) {
  const posthog = usePostHog();
  const {
    me,
    accessTokenExpiresAt,
    resolvedScope,
    administeredMember,
    automationReplicaSource,
    projectList,
    scopeProbe,
    sitesDomain,
  } = loaderData;

  useSignedInAnalyticsConsent(me.user.analyticsConsent);
  useEffect(
    function identifyAuthenticatedUser() {
      if (!posthog) {
        return;
      }

      posthog.identify(me.user.id, {
        email: me.user.email,
        name: me.user.name,
        role: me.user.role,
      });
    },
    [posthog, me.user.email, me.user.id, me.user.name, me.user.role],
  );

  return (
    <BackofficeShell
      me={me}
      resolvedScope={resolvedScope}
      administeredMember={administeredMember}
      accessTokenExpiresAt={accessTokenExpiresAt}
      automationReplicaSource={automationReplicaSource}
      projectList={projectList}
      scopeProbe={scopeProbe}
      sitesDomain={sitesDomain}
      isLoading={false}
    >
      {children ?? <Outlet context={{ me }} />}
    </BackofficeShell>
  );
}

export function ErrorBoundary() {
  const error = useRouteError();
  const layoutData = useRouteLoaderData<Route.ComponentProps["loaderData"]>(
    BACKOFFICE_LAYOUT_ROUTE_ID,
  );
  const isResponse = isRouteErrorResponse(error);
  const status = isResponse ? error.status : null;
  const organizationNotFound = getBackofficeOrganizationNotFound(error);
  const title = organizationNotFound
    ? "Organization not found"
    : status === 404
      ? "Page not found"
      : status
        ? "Request failed"
        : "Something went wrong";
  const description = getRouteErrorMessage(
    error,
    isResponse
      ? "The requested backoffice page could not be loaded."
      : "An unexpected error occurred while loading the backoffice.",
  );
  const debugDetails =
    import.meta.env.MODE === "development" ? getRouteErrorDebugDetails(error) : null;

  const currentOrganization = layoutData
    ? (backofficeScopeOrganization(layoutData.resolvedScope)?.organization ?? null)
    : null;
  const currentOrganizationPath = currentOrganization
    ? dashboardPath({ kind: "org", orgSlug: currentOrganization.slug })
    : null;

  return (
    <BackofficeShell
      me={layoutData?.me ?? null}
      resolvedScope={layoutData?.resolvedScope ?? null}
      administeredMember={layoutData?.administeredMember ?? null}
      accessTokenExpiresAt={layoutData?.accessTokenExpiresAt ?? null}
      automationReplicaSource={layoutData?.automationReplicaSource ?? null}
      projectList={layoutData?.projectList ?? null}
      scopeProbe={layoutData?.scopeProbe ?? null}
      sitesDomain={layoutData?.sitesDomain ?? null}
      isLoading={false}
    >
      <div className="space-y-space-150">
        <BackofficePageHeader
          breadcrumbs={[{ label: "Leyway", to: "/backoffice" }, { label: "Error" }]}
          eyebrow="Leyway"
          title={title}
          description={
            organizationNotFound
              ? organizationNotFound.organizationSlug
                ? `The organization slug '${organizationNotFound.organizationSlug}' does not match an organization you can access.`
                : "The requested organization does not match an organization you can access."
              : description
          }
          actions={
            organizationNotFound ? (
              <div className="flex flex-wrap gap-space-100">
                {currentOrganizationPath ? (
                  <ButtonLink to={currentOrganizationPath} variant="accent">
                    Open current organization
                  </ButtonLink>
                ) : null}
                <ButtonLink to="/backoffice/organizations" variant="secondary">
                  Choose organization
                </ButtonLink>
              </div>
            ) : (
              <ButtonLink to="/backoffice" variant="secondary">
                Back to terminal
              </ButtonLink>
            )
          }
        />
        <div className="border border-[color:var(--bo-border)] bg-[var(--bo-panel)] p-space-150 text-sm text-[var(--bo-muted)]">
          {status ? <p>Error code: {status}</p> : null}
          {debugDetails ? (
            <details className="mt-space-100" open>
              <summary className="cursor-pointer text-xs font-medium text-[var(--bo-muted)]">
                Error details
              </summary>
              <pre className="mt-space-100 max-h-[60vh] overflow-auto border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] p-space-100 text-xs whitespace-pre-wrap text-[var(--bo-fg)]">
                {debugDetails}
              </pre>
            </details>
          ) : null}
        </div>
      </div>
    </BackofficeShell>
  );
}
