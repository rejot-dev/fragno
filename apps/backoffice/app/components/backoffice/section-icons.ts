import type { NavigationIconName } from "@leyway/design-system/navigation/navigation-item";

/** Each section's icon, the same on its sidebar link and on its page's tab. */
export const SECTION_ICONS = {
  dashboard: "grid",
  integrations: "integrations",
  agents: "agents",
  artifacts: "layers",
  workflows: "git-branch",
  marketplace: "shopping-bag",
} as const satisfies Record<string, NavigationIconName>;
