import { BackofficePageHeader } from "@fragno-private/design-system/layout/page-header";

export default function BackofficeNotFound() {
  return (
    <div className="space-y-space-150">
      <BackofficePageHeader
        breadcrumbs={[{ label: "Leyway", to: "/backoffice" }, { label: "Not found" }]}
        eyebrow="Leyway"
        title="Page not found"
        description="This backoffice route does not exist."
      />

      <div className="border border-[color:var(--bo-border)] bg-[var(--bo-panel)] p-space-150 text-sm text-[var(--bo-muted)]">
        Double-check the URL or use the backoffice navigation to find the page you need.
      </div>
    </div>
  );
}
