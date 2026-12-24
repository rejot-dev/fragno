import { backofficePageColumnClassName } from "@leyway/design-system/navigation/tab-header";

/**
 * The content under a page's tab header. Its padding is the header row's, so the content lines up
 * with the first and last tabs.
 * Explorers and chats, which use every pixel, do not use it.
 */
export const backofficePageBodyClassName = `${backofficePageColumnClassName} p-pane`;

/**
 * Pulls a page body's child out to the body's edges by its padding, and pads it back in, so its
 * border runs the page's full width while its content keeps its place.
 */
export const backofficePageBleedClassName = "-mx-pane px-pane";
