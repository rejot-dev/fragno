import { useSyncExternalStore } from "react";

import type { IconName } from "../icon";

type ThemeChoice = "light" | "dark" | "system";
type StoredReducedMotionChoice = "reduce" | "no-preference";

const REDUCED_MOTION_STORAGE_KEY = "reduced-motion";

const THEME_ICONS = {
  light: "sun",
  dark: "moon",
  system: "monitor",
} as const satisfies Record<ThemeChoice, IconName>;

export function isThemeChoice(value: unknown): value is ThemeChoice {
  return value === "light" || value === "dark" || value === "system";
}

function isStoredReducedMotionChoice(value: unknown): value is StoredReducedMotionChoice {
  return value === "reduce" || value === "no-preference";
}

/**
 * Whether motion is reduced: as chosen in the appearance menu, or as the system prefers until a
 * choice is made. Animations run from script ask this, as CSS asks `motion-reduce:`.
 */
export function prefersReducedMotion(): boolean {
  const choice = document.documentElement.dataset.reducedMotion;
  return isStoredReducedMotionChoice(choice)
    ? choice === "reduce"
    : window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function applyReducedMotion(enabled: boolean) {
  document.documentElement.dataset.reducedMotion = enabled ? "reduce" : "no-preference";
}

function applyTheme(choice: ThemeChoice) {
  const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  const isDark = choice === "dark" || (choice === "system" && prefersDark);
  const root = document.documentElement;

  root.classList.toggle("dark", isDark);
  root.style.colorScheme = isDark ? "dark" : "light";

  // Browsers that tint their bars from theme-color follow the chosen theme, not only the system's.
  let themeColor = document.querySelector('meta[name="theme-color"]');
  if (!themeColor) {
    themeColor = document.createElement("meta");
    themeColor.setAttribute("name", "theme-color");
    document.head.appendChild(themeColor);
  }
  themeColor.setAttribute("content", getComputedStyle(root).backgroundColor);
}

/** Whether motion is reduced: as the system prefers, or as the person chose over it. */
export type MotionChoice = "system" | StoredReducedMotionChoice;

export function isMotionChoice(value: unknown): value is MotionChoice {
  return value === "system" || isStoredReducedMotionChoice(value);
}

export type AppearancePreferences = {
  theme: ThemeChoice;
  motion: MotionChoice;
  /** Whether motion is reduced now, the system's preference applied when motion follows it. */
  reducedMotion: boolean;
  setTheme: (theme: ThemeChoice) => void;
  setMotion: (motion: MotionChoice) => void;
  setReducedMotion: (enabled: boolean) => void;
};

type AppearanceState = Readonly<{
  theme: ThemeChoice;
  motion: MotionChoice;
  reducedMotion: boolean;
}>;

// Leyway is light until the person picks otherwise; the system's dark preference alone doesn't
// switch it. The server renders this too, as it can't read the stored choice.
const DEFAULT_APPEARANCE: AppearanceState = {
  theme: "light",
  motion: "system",
  reducedMotion: false,
};

// One appearance for the whole page, so the top bar's menu and the settings page change the same
// choice and each shows what the other picked.
let appearance = DEFAULT_APPEARANCE;
const listeners = new Set<() => void>();
let stopWatchingSystem: (() => void) | null = null;

function systemReducesMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function readStoredAppearance(): AppearanceState {
  let storedTheme: string | null = null;
  let storedMotion: string | null = null;
  try {
    storedTheme = window.localStorage.getItem("theme");
    storedMotion = window.localStorage.getItem(REDUCED_MOTION_STORAGE_KEY);
  } catch {
    // Fall back to the defaults when storage is unavailable.
  }
  const motion = isStoredReducedMotionChoice(storedMotion) ? storedMotion : "system";
  return {
    theme: isThemeChoice(storedTheme) ? storedTheme : DEFAULT_APPEARANCE.theme,
    motion,
    reducedMotion: motion === "system" ? systemReducesMotion() : motion === "reduce",
  };
}

function setAppearance(next: AppearanceState) {
  appearance = next;
  applyTheme(next.theme);
  applyReducedMotion(next.reducedMotion);
  for (const listener of listeners) {
    listener();
  }
}

function watchSystemAppearance(): () => void {
  const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  const themeQuery = window.matchMedia("(prefers-color-scheme: dark)");
  const handleMotionChange = (event: MediaQueryListEvent) => {
    if (appearance.motion === "system") {
      setAppearance({ ...appearance, reducedMotion: event.matches });
    }
  };
  const handleThemeChange = () => {
    if (appearance.theme === "system") {
      applyTheme("system");
    }
  };
  motionQuery.addEventListener("change", handleMotionChange);
  themeQuery.addEventListener("change", handleThemeChange);
  return () => {
    motionQuery.removeEventListener("change", handleMotionChange);
    themeQuery.removeEventListener("change", handleThemeChange);
  };
}

// The first subscriber reads and applies the stored appearance; with none left the page stops
// watching the system, and the next one reads storage afresh.
function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) {
    setAppearance(readStoredAppearance());
    stopWatchingSystem = watchSystemAppearance();
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      stopWatchingSystem?.();
      stopWatchingSystem = null;
    }
  };
}

function setTheme(theme: ThemeChoice) {
  setAppearance({ ...appearance, theme });
  try {
    window.localStorage.setItem("theme", theme);
  } catch {
    // Theme persistence is optional when storage is unavailable.
  }
}

function setMotion(motion: MotionChoice) {
  setAppearance({
    ...appearance,
    motion,
    reducedMotion: motion === "system" ? systemReducesMotion() : motion === "reduce",
  });
  try {
    if (motion === "system") {
      window.localStorage.removeItem(REDUCED_MOTION_STORAGE_KEY);
    } else {
      window.localStorage.setItem(REDUCED_MOTION_STORAGE_KEY, motion);
    }
  } catch {
    // Motion persistence is optional when storage is unavailable.
  }
}

function setReducedMotion(enabled: boolean) {
  setMotion(enabled ? "reduce" : "no-preference");
}

// Applies the stored appearance to the document while any caller is mounted, so the top bar's
// menu, which stays mounted for the whole page, keeps it applied.
export function useAppearancePreferences(): AppearancePreferences {
  const state = useSyncExternalStore(
    subscribe,
    () => appearance,
    () => DEFAULT_APPEARANCE,
  );
  return { ...state, setTheme, setMotion, setReducedMotion };
}

/** The icon of the chosen theme, for a control that opens these options. */
export function appearanceThemeIcon(preferences: AppearancePreferences): IconName {
  return THEME_ICONS[preferences.theme];
}
