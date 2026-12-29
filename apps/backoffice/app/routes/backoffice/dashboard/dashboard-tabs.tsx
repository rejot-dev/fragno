import { BackofficeTabHeader } from "@leyway/design-system/navigation/tab-header";
import {
  TabPinMenu,
  TabPinMenuCode,
  type TabPinMenuItems,
} from "@leyway/design-system/navigation/tab-pin-menu";
import { useEffect, useMemo } from "react";

import {
  backofficeRouteScopeFromResolvedScope,
  type BackofficeScopeSelection,
} from "@/backoffice-runtime/resolved-scope";
import { backofficeRouteScopePath } from "@/backoffice-runtime/route-scope";
import { useAskAgent } from "@/components/backoffice/ask-agent";
import { SECTION_ICONS } from "@/components/backoffice/section-icons";

import type { PageSources } from "../pages/load.server";
import { pageName, pagePath } from "../pages/path";
import { dashboardPath } from "./path";
import { usePinnedPages } from "./pinned-pages";

/** Pages go by their file's name, as in Files; a page's title heads the page itself. */
export type DashboardTab =
  | { kind: "overview" }
  // Activity and the Map have no tab of their own: a workflow's page shows its activity, and links
  // still open them, such as the dashboard's recent activity and its schedules' routes.
  | { kind: "activity" }
  | { kind: "map" }
  | { kind: "page"; name: string };

// Left unsent in the assistant's composer, so the person can say what the page should show first.
const FIRST_PAGE_REQUEST =
  "Build my first page for this workspace's dashboard. Ask me what it should show, then make it.";

export function DashboardTabs({
  selectedScope,
  active,
  pageSources,
}: {
  selectedScope: BackofficeScopeSelection;
  active: DashboardTab;
  /** Streams in after the tabs render; only the pages menu waits for it. */
  pageSources: Promise<PageSources>;
}) {
  const scope = backofficeRouteScopeFromResolvedScope(selectedScope);
  const askAgent = useAskAgent();
  const pinned = usePinnedPages(backofficeRouteScopePath(scope));
  const { unpinMissing } = pinned;
  const openName = active.kind === "page" ? active.name : null;
  // An open page that is not pinned is a tab only while it is open.
  const pageTabs =
    openName !== null && !pinned.names.includes(openName)
      ? [...pinned.names, openName]
      : pinned.names;

  // A renamed or deleted page leaves a pin nothing lists, so nothing could unpin it. Only a listing
  // that succeeded says a page is gone.
  useEffect(() => {
    let current = true;
    void pageSources.then((sources) => {
      if (current && sources.kind === "listed") {
        unpinMissing(sources.sourcePaths.map(pageName));
      }
    });
    return () => {
      current = false;
    };
  }, [pageSources, unpinMissing]);

  const menuItems = useMemo(
    () =>
      pageSources.then(
        (sources): TabPinMenuItems =>
          sources.kind === "failed"
            ? sources
            : {
                kind: "listed",
                items: sources.sourcePaths.map((sourcePath) => {
                  const name = pageName(sourcePath);
                  const folder = pageFolder(name);
                  return {
                    id: name,
                    label: pageLabel(name),
                    detail: folder === "" ? null : folder,
                    to: pagePath(selectedScope, name),
                  };
                }),
              },
      ),
    [pageSources, selectedScope],
  );

  return (
    <BackofficeTabHeader
      trail={[]}
      items={[
        {
          id: "overview",
          icon: SECTION_ICONS.dashboard,
          label: "Dashboard",
          to: dashboardPath(scope),
          groupId: "dashboard",
          active: active.kind === "overview",
        },
        ...pageTabs.map((name) => ({
          id: `page:${name}`,
          icon: null,
          label: pageLabel(name),
          to: pagePath(selectedScope, name),
          groupId: "pages",
          active: name === openName,
        })),
      ]}
      ariaLabel="Dashboard"
      trailing={
        <TabPinMenu
          label="Add page"
          loading="Loading pages…"
          icon="file-text"
          items={menuItems}
          activeId={openName}
          pinnedIds={pinned.names}
          onPinnedChange={(item, pin) => {
            if (pin) {
              pinned.pin(item.id);
            } else {
              pinned.unpin(item.id);
            }
          }}
          empty={
            // Outside the shell no agent drawer opens, so only the file can make a page.
            askAgent === null
              ? {
                  title: "No pages yet",
                  description: (
                    <>
                      Save a <TabPinMenuCode>.page.js</TabPinMenuCode> file in{" "}
                      <TabPinMenuCode>/workspace</TabPinMenuCode> to open it here.
                    </>
                  ),
                  action: null,
                }
              : {
                  title: "No pages yet",
                  description:
                    "Pages show your workflows, data, and files the way you want to see them. Your assistant builds them for you.",
                  action: {
                    label: "Create one with your assistant",
                    icon: "message-circle",
                    onSelect: () => {
                      askAgent(FIRST_PAGE_REQUEST, selectedScope);
                    },
                  },
                }
          }
        />
      }
      options={null}
    />
  );
}

/** A page's file name, capitalized like the tabs beside it: `reports/operations` is `Operations`. */
function pageLabel(name: string): string {
  const fileName = name.slice(pageFolder(name).length);
  return fileName.charAt(0).toUpperCase() + fileName.slice(1);
}

/** The folders a page sits in, such as `reports/` for `reports/operations`. */
function pageFolder(name: string): string {
  return name.slice(0, name.lastIndexOf("/") + 1);
}
