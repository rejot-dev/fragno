import { Button, ButtonLink } from "@leyway/design-system/controls/button";
import { ErrorPage } from "@leyway/design-system/feedback/error-page";
import { Icon } from "@leyway/design-system/icon";
import { BackofficeTabHeader } from "@leyway/design-system/navigation/tab-header";
import { isRouteErrorResponse } from "react-router";

import { getRouteErrorDebugDetails } from "@/routes/backoffice/route-errors";

import { backofficePageBodyClassName } from "./page-body";

/**
 * A section's route that failed, in the shell: its own tab, then the error page with the response's
 * status, a way to try again unless the page is missing, and the way back to the dashboard. In
 * development a failure shows what a developer needs to see why.
 */
export function RouteErrorPage({
  title,
  description,
  error,
}: {
  title: string;
  description: string;
  error: unknown;
}) {
  const status = isRouteErrorResponse(error) ? error.status : null;
  const missing = status === 404;
  return (
    <>
      <BackofficeTabHeader
        trail={[]}
        items={[
          { id: "error", label: missing ? "Not found" : "Error", icon: null, siblings: null },
        ]}
        ariaLabel="Breadcrumb"
        trailing={null}
        options={null}
      />
      <div className={backofficePageBodyClassName}>
        <ErrorPage
          tone={missing ? "missing" : "failed"}
          code={status === null ? null : String(status)}
          title={title}
          description={description}
          actions={
            <>
              {missing ? null : (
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
          }
          // A missing page's details only repeat its status.
          details={
            import.meta.env.MODE === "development" && !missing
              ? getRouteErrorDebugDetails(error)
              : null
          }
        />
      </div>
    </>
  );
}
