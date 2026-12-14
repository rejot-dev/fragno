import { useCallback, useEffect, useState } from "react";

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

export type AppearancePreferences = {
  theme: ThemeChoice;
  reducedMotion: boolean;
  setTheme: (theme: ThemeChoice) => void;
  setReducedMotion: (enabled: boolean) => void;
};

// Owns applying the stored appearance to the document, so it must stay mounted for the whole page
// rather than living inside a popup that unmounts when closed.
export function useAppearancePreferences(): AppearancePreferences {
  const [theme, setThemeState] = useState<ThemeChoice>("light");
  const [reducedMotion, setReducedMotionState] = useState(false);
  const [followsSystemMotion, setFollowsSystemMotion] = useState(true);

  const setTheme = useCallback((nextTheme: ThemeChoice) => {
    setThemeState(nextTheme);
    applyTheme(nextTheme);
    try {
      window.localStorage.setItem("theme", nextTheme);
    } catch {
      // Theme persistence is optional when storage is unavailable.
    }
  }, []);

  const setReducedMotion = useCallback((enabled: boolean) => {
    setReducedMotionState(enabled);
    setFollowsSystemMotion(false);
    applyReducedMotion(enabled);
    try {
      window.localStorage.setItem(REDUCED_MOTION_STORAGE_KEY, enabled ? "reduce" : "no-preference");
    } catch {
      // Motion persistence is optional when storage is unavailable.
    }
  }, []);

  useEffect(() => {
    let storedTheme: string | null = null;
    let storedReducedMotion: string | null = null;
    try {
      storedTheme = window.localStorage.getItem("theme");
      storedReducedMotion = window.localStorage.getItem(REDUCED_MOTION_STORAGE_KEY);
    } catch {
      // Fall back to the defaults when storage is unavailable.
    }

    // Leyway is light until the person picks otherwise; the system's dark preference alone doesn't
    // switch it.
    const initialTheme = isThemeChoice(storedTheme) ? storedTheme : "light";
    const systemReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const initialReducedMotion = isStoredReducedMotionChoice(storedReducedMotion)
      ? storedReducedMotion === "reduce"
      : systemReducedMotion;

    setThemeState(initialTheme);
    setReducedMotionState(initialReducedMotion);
    setFollowsSystemMotion(!isStoredReducedMotionChoice(storedReducedMotion));
    applyTheme(initialTheme);
    applyReducedMotion(initialReducedMotion);
  }, []);

  useEffect(() => {
    const mediaQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    const handleSystemMotionChange = (event: MediaQueryListEvent) => {
      setReducedMotionState(event.matches);
      applyReducedMotion(event.matches);
    };

    if (followsSystemMotion) {
      mediaQuery.addEventListener("change", handleSystemMotionChange);
    }
    return () => {
      mediaQuery.removeEventListener("change", handleSystemMotionChange);
    };
  }, [followsSystemMotion]);

  useEffect(() => {
    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    const handleSystemThemeChange = () => {
      applyTheme("system");
    };

    if (theme === "system") {
      mediaQuery.addEventListener("change", handleSystemThemeChange);
    }
    return () => {
      mediaQuery.removeEventListener("change", handleSystemThemeChange);
    };
  }, [theme]);

  return { theme, reducedMotion, setTheme, setReducedMotion };
}

/** The icon of the chosen theme, for a control that opens these options. */
export function appearanceThemeIcon(preferences: AppearancePreferences): IconName {
  return THEME_ICONS[preferences.theme];
}
