import type { BackofficeContextScope } from "@fragno-dev/backoffice-api/v0/shared/scope";
import { BackofficePageHeader } from "@fragno-private/design-system/layout/page-header";
import type { Dispatch, SetStateAction } from "react";
import { isRouteErrorResponse } from "react-router";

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
  let statusText = "Error";
  const isDev = import.meta.env.MODE === "development";
  const stack = error instanceof Error ? error.stack : null;

  if (isRouteErrorResponse(error)) {
    statusCode = error.status;
    statusText = error.statusText || "Error";
  }

  message = getRouteErrorMessage(error, message);

  if (statusCode === 404 && getBackofficeOrganizationNotFound(error)) {
    message = "Organization for this scope could not be found.";
  }

  return (
    <div className="space-y-space-150">
      <BackofficePageHeader
        breadcrumbs={[
          { label: "Leyway", to: "/backoffice" },
          { label: "Integrations", to: "/backoffice/integrations" },
          { label: "Resend" },
        ]}
        eyebrow="Integrations"
        title="Resend integration unavailable"
        description="The Resend automation integration could not be loaded."
      />
      <div className="border border-[color:var(--bo-border)] bg-[var(--bo-panel)] p-space-150 text-sm text-[var(--bo-muted)]">
        <p className="text-[10px] tracking-[0.22em] text-[var(--bo-muted-2)] uppercase">
          {statusCode} · {statusText}
        </p>
        <p className="mt-space-100 text-[var(--bo-fg)]">{message}</p>
        {isDev && stack ? (
          <pre className="mt-space-100 text-xs break-words whitespace-pre-wrap text-[var(--bo-muted-2)]">
            {stack}
          </pre>
        ) : null}
      </div>
    </div>
  );
}
