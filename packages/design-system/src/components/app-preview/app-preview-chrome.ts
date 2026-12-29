import type { AppPreviewTab, AppPreviewTopBar } from "./app-preview-shell";

// What frames a preview's page, kept apart from the components so their files export components
// alone.

/** The top bar in the person's own workspace, outside a project. */
export function appPreviewPersonalTopBar(): AppPreviewTopBar {
  return {
    scope: {
      label: "Personal",
      value: "Your workspace",
      tile: { mark: { kind: "icon", icon: "user" }, color: { kind: "primary" } },
      menu: null,
    },
    project: null,
    open: null,
  };
}

/** The top bar in the organization named `name`, the person's first, outside a project. */
export function appPreviewOrganizationTopBar(name: string): AppPreviewTopBar {
  return {
    scope: {
      label: "Organization",
      value: name,
      tile: { mark: { kind: "letter", letter: name.charAt(0) }, color: { kind: "primary" } },
      menu: null,
    },
    project: { value: null, menu: null },
    open: null,
  };
}

/** The dashboard's tabs in a new workspace: the dashboard alone, and the Add page menu. */
export const APP_PREVIEW_NEW_DASHBOARD_TABS = [
  { label: "Dashboard", icon: "grid", active: true },
] as const satisfies readonly AppPreviewTab[];
