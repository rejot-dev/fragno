import type { SectionTab } from "@/components/backoffice/section-tabs";

// Paths are relative to the scope's Internals root; the overview is the root itself.
const INTERNALS_TABS = [
  { id: "overview", label: "Overview", path: "" },
  { id: "users", label: "Users", path: "/users" },
  { id: "access-codes", label: "Access codes", path: "/access-codes" },
  { id: "github", label: "GitHub", path: "/github" },
  { id: "browser-run", label: "Browser Run", path: "/cloudflare/browser-run" },
  { id: "generated-ui", label: "Generated UI", path: "/generated-ui" },
  { id: "durable-hooks", label: "Durable hooks", path: "/durable-hooks" },
  { id: "codemode", label: "Codemode runs", path: "/codemode" },
  { id: "workflows", label: "Workflows", path: "/workflows" },
] as const;

/** The Internals tools, which the tab row and the sidebar both list. */
export function internalsTabs(basePath: string, pathname: string): SectionTab[] {
  const path = pathname.replace(/\/+$/u, "");
  return INTERNALS_TABS.map((tab) => ({
    id: tab.id,
    label: tab.label,
    to: `${basePath}${tab.path}`,
    active:
      tab.path === ""
        ? path === basePath
        : path === `${basePath}${tab.path}` || path.startsWith(`${basePath}${tab.path}/`),
  }));
}
