import { Button } from "@leyway/design-system/controls/button";
import { BackofficePageHeader } from "@leyway/design-system/layout/page-header";
import { Surface } from "@leyway/design-system/layout/surface";

const USERS = [
  {
    name: "Aly Morgan",
    role: "Platform Lead",
    org: "Fragno Labs",
    status: "Active",
  },
  {
    name: "Kenji Ruiz",
    role: "Docs Steward",
    org: "DocWorks",
    status: "Review",
  },
  {
    name: "Isha Patel",
    role: "Fragment QA",
    org: "Fragno Labs",
    status: "Active",
  },
  {
    name: "Marcos Lee",
    role: "Partner Ops",
    org: "Orbit Partners",
    status: "Limited",
  },
];

export function meta() {
  return [
    { title: "Leyway Users" },
    { name: "description", content: "Manage backoffice users and access." },
  ];
}

export default function BackofficeUsers() {
  return (
    <div className="space-y-space-150">
      <BackofficePageHeader
        breadcrumbs={[{ label: "Leyway", to: "/backoffice" }, { label: "Users" }]}
        eyebrow="Roster"
        title="Steward access across docs and fragments."
        description="Keep access aligned with release responsibilities, audit schedules, and team structure."
      />

      <Surface variant="panel" element="section" className="p-space-150">
        <div className="flex flex-wrap items-center justify-between gap-space-100">
          <div>
            <p className="text-[10px] tracking-[0.24em] text-[var(--bo-muted-2)] uppercase">
              Active roster
            </p>
            <h2 className="mt-space-100 text-xl font-semibold text-[var(--bo-fg)]">
              {USERS.length} contributors
            </h2>
          </div>
          <div className="flex flex-wrap gap-space-100">
            {["Invite", "Access map", "Export"].map((label) => (
              <Button variant="secondary" key={label}>
                {label}
              </Button>
            ))}
          </div>
        </div>

        <div className="mt-space-150 overflow-hidden border border-[color:var(--bo-border)]">
          <table className="min-w-full divide-y divide-[color:var(--bo-border)] text-sm">
            <thead className="bg-[var(--bo-panel-2)] text-left">
              <tr className="text-[11px] tracking-[0.22em] text-[var(--bo-muted-2)] uppercase">
                <th scope="col" className="px-space-100 py-space-100">
                  Name
                </th>
                <th scope="col" className="px-space-100 py-space-100">
                  Role
                </th>
                <th scope="col" className="px-space-100 py-space-100">
                  Organization
                </th>
                <th scope="col" className="px-space-100 py-space-100">
                  Status
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[color:var(--bo-border)] bg-[var(--bo-panel)]">
              {USERS.map((user) => (
                <tr key={user.name} className="text-[var(--bo-muted)]">
                  <td className="px-space-100 py-space-100 font-semibold text-[var(--bo-fg)]">
                    {user.name}
                  </td>
                  <td className="px-space-100 py-space-100">{user.role}</td>
                  <td className="px-space-100 py-space-100">{user.org}</td>
                  <td className="px-space-100 py-space-100">
                    <span className="border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] px-space-100 py-space-050 text-[10px] tracking-[0.22em] text-[var(--bo-muted)] uppercase">
                      {user.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Surface>
    </div>
  );
}
