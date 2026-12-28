import { useAppearancePreferences } from "./appearance-preferences";
import { AppearanceSettings } from "./appearance-settings";

export default { title: "Controls/Appearance settings" };

export function Default() {
  const preferences = useAppearancePreferences();
  return <AppearanceSettings preferences={preferences} />;
}
