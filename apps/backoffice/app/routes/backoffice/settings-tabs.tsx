import { BackofficeTabHeader } from "@leyway/design-system/navigation/tab-header";

import { type SectionTab, urlSectionTabsHandle } from "@/components/backoffice/section-tabs";

type SettingsTab = "permissions" | "organizations" | "usage" | "applications";

const SETTINGS_TABS = [
  { id: "permissions", label: "My permissions", to: "/backoffice/settings" },
  { id: "organizations", label: "Organizations", to: "/backoffice/organizations" },
  { id: "usage", label: "Usage", to: "/backoffice/usage" },
  {
    id: "applications",
    label: "Authorized applications",
    to: "/backoffice/settings/authorized-applications",
  },
] as const satisfies readonly { id: SettingsTab; label: string; to: string }[];

/** The user's own settings tabs, which the sidebar also lists. */
function settingsTabs(active: SettingsTab | null): SectionTab[] {
  return SETTINGS_TABS.map((tab) => ({ ...tab, active: tab.id === active }));
}

/**
 * The `handle` of each of the user's settings pages. They share no layout, and the billing page is
 * also an organization's, so each says which tab it is by its URL.
 */
export const settingsTabsHandle = urlSectionTabsHandle((_params, pathname) =>
  settingsTabs(SETTINGS_TABS.find((tab) => tab.to === pathname.replace(/\/+$/u, ""))?.id ?? null),
);

/** Both settings pages open with these tabs, so moving between them keeps the content in place. */
/** The user's own settings, which the sidebar's Settings opens in their personal workspace. */
export function SettingsTabs({ active }: { active: SettingsTab }) {
  return (
    <BackofficeTabHeader
      trail={[]}
      items={settingsTabs(active).map((tab) => ({ ...tab, icon: null }))}
      ariaLabel="Settings sections"
      trailing={null}
      options={null}
    />
  );
}
