import { isRouteErrorResponse } from "react-router";

import { RouteErrorPage } from "@/components/backoffice/route-error-page";

export function FilesErrorBoundary({
  error,
  params,
}: {
  error: unknown;
  params: { scopeKind?: string; scopeId?: string };
}) {
  let statusCode = 500;
  let message = "An unexpected error occurred.";

  if (isRouteErrorResponse(error)) {
    statusCode = error.status;
    message = typeof error.data === "string" ? error.data : message;
  } else if (error instanceof Error) {
    message = error.message;
  }

  if (statusCode === 404 && params.scopeKind && params.scopeId) {
    message = `File scope '${params.scopeKind}:${params.scopeId}' could not be found.`;
  }

  return <RouteErrorPage title="File workspace unavailable" description={message} error={error} />;
}
