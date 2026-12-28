import { BackofficeTabHeader } from "@leyway/design-system/navigation/tab-header";

/** Both settings pages open with these tabs, so moving between them keeps the content in place. */
/** The user's own settings, which the sidebar's Settings opens in their personal workspace. */
export function SettingsTabs({
  active,
}: {
  active: "permissions" | "organizations" | "usage" | "applications" | "privacy" | "appearance";
}) {
  return (
    <BackofficeTabHeader
      trail={[]}
      items={[
        {
          id: "appearance",
          icon: "sun",
          label: "Appearance",
          to: "/backoffice/settings",
          active: active === "appearance",
        },
        {
          id: "privacy",
          icon: "eye-off",
          label: "Privacy",
          to: "/backoffice/settings/privacy",
          active: active === "privacy",
        },
        {
          id: "organizations",
          icon: "users",
          label: "Organizations",
          to: "/backoffice/organizations",
          active: active === "organizations",
        },
        {
          id: "usage",
          icon: "bar-chart-2",
          label: "Usage",
          to: "/backoffice/usage",
          active: active === "usage",
        },
        {
          id: "applications",
          icon: "key",
          label: "Authorized applications",
          to: "/backoffice/settings/authorized-applications",
          active: active === "applications",
        },
        {
          id: "permissions",
          icon: "shield",
          label: "My permissions",
          to: "/backoffice/settings/permissions",
          active: active === "permissions",
        },
      ]}
      ariaLabel="Settings sections"
      trailing={null}
      options={null}
    />
  );
}
