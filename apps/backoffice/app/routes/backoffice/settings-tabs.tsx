import { BackofficeTabHeader } from "@leyway/design-system/navigation/tab-header";

/** Both settings pages open with these tabs, so moving between them keeps the content in place. */
/** The user's own settings, which the sidebar's Settings opens in their personal workspace. */
export function SettingsTabs({
  active,
}: {
  active: "permissions" | "organizations" | "usage" | "applications" | "privacy";
}) {
  return (
    <BackofficeTabHeader
      trail={[]}
      items={[
        {
          id: "permissions",
          icon: null,
          label: "My permissions",
          to: "/backoffice/settings",
          active: active === "permissions",
        },
        {
          id: "organizations",
          icon: null,
          label: "Organizations",
          to: "/backoffice/organizations",
          active: active === "organizations",
        },
        {
          id: "usage",
          icon: null,
          label: "Usage",
          to: "/backoffice/usage",
          active: active === "usage",
        },
        {
          id: "applications",
          icon: null,
          label: "Authorized applications",
          to: "/backoffice/settings/authorized-applications",
          active: active === "applications",
        },
        {
          id: "privacy",
          icon: null,
          label: "Privacy",
          to: "/backoffice/settings/privacy",
          active: active === "privacy",
        },
      ]}
      ariaLabel="Settings sections"
      trailing={null}
      options={null}
    />
  );
}
