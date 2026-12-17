import { useLayoutEffect } from "react";
import { Outlet } from "react-router";

/**
 * Keeps Leyway's public pages light, browser bars included. The app shell puts the person's theme
 * on the document, and its theme-color, and both stay there when they navigate here from the app,
 * so these pages take them off before they paint. The shell applies the stored theme again when it
 * mounts, so there is nothing to restore on leaving.
 */
export default function LightThemeLayout() {
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.classList.remove("dark");
    root.style.colorScheme = "light";

    // Browsers that tint their bars from theme-color would otherwise keep the app's dark tint, or,
    // without one, pick a color from the page, such as the hero's dark photo.
    let themeColor = document.querySelector('meta[name="theme-color"]');
    if (!themeColor) {
      themeColor = document.createElement("meta");
      themeColor.setAttribute("name", "theme-color");
      document.head.appendChild(themeColor);
    }
    themeColor.setAttribute("content", getComputedStyle(root).backgroundColor);
  }, []);
  return <Outlet />;
}
