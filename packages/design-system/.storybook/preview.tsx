import "./storybook.css";

import { type ReactNode, useLayoutEffect } from "react";
import { MemoryRouter } from "react-router";

import type { Preview } from "@storybook/react-vite";

import { isLocale, LOCALE_NAMES, LOCALES, LocaleProvider } from "../src/components/i18n/locale";

type BackofficeTheme = "light" | "dark";
/** Whether animations run: as the system prefers, or as if chosen in the appearance menu. */
type BackofficeMotion = "system" | "on" | "off";
/** How a story sits in the frame: inset like a component on a canvas, or edge to edge like a page. */
type BackofficeFrameKind = "component" | "page";

// Stories render outside Backoffice, so this supplies what the app shell normally does: the
// `.dark` class the theme keys off, the motion choice the appearance menu sets, the
// [data-backoffice-root] scope the --bo-* tokens live under, and a router for components that
// render links. Pages opt out of the inset with `parameters: { frame: "page" }`, so a sticky
// header meets the top edge.
function BackofficeFrame({
  theme,
  motion,
  kind,
  children,
}: {
  theme: BackofficeTheme;
  motion: BackofficeMotion;
  kind: BackofficeFrameKind;
  children: ReactNode;
}) {
  const isDark = theme === "dark";

  useLayoutEffect(() => {
    document.documentElement.classList.toggle("dark", isDark);
    document.documentElement.style.colorScheme = isDark ? "dark" : "light";
  }, [isDark]);

  useLayoutEffect(() => {
    const root = document.documentElement;
    if (motion === "system") {
      delete root.dataset.reducedMotion;
    } else {
      root.dataset.reducedMotion = motion === "on" ? "no-preference" : "reduce";
    }
  }, [motion]);

  return (
    <MemoryRouter>
      <div
        data-backoffice-root
        className={`min-h-screen bg-[var(--bo-bg)] font-sans text-[var(--bo-fg)] ${kind === "page" ? "" : "p-space-200"}`}
      >
        {children}
      </div>
    </MemoryRouter>
  );
}

const preview: Preview = {
  globalTypes: {
    theme: {
      description: "Backoffice color theme",
      toolbar: {
        title: "Theme",
        icon: "mirror",
        items: [
          { value: "light", title: "Light", icon: "sun" },
          { value: "dark", title: "Dark", icon: "moon" },
        ],
        dynamicTitle: true,
      },
    },
    motion: {
      description: "Whether animations run, overriding the system's reduced-motion preference",
      toolbar: {
        title: "Motion",
        icon: "play",
        items: [
          { value: "system", title: "Motion: system" },
          { value: "on", title: "Motion: on" },
          { value: "off", title: "Motion: reduced" },
        ],
        dynamicTitle: true,
      },
    },
    locale: {
      description: "The language public pages' components write in",
      toolbar: {
        title: "Language",
        icon: "globe",
        items: LOCALES.map((locale) => ({ value: locale, title: LOCALE_NAMES[locale] })),
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: { theme: "light", motion: "system", locale: "en" },
  parameters: { layout: "fullscreen" },
  decorators: [
    (Story, context) => (
      <BackofficeFrame
        theme={context.globals.theme === "dark" ? "dark" : "light"}
        motion={
          context.globals.motion === "on" || context.globals.motion === "off"
            ? context.globals.motion
            : "system"
        }
        kind={context.parameters.frame === "page" ? "page" : "component"}
      >
        <LocaleProvider
          locale={
            typeof context.globals.locale === "string" && isLocale(context.globals.locale)
              ? context.globals.locale
              : "en"
          }
        >
          <Story />
        </LocaleProvider>
      </BackofficeFrame>
    ),
  ],
};

export default preview;
