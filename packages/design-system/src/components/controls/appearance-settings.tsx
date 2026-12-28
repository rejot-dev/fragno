import { SettingRow, SettingRows } from "../layout/setting-rows";
import {
  isMotionChoice,
  isThemeChoice,
  type AppearancePreferences,
} from "./appearance-preferences";
import { Select } from "./select";

// Light comes first, as the default.
const THEME_OPTIONS = [
  { value: "light", label: "Light", icon: "sun" },
  { value: "dark", label: "Dark", icon: "moon" },
  { value: "system", label: "System", icon: "monitor" },
] as const;

const MOTION_OPTIONS = [
  { value: "system", label: "System", icon: "monitor" },
  { value: "reduce", label: "Reduce motion", icon: "pause" },
  { value: "no-preference", label: "Full motion", icon: "play" },
] as const;

/**
 * The theme and motion choices as settings rows, each a dropdown beside what it changes; the top
 * bar's appearance menu offers the same choices in brief.
 */
export function AppearanceSettings({ preferences }: { preferences: AppearancePreferences }) {
  return (
    <SettingRows>
      <SettingRow
        id="appearance-theme"
        title="Theme"
        description="How Leyway looks on this device. System follows your device, switching when it does."
      >
        <Select
          aria-label="Theme"
          options={THEME_OPTIONS}
          value={preferences.theme}
          onValueChange={(value) => {
            if (isThemeChoice(value)) {
              preferences.setTheme(value);
            }
          }}
        />
      </SettingRow>
      <SettingRow
        id="appearance-motion"
        title="Motion"
        description="Whether Leyway animates, such as tabs sliding and agents' faces moving. System follows your device's reduced motion setting."
      >
        <Select
          aria-label="Motion"
          options={MOTION_OPTIONS}
          value={preferences.motion}
          onValueChange={(value) => {
            if (isMotionChoice(value)) {
              preferences.setMotion(value);
            }
          }}
        />
      </SettingRow>
    </SettingRows>
  );
}
