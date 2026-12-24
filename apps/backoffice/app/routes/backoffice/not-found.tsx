import { ButtonLink } from "@leyway/design-system/controls/button";
import { ErrorPage } from "@leyway/design-system/feedback/error-page";
import { Icon } from "@leyway/design-system/icon";
import { BackofficeTabHeader } from "@leyway/design-system/navigation/tab-header";

import { backofficePageBodyClassName } from "@/components/backoffice/page-body";

export default function BackofficeNotFound() {
  return (
    <>
      <BackofficeTabHeader
        trail={[]}
        items={[{ id: "not-found", label: "Not found", icon: null, siblings: null }]}
        ariaLabel="Breadcrumb"
        trailing={null}
        options={null}
      />
      <div className={backofficePageBodyClassName}>
        <ErrorPage
          tone="missing"
          code="404"
          title="Page not found"
          description="This page does not exist, or it moved. Check the address, or start again from the dashboard."
          actions={
            <ButtonLink to="/backoffice" variant="secondary">
              <Icon name="grid" className="size-4" />
              Go to the dashboard
            </ButtonLink>
          }
          details={null}
        />
      </div>
    </>
  );
}
