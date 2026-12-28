import { useAppearancePreferences } from "@leyway/design-system/controls/appearance-preferences";
import { AppearanceSettings } from "@leyway/design-system/controls/appearance-settings";

import { backofficePageBodyClassName } from "@/components/backoffice/page-body";

import { SettingsTabs } from "./settings-tabs";

export function meta() {
  return [
    { title: "Leyway Appearance" },
    { name: "description", content: "Choose Leyway's theme and motion." },
  ];
}

export default function BackofficeAppearanceSettings() {
  const preferences = useAppearancePreferences();

  return (
    <div className="flex flex-1 flex-col">
      <h1 className="sr-only">Appearance settings</h1>
      <SettingsTabs active="appearance" />
      <div className={backofficePageBodyClassName}>
        <AppearanceSettings preferences={preferences} />
      </div>
    </div>
  );
}
