import { InlineAlert } from "@leyway/design-system/feedback/inline-alert";
import { BackofficeSystemState } from "@leyway/design-system/feedback/system-state";
import { BackofficeTabHeader } from "@leyway/design-system/navigation/tab-header";
import { isRouteErrorResponse } from "react-router";

import { backofficePageBodyClassName } from "@/components/backoffice/page-body";
import type { SectionTab } from "@/components/backoffice/section-tabs";

import type { ActionNotice, OrganizationTab } from "./organization-utils";
import { getRouteErrorMessage, getBackofficeOrganizationNotFound } from "./route-errors";

/** The pages under an organization's tabs share this body, so each one starts where the others do. */
export const organizationPageBodyClassName = `${backofficePageBodyClassName} flex flex-col gap-space-150`;

export function Notice({ notice }: { notice: ActionNotice }) {
  if (!notice) {
    return null;
  }

  if (notice.type === "error") {
    return <InlineAlert>{notice.message}</InlineAlert>;
  }
  return (
    <p role="status" className="text-xs text-[var(--bo-live)]">
      {notice.message}
    </p>
  );
}

type OrganizationTabsInput = {
  orgSlug: string;
  activeTab: OrganizationTab | null;
  managed: boolean;
  /** Whether the organization manages clients, or the person may add its first. */
  showsClients: boolean;
};

/**
 * An organization's settings tabs, which the sidebar also lists. Better Auth lets only an
 * organization's own members invite to it, so someone who acts in it through the organization that
 * manages it has no invites to manage. Clients are listed only by an organization that manages
 * some, or on their own page when opened directly.
 */
export function organizationTabs({
  orgSlug,
  activeTab,
  managed,
  showsClients,
}: OrganizationTabsInput): SectionTab[] {
  const basePath = `/backoffice/organizations/${encodeURIComponent(orgSlug)}`;
  const tabs = [
    { id: "overview" as const, label: "Overview", to: basePath },
    { id: "members" as const, label: "Members", to: `${basePath}/members` },
    { id: "invites" as const, label: "Invites", to: `${basePath}/invites` },
    { id: "clients" as const, label: "Clients", to: `${basePath}/clients` },
    { id: "billing" as const, label: "Billing", to: `${basePath}/billing` },
  ];
  return tabs
    .filter((tab) => !managed || tab.id !== "invites")
    .filter((tab) => showsClients || activeTab === "clients" || tab.id !== "clients")
    .map((tab) => ({ ...tab, active: tab.id === activeTab }));
}

/** The tab an organization's settings page sits in, from its path. */
export function organizationTabFromPath(pathname: string): OrganizationTab {
  const segments = pathname.split("/").filter(Boolean);
  for (const tab of ["members", "invites", "clients", "billing"] as const) {
    if (segments.includes(tab)) {
      return tab;
    }
  }
  return "overview";
}

export function OrganizationTabs(input: OrganizationTabsInput) {
  return (
    <BackofficeTabHeader
      trail={[]}
      items={organizationTabs(input).map((tab) => ({ ...tab, icon: null }))}
      ariaLabel="Organization management tabs"
      trailing={null}
      options={null}
    />
  );
}

export function OrganizationErrorBoundary({
  error,
  params,
}: {
  error: unknown;
  params: { orgSlug?: string };
}) {
  let statusCode = 500;
  let statusText = "Error";

  if (isRouteErrorResponse(error)) {
    statusCode = error.status;
    statusText = error.statusText || "Error";
  }

  let message = getRouteErrorMessage(error, "An unexpected error occurred.");
  if (statusCode === 404 && params.orgSlug && getBackofficeOrganizationNotFound(error)) {
    message = `Organization '${params.orgSlug}' could not be found.`;
  }

  return (
    <div className="flex flex-1 flex-col">
      <h1 className="sr-only">Organization unavailable</h1>
      {/* Without the loader's data, the error does not say how the user reaches the organization. */}
      {params.orgSlug ? (
        <OrganizationTabs
          orgSlug={params.orgSlug}
          activeTab={null}
          managed={false}
          showsClients={false}
        />
      ) : null}
      <div className={organizationPageBodyClassName}>
        <BackofficeSystemState
          tone="error"
          label={`${statusCode} · ${statusText}`}
          title={message}
        />
      </div>
    </div>
  );
}
