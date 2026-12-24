import { ButtonLink } from "@leyway/design-system/controls/button";
import { BackofficePageHeader } from "@leyway/design-system/layout/page-header";
import { isRouteErrorResponse } from "react-router";

import { RouteErrorPage } from "@/components/backoffice/route-error-page";

import { getRouteErrorMessage, getBackofficeOrganizationNotFound } from "../../route-errors";

export function UploadHeader({ organizationLabel }: { organizationLabel: string }) {
  return (
    <BackofficePageHeader
      breadcrumbs={[
        { label: "Leyway", to: "/backoffice" },
        { label: "Internals", to: "/backoffice/internals" },
        { label: "Upload", to: "/backoffice/connections/upload" },
        { label: organizationLabel },
      ]}
      eyebrow="Integrations"
      title={`Upload for ${organizationLabel}`}
      description="Browse, upload, and delete the organization's workspace files."
      actions={
        <ButtonLink variant="secondary" to="/backoffice/connections/upload">
          Back to Upload
        </ButtonLink>
      }
    />
  );
}

export function UploadErrorBoundary({
  error,
  params,
}: {
  error: unknown;
  params: { orgSlug?: string };
}) {
  let statusCode = 500;
  let message = "An unexpected error occurred.";

  if (isRouteErrorResponse(error)) {
    statusCode = error.status;
  }

  message = getRouteErrorMessage(error, message);

  if (statusCode === 404 && params.orgSlug && getBackofficeOrganizationNotFound(error)) {
    message = `Organization '${params.orgSlug}' could not be found.`;
  }

  return <RouteErrorPage title="Upload unavailable" description={message} error={error} />;
}
