import { BackofficePageHeader } from "@fragno-private/design-system/layout/page-header";
import { isRouteErrorResponse } from "react-router";

export function FilesErrorBoundary({
  error,
  params,
}: {
  error: unknown;
  params: { scopeKind?: string; scopeId?: string };
}) {
  let statusCode = 500;
  let message = "An unexpected error occurred.";
  let statusText = "Error";

  if (isRouteErrorResponse(error)) {
    statusCode = error.status;
    statusText = error.statusText || "Error";
    message = typeof error.data === "string" ? error.data : message;
  } else if (error instanceof Error) {
    message = error.message;
  }

  if (statusCode === 404 && params.scopeKind && params.scopeId) {
    message = `File scope '${params.scopeKind}:${params.scopeId}' could not be found.`;
  }

  return (
    <div className="space-y-space-150">
      <BackofficePageHeader
        breadcrumbs={[
          { label: "Leyway", to: "/backoffice" },
          { label: "Files", to: "/backoffice/files" },
          { label: "Error" },
        ]}
        eyebrow="Workspace"
        title="File workspace unavailable"
        description="The requested scoped filesystem could not be opened."
      />
      <div className="border border-[color:var(--bo-border)] bg-[var(--bo-panel)] p-space-150 text-sm text-[var(--bo-muted)]">
        <p className="text-[10px] tracking-[0.22em] text-[var(--bo-muted-2)] uppercase">
          {statusCode} · {statusText}
        </p>
        <p className="mt-space-100 text-[var(--bo-fg)]">{message}</p>
      </div>
    </div>
  );
}
