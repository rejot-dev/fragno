/**
 * Sources named `package:<listingId>` belong to that listing's installation: a package publishes
 * what other parts of itself read, such as a site's free slots, and only its own routes may fire
 * them, so nothing else in the workspace can stand in for it.
 */
const PACKAGE_EVENT_SOURCE_PREFIX = "package:";

/** The listing whose installation alone fires events of the source, or null for any other source. */
export function packageOfEventSource(source: string): string | null {
  return source.startsWith(PACKAGE_EVENT_SOURCE_PREFIX)
    ? source.slice(PACKAGE_EVENT_SOURCE_PREFIX.length)
    : null;
}
