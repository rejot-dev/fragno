import type { BackofficeStatusTone } from "@leyway/design-system/feedback/status-tone";
import { Platform } from "react-native";

// The design system's light theme, copied from packages/design-system/src/theme.css because React
// Native cannot read its CSS variables. Named as the tokens are there (--bo-*), so a change to one
// is easy to carry over.
export const colors = {
  bg: "#fbf9f8",
  panel: "#ffffff",
  panel2: "#fbf9f8",
  selectedBg: "#ffffff",
  selectedBorder: "#ece9e6",
  fg: "#111827",
  muted: "#56647a",
  muted2: "#7a889d",
  // .bo-input's placeholder: --bo-muted-2 at 60%, so examples recede behind what people type.
  placeholder: "rgba(122, 136, 157, 0.6)",
  border: "#ece9e6",
  stone: "#ececea",
  accent: "#0b0b0a",
  failed: "#c74444",
  failedBg: "#fde9e7",
};

/** The logo's colors, the same on every surface. */
export const brand = { pink: "#ff2d87", yellow: "#ffd60a", purple: "#7a3cff" };

/** A status pill's pair (--bo-pill-*): a pastel wash under deep text of the same hue. */
export const pills: Record<BackofficeStatusTone, { bg: string; fg: string }> = {
  info: { bg: "#e8eefc", fg: "#2445a8" },
  live: { bg: "#e2f3e8", fg: "#1d6b40" },
  waiting: { bg: "#fcefd9", fg: "#8a4f06" },
  failed: { bg: "#fce8e8", fg: "#b02a2a" },
  muted: { bg: "#eeedeb", fg: "#5b616b" },
};

/**
 * A toned surface's colors (.bo-status-tone in components.css): the tone's color for text and
 * marks, its wash, and a border of the color at 42%.
 */
export const tones: Record<BackofficeStatusTone, { color: string; bg: string; border: string }> = {
  info: { color: "#1f4ecc", bg: "#e9edfa", border: "rgba(31, 78, 204, 0.42)" },
  live: { color: "#12856f", bg: "#e1f5ef", border: "rgba(18, 133, 111, 0.42)" },
  waiting: { color: "#a7650c", bg: "#fff2d8", border: "rgba(167, 101, 12, 0.42)" },
  failed: { color: "#c74444", bg: "#fde9e7", border: "rgba(199, 68, 68, 0.42)" },
  muted: { color: "#7a889d", bg: "#fbf9f8", border: "rgba(122, 136, 157, 0.42)" },
};

/** The spacing scale: named for its multiple of 8px, as in the design system. */
export const space = {
  s025: 2,
  s050: 4,
  s100: 8,
  s150: 12,
  s200: 16,
  s300: 24,
  s400: 32,
};

/** The brand sans, one family per weight because React Native picks a font file by family name. */
export const fonts = {
  regular: "PlusJakartaSans_400Regular",
  medium: "PlusJakartaSans_500Medium",
  semibold: "PlusJakartaSans_600SemiBold",
  mono: Platform.select({ ios: "Menlo", default: "monospace" }),
};

export const surfaces = {
  /** Buttons, fields and the reader's messages: the selected navigation item's raised surface. */
  raised: {
    borderWidth: 1,
    borderColor: colors.selectedBorder,
    borderRadius: 4,
    backgroundColor: colors.selectedBg,
    boxShadow: "2px 2px 0 0 rgba(207, 207, 207, 0.25)",
  },
  /**
   * What the assistant says and shows in the chat: a white card with generous corners, lifted off
   * the paper by a hairline and the faintest shadow.
   */
  soft: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 18,
    backgroundColor: colors.panel,
    boxShadow: "0 1px 2px rgba(11, 11, 10, 0.04), 0 4px 12px -4px rgba(11, 11, 10, 0.06)",
  },
  /** A screen's one task: a low block resting on the page, its side a hard edge below it. */
  screen: {
    borderRadius: 10,
    backgroundColor: colors.panel,
    boxShadow: `0 5px 0 0 ${colors.border}, 0 6px 16px -2px rgba(11, 11, 10, 0.08)`,
  },
};
