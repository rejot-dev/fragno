import { LoadingLine } from "@fragno-private/design-system/feedback/loading-bar";
import { useNavigation } from "react-router";

/**
 * Runs a loading line along the bottom border of the header it is placed in while the router waits
 * on the next page, such as a scope whose Durable Object starts cold. The page keeps showing until
 * the next one loads, so without it a slow navigation looks like an ignored click.
 */
export function BackofficeNavigationProgress() {
  const navigation = useNavigation();
  if (navigation.state === "idle") {
    return null;
  }
  return (
    // Fades in only after a pause, so quick navigations never flash it. Reduced motion drops the
    // fade but keeps the pause, since it shortens durations and not delays.
    <div className="pointer-events-none absolute inset-x-0 bottom-0 opacity-100 transition-opacity delay-300 duration-150 starting:opacity-0">
      <LoadingLine label="Loading page" />
    </div>
  );
}
