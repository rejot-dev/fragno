import type { BackofficeContextScope } from "@leyway/api/v0/shared/scope";
import type { Dispatch, SetStateAction } from "react";
import { isRouteErrorResponse } from "react-router";

import { RouteErrorPage } from "@/components/backoffice/route-error-page";
import type { BackofficeMeData } from "@/fragno/auth/contracts";

import { AutomationSubpageTabs } from "../../automations/shared";
import { getRouteErrorMessage, getBackofficeOrganizationNotFound } from "../../route-errors";

type BackofficeOrganization = BackofficeMeData["organizations"][number]["organization"];

export type ResendConfigState = {
  configured: boolean;
  config?: {
    defaultFrom?: string | null;
    defaultReplyTo?: string[] | null;
    webhookBaseUrl?: string | null;
    webhookId?: string | null;
    apiKeyPreview?: string;
    webhookSecretPreview?: string;
    createdAt?: string;
    updatedAt?: string;
  };
  webhook?: {
    ok: boolean;
    message: string;
  };
};

export type ResendLayoutContext = {
  origin: string;
  organization: BackofficeOrganization | null;
  scope: BackofficeContextScope;
  scopeSegment: string;
  label: string;
  basePath: string;
  integrationsPath: string;
  configState: ResendConfigState | null;
  configLoading: boolean;
  configError: string | null;
  setConfigState: Dispatch<SetStateAction<ResendConfigState | null>>;
  setConfigError: Dispatch<SetStateAction<string | null>>;
};

export type ResendTab = "threads" | "incoming" | "outgoing" | "domains" | "configuration";

export function ResendTabs({
  basePath,
  activeTab,
  isConfigured,
}: {
  basePath: string;
  activeTab: ResendTab;
  isConfigured: boolean;
}) {
  const tabs = [
    {
      id: "threads" as const,
      label: "Threads",
      to: `${basePath}/threads`,
      disabled: !isConfigured,
    },
    {
      id: "incoming" as const,
      label: "Incoming",
      to: `${basePath}/incoming`,
      disabled: !isConfigured,
    },
    {
      id: "outgoing" as const,
      label: "Outgoing",
      to: `${basePath}/outgoing`,
      disabled: !isConfigured,
    },
    {
      id: "domains" as const,
      label: "Domains",
      to: `${basePath}/domains`,
      disabled: !isConfigured,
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
      ariaLabel="Resend integration sections"
    />
  );
}

export function ResendErrorBoundary({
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
    <RouteErrorPage title="Resend integration unavailable" description={message} error={error} />
  );
}
