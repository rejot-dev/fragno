import { ButtonLink } from "@fragno-private/design-system/controls/button";
import { BackofficePageHeader } from "@fragno-private/design-system/layout/page-header";
import { redirect, useOutletContext, type LoaderFunctionArgs } from "react-router";

import type { BackofficeLayoutContext } from "@/layouts/backoffice-layout";
import { getBackofficeShellRequest } from "@/layouts/backoffice-shell-request.server";

import { formatUploadTimestamp } from "./formatting";

export async function loader({ context }: LoaderFunctionArgs) {
  const { me } = getBackofficeShellRequest(context);

  const activeOrganization = me.activeOrganization?.organization ?? null;
  if (activeOrganization) {
    return redirect(
      `/backoffice/connections/upload/${encodeURIComponent(activeOrganization.slug)}`,
    );
  }

  return null;
}

export function meta() {
  return [
    { title: "Upload Connection" },
    { name: "description", content: "Manage Upload connections by organization." },
  ];
}

export default function BackofficeConnectionsUpload() {
  const { me } = useOutletContext<BackofficeLayoutContext>();
  const organizations = me.organizations ?? [];
  const activeOrganizationId = me.activeOrganization?.organization.id ?? null;

  return (
    <div className="space-y-space-150">
      <BackofficePageHeader
        breadcrumbs={[
          { label: "Leyway", to: "/backoffice" },
          { label: "Internals", to: "/backoffice/internals" },
          { label: "Upload" },
        ]}
        eyebrow="Administration"
        title="Upload connection workspace."
        description="Pick an organization to manage its workspace files."
        actions={
          <ButtonLink variant="secondary" to="/backoffice/internals">
            Back to internals
          </ButtonLink>
        }
      />

      {organizations.length === 0 ? (
        <div className="border border-[color:var(--bo-border)] bg-[var(--bo-panel)] p-space-150 text-sm text-[var(--bo-muted)]">
          No organizations are linked to this account yet.
        </div>
      ) : (
        <section className="grid gap-space-100 md:grid-cols-2">
          {organizations.map(({ organization, roles }) => (
            <div
              key={organization.id}
              className="border border-[color:var(--bo-border)] bg-[var(--bo-panel)] p-space-150"
            >
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-[10px] tracking-[0.24em] text-[var(--bo-muted-2)] uppercase">
                    {organization.slug}
                  </p>
                  <h2 className="mt-space-100 text-xl font-semibold text-[var(--bo-fg)]">
                    {organization.name}
                  </h2>
                </div>
                <span className="border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] px-space-100 py-space-050 text-[10px] tracking-[0.22em] text-[var(--bo-muted)] uppercase">
                  {activeOrganizationId === organization.id ? "Active" : "Idle"}
                </span>
              </div>

              <div className="mt-space-150 space-y-space-100 text-sm text-[var(--bo-muted)]">
                <p className="flex items-center justify-between">
                  <span className="text-[10px] tracking-[0.22em] text-[var(--bo-muted-2)] uppercase">
                    Roles
                  </span>
                  <span className="font-semibold text-[var(--bo-fg)]">
                    {roles.join(", ") || "Member"}
                  </span>
                </p>
                <p className="flex items-center justify-between">
                  <span className="text-[10px] tracking-[0.22em] text-[var(--bo-muted-2)] uppercase">
                    Created
                  </span>
                  <span>{formatUploadTimestamp(organization.createdAt)}</span>
                </p>
              </div>

              <div className="mt-space-150">
                <ButtonLink
                  variant="accent"
                  to={`/backoffice/connections/upload/${encodeURIComponent(organization.slug)}`}
                >
                  Manage Upload
                </ButtonLink>
              </div>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
