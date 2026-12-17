import type { BackofficeContextScope } from "@leyway/api/v0/shared/scope";
import type { SegmentedNavOption } from "@leyway/design-system/navigation/segmented-nav";

import {
  backofficeRouteScopeFromResolvedScope,
  type BackofficeResolvedScope,
  type BackofficeScopeSelection,
} from "@/backoffice-runtime/resolved-scope";
import { backofficeRouteScopePath } from "@/backoffice-runtime/route-scope";
import { backofficeContextScopeRoutePath } from "@/backoffice-runtime/scope-codec";

export function filesScopeBasePath(scope: BackofficeResolvedScope): string {
  return `/backoffice/files/${backofficeRouteScopePath(backofficeRouteScopeFromResolvedScope(scope))}`;
}

/** Appends a filesystem path to an already encoded scoped Files route. */
export function filesExplorerPathFromScopePath(
  filesScopePath: string,
  path?: string | null,
): string {
  const encodedPath = path?.split("/").filter(Boolean).map(encodeURIComponent).join("/");
  return encodedPath ? `${filesScopePath}/${encodedPath}` : filesScopePath;
}

export const filesExplorerPath = (scope: BackofficeScopeSelection, path?: string | null): string =>
  filesExplorerPathFromScopePath(filesScopeBasePath(scope), path);

export function filesPreviewPath(scope: BackofficeResolvedScope, path: string): string {
  return `${filesScopeBasePath(scope)}/preview?${new URLSearchParams({ path })}`;
}

export const filesDownloadPath = (
  scope: BackofficeResolvedScope,
  path: string,
  disposition: "attachment" | "inline",
): string => {
  const params = new URLSearchParams(disposition === "inline" ? { path, disposition } : { path });
  return `${filesScopeBasePath(scope)}/download?${params.toString()}`;
};

export const largeFilesPath = (scope: BackofficeResolvedScope): string =>
  `${filesScopeBasePath(scope)}/large-files`;

export function largeFileDownloadPath(scope: BackofficeResolvedScope, key: string): string {
  return `${largeFilesPath(scope)}/download?${new URLSearchParams({ key })}`;
}

export const largeFileUploadsPath = (scope: BackofficeContextScope): string =>
  `/api/files-scoped/${backofficeContextScopeRoutePath(scope)}/large-files/uploads`;

/**
 * Files' views, which the page switches between under its one tab. Large files have a view of
 * their own because the explorer's search never reaches them; it shows where large files are
 * stored, or while open.
 */
export function filesViews(
  scope: BackofficeScopeSelection,
  hasLargeFiles: boolean,
  pathname: string,
): SegmentedNavOption[] {
  const largeFilesTo = largeFilesPath(scope);
  const onLargeFiles = pathname === largeFilesTo;
  return [
    { id: "files", label: "Regular files", to: filesExplorerPath(scope), current: !onLargeFiles },
    ...(hasLargeFiles || onLargeFiles
      ? [{ id: "large-files", label: "Large files", to: largeFilesTo, current: onLargeFiles }]
      : []),
  ];
}
