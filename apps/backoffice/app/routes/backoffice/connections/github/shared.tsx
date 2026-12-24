import type { Dispatch, SetStateAction } from "react";
import { isRouteErrorResponse } from "react-router";

import { RouteErrorPage } from "@/components/backoffice/route-error-page";

import { AutomationSubpageTabs } from "../../automations/shared";
import { getRouteErrorMessage, getBackofficeOrganizationNotFound } from "../../route-errors";

export type GitHubAdminConfigState = {
  configured: boolean;
  missing: string[];
  error: string | null;
  app?: {
    appId: string;
    appSlug: string;
    privateKeySource: "env" | "file";
    webhookSecretPreview: string;
    webhookUrl: string;
    installUrl: string;
    docsUrl: string;
  };
};

export type GitHubLayoutContext = {
  origin: string;
  basePath: string;
  integrationsPath: string;
  configState: GitHubAdminConfigState | null;
  configLoading: boolean;
  configError: string | null;
  setConfigState: Dispatch<SetStateAction<GitHubAdminConfigState | null>>;
  setConfigError: Dispatch<SetStateAction<string | null>>;
};

export type GitHubTab = "repositories" | "configuration";

export function GitHubTabs({
  basePath,
  activeTab,
  repositoriesEnabled,
}: {
  basePath: string;
  activeTab: GitHubTab;
  repositoriesEnabled: boolean;
}) {
  const tabs = [
    {
      id: "repositories" as const,
      label: "Repositories",
      to: `${basePath}/repositories`,
      disabled: !repositoriesEnabled,
    },
    {
      id: "configuration" as const,
      label: "Configuration",
      to: `${basePath}/configuration`,
      disabled: false,
    },
  ];

  return (
    <AutomationSubpageTabs
      tabs={tabs}
      activeTab={activeTab}
      ariaLabel="GitHub integration sections"
    />
  );
}

export function GitHubErrorBoundary({
  error,
}: {
  error: unknown;
  params: { scopeKind?: string; scopeId?: string };
}) {
  let statusCode = 500;
  let message = "An unexpected error occurred.";

  if (isRouteErrorResponse(error)) {
    statusCode = error.status;
  }

  message = getRouteErrorMessage(error, message);

  if (statusCode === 404 && getBackofficeOrganizationNotFound(error)) {
    message = "Organization for this scope could not be found.";
  }

  return (
    <RouteErrorPage title="GitHub integration unavailable" description={message} error={error} />
  );
}
