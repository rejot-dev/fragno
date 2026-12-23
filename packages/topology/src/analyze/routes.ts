import type { HttpRequest, HttpRoute } from "../model.ts";

export type RoutedEndpoint = { name: string; route: HttpRoute };

/**
 * The endpoints whose route an HTTP request reaches. A route's path is matched against the end of
 * the request's, since where it is mounted is a runtime value; of the routes that match, those
 * whose mount the rest of the path names win, then those that match more literal segments. More
 * than one left are all possible.
 */
export function matchRoutes(request: HttpRequest, endpoints: readonly RoutedEndpoint[]): string[] {
  const segments = split(request.path);
  const candidates = endpoints.flatMap(({ name, route }) => {
    if (request.method !== null && route.method !== request.method) {
      return [];
    }
    const pattern = split(route.path);
    const offset = segments.length - pattern.length;
    // A route mounted at the root, like a React Router route, matches the whole path.
    if (offset < 0 || (route.mount === "" && offset !== 0)) {
      return [];
    }
    const matches = pattern.every(
      (segment, index) => segment.startsWith(":") || segment === segments[offset + index],
    );
    if (!matches) {
      return [];
    }
    const mount = normalize(route.mount);
    const mounted =
      route.mount === "" ||
      segments.slice(0, offset).some((segment) => related(normalize(segment), mount));
    const literal = pattern.filter((segment) => !segment.startsWith(":")).length;
    // A route like `/` or `/:id` ends any path: without its mount, nothing says it is the one.
    return mounted || literal > 0 ? [{ name, mounted, literal }] : [];
  });
  const best = (candidate: { mounted: boolean; literal: number }) =>
    (candidate.mounted ? 1000 : 0) + candidate.literal;
  const top = Math.max(...candidates.map(best));
  return candidates.filter((candidate) => best(candidate) === top).map(({ name }) => name);
}

function split(path: string): string[] {
  return path.split("/").filter((segment) => segment.length > 0);
}

/** A mount's name as paths spell it: `github-app-fragment` mounts as `github-app` or `github`. */
function normalize(name: string): string {
  return name.toLowerCase().replace(/-?fragment$/, "");
}

function related(segment: string, mount: string): boolean {
  return (
    segment.length > 0 &&
    (segment === mount || mount.startsWith(`${segment}-`) || segment.startsWith(`${mount}-`))
  );
}
