import { SIDE_DRAWER_MIN_WIDTH } from "@fragno-private/design-system/overlays/side-drawer";
import { sideDrawerFitsBesidePage } from "@fragno-private/design-system/overlays/side-drawer-page-width";

/**
 * Desktops; phones wide enough to keep the agent beside the page; and narrower phones, which cover
 * the page with it.
 */
export type AgentDrawerScreen = "desktop" | "phone" | "narrow-phone";

// Phones keep their own width: the page beside the drawer has little room to give.
export const AGENT_DRAWER_SIZES = {
  desktop: { defaultWidth: 520, storageKey: "backoffice:agent-drawer-width" },
  phone: { defaultWidth: SIDE_DRAWER_MIN_WIDTH, storageKey: "backoffice:phone-agent-drawer-width" },
  "narrow-phone": {
    defaultWidth: "full",
    storageKey: "backoffice:narrow-phone-agent-drawer-width",
  },
} as const;

/**
 * Whether the drawer, at its default width on `screen`, leaves the page room beside it. Narrow
 * phones only ever give it the whole screen.
 */
export function agentDrawerFitsBesidePage(screen: AgentDrawerScreen, fullWidthInset: string) {
  const { defaultWidth } = AGENT_DRAWER_SIZES[screen];
  return typeof defaultWidth === "number" && sideDrawerFitsBesidePage(defaultWidth, fullWidthInset);
}
