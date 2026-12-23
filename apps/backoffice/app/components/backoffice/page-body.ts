import { backofficePageColumnClassName } from "@leyway/design-system/navigation/tab-header";

/**
 * The content under a page's tab header. Its padding lines content up with the header's first tab.
 * Explorers and chats, which use every pixel, do not use it.
 */
export const backofficePageBodyClassName = `${backofficePageColumnClassName} p-space-150 sm:p-space-200`;

/**
 * Pulls a page body's child out to the body's edges by its padding, and pads it back in, so its
 * border runs the page's full width while its content keeps its place.
 */
export const backofficePageBleedClassName =
  "-mx-space-150 px-space-150 sm:-mx-space-200 sm:px-space-200";
