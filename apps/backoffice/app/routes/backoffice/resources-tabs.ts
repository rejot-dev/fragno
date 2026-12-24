import type { TabHeaderItem } from "@leyway/design-system/navigation/tab-header";

import {
  backofficeRouteScopeFromResolvedScope,
  type BackofficeResolvedScope,
} from "@/backoffice-runtime/resolved-scope";

import { sandboxesPath } from "./computers/paths";
import { filesScopeBasePath, largeFilesPath } from "./files/scope";

/**
 * Resources' tabs, which the sidebar's Resources link opens on Files. Large files have a tab of
 * their own, because the explorer's search never reaches them; it shows where the deployment stores
 * large files, or while open.
 */
export function resourcesTabs(
  scope: BackofficeResolvedScope,
  current: "files" | "large-files" | "computers",
  hasLargeFiles: boolean,
): TabHeaderItem[] {
  return [
    {
      id: "files",
      label: "Files",
      icon: "folder",
      to: filesScopeBasePath(scope),
      active: current === "files",
    },
    ...(hasLargeFiles || current === "large-files"
      ? [
          {
            id: "large-files",
            label: "Large files",
            icon: "archive" as const,
            to: largeFilesPath(scope),
            active: current === "large-files",
          },
        ]
      : []),
    {
      id: "computers",
      label: "Computers",
      icon: "monitor",
      to: sandboxesPath(backofficeRouteScopeFromResolvedScope(scope)),
      active: current === "computers",
    },
  ];
}
