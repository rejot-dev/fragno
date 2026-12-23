import type { TabHeaderItem } from "@leyway/design-system/navigation/tab-header";

import {
  backofficeRouteScopeFromResolvedScope,
  type BackofficeResolvedScope,
} from "@/backoffice-runtime/resolved-scope";

import { sandboxesPath } from "./computers/paths";
import { filesScopeBasePath } from "./files/scope";

/** Resources' tabs, which the sidebar's Resources link opens on Files. */
export function resourcesTabs(
  scope: BackofficeResolvedScope,
  current: "files" | "computers",
): TabHeaderItem[] {
  return [
    {
      id: "files",
      label: "Files",
      icon: "folder",
      to: filesScopeBasePath(scope),
      active: current === "files",
    },
    {
      id: "computers",
      label: "Computers",
      icon: "monitor",
      to: sandboxesPath(backofficeRouteScopeFromResolvedScope(scope)),
      active: current === "computers",
    },
  ];
}
