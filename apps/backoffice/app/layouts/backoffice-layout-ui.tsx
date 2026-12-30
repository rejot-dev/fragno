import { backofficeScopeOrganization } from "@leyway/api/v0/shared/scope";
import { Button, ButtonLink } from "@leyway/design-system/controls/button";
import { ErrorPage } from "@leyway/design-system/feedback/error-page";
import { Icon } from "@leyway/design-system/icon";
import { BackofficeTabHeader } from "@leyway/design-system/navigation/tab-header";
import { usePostHog } from "@posthog/react/slim";
import { type ReactNode, useEffect } from "react";
import { Outlet, isRouteErrorResponse, useRouteError, useRouteLoaderData } from "react-router";

import { useSignedInAnalyticsConsent } from "@/analytics-consent";
import { backofficePageBodyClassName } from "@/components/backoffice/page-body";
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
    onboardingGuide,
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
      onboardingGuide={onboardingGuide}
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
      ? "The page could not be loaded. Try again, or start again from the dashboard."
      : "Something unexpected stopped the page from loading. Try again, or start again from the dashboard.",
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
      onboardingGuide={layoutData?.onboardingGuide ?? null}
      accessTokenExpiresAt={layoutData?.accessTokenExpiresAt ?? null}
      automationReplicaSource={layoutData?.automationReplicaSource ?? null}
      projectList={layoutData?.projectList ?? null}
      scopeProbe={layoutData?.scopeProbe ?? null}
      sitesDomain={layoutData?.sitesDomain ?? null}
      isLoading={false}
    >
      <BackofficeTabHeader
        trail={[]}
        items={[
          {
            id: "error",
            label: status === 404 || organizationNotFound ? "Not found" : "Error",
            icon: null,
            siblings: null,
          },
        ]}
        ariaLabel="Breadcrumb"
        trailing={null}
        options={null}
      />
      <div className={backofficePageBodyClassName}>
        <ErrorPage
          tone={status === 404 || organizationNotFound ? "missing" : "failed"}
          code={status === null ? null : String(status)}
          title={title}
          description={
            organizationNotFound
              ? organizationNotFound.organizationSlug
                ? `No organization you can open is called '${organizationNotFound.organizationSlug}'.`
                : "This organization is not one you can open."
              : description
          }
          actions={
            organizationNotFound ? (
              <>
                {currentOrganizationPath ? (
                  <ButtonLink to={currentOrganizationPath} variant="accent">
                    <Icon name="arrow-right" className="size-4" />
                    Open current organization
                  </ButtonLink>
                ) : null}
                <ButtonLink to="/backoffice/organizations" variant="secondary">
                  <Icon name="users" className="size-4" />
                  Choose organization
                </ButtonLink>
              </>
            ) : (
              <>
                {status === 404 ? null : (
                  <Button
                    variant="accent"
                    onClick={() => {
                      window.location.reload();
                    }}
                  >
                    <Icon name="refresh-cw" className="size-4" />
                    Try again
                  </Button>
                )}
                <ButtonLink to="/backoffice" variant="secondary">
                  <Icon name="grid" className="size-4" />
                  Go to the dashboard
                </ButtonLink>
              </>
            )
          }
          // A missing page's details only repeat its status.
          details={status === 404 || organizationNotFound ? null : debugDetails}
        />
      </div>
    </BackofficeShell>
  );
}
