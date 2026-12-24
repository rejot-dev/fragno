import { ButtonLink } from "../controls/button";
import { Icon } from "../icon";
import { ErrorPage } from "./error-page";

export default { title: "Feedback/Error Page" };

export function NotFound() {
  return (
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
  );
}

export function Failed() {
  return (
    <ErrorPage
      tone="failed"
      code="500"
      title="Something went wrong"
      description="The page could not be loaded. Try again, or go back to the dashboard."
      actions={
        <ButtonLink to="/backoffice" variant="secondary">
          <Icon name="grid" className="size-4" />
          Go to the dashboard
        </ButtonLink>
      }
      details={
        "TypeError: Cannot read properties of undefined (reading 'getByName')\n    at loader (app/routes/backoffice/workflows/workflows.tsx:73:12)"
      }
    />
  );
}
