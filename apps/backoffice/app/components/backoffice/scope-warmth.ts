import {
  backofficeRouteScopePath,
  type BackofficeRouteScope,
} from "@/backoffice-runtime/route-scope";

// An object stays started for a while after its last request, so one warming serves this long.
const WARM_FOR_MS = 60_000;
// An opened menu warms its first few scopes at once; the others warm as they are pointed at, so a
// person in many organizations does not start all of their objects by opening it.
const WARMED_ON_OPEN = 5;
// When each scope started warming. A request in flight counts, so it is not repeated; one that
// fails is forgotten, so the next chance retries it.
const warmedAt = new Map<string, number>();

/**
 * Starts the objects a scope's pages wait for, ahead of switching to it. Best effort: when it
 * fails, the switch only waits for them as it would have anyway.
 */
export function warmScope(scope: BackofficeRouteScope): void {
  const path = backofficeRouteScopePath(scope);
  const now = Date.now();
  const last = warmedAt.get(path);
  if (last !== undefined && now - last < WARM_FOR_MS) {
    return;
  }
  warmedAt.set(path, now);
  const forget = () => {
    if (warmedAt.get(path) === now) {
      warmedAt.delete(path);
    }
  };
  void fetch(`/backoffice/warm/${path}`, { method: "POST" }).then((response) => {
    if (!response.ok) {
      forget();
    }
  }, forget);
}

/**
 * Warms the first scopes a menu offers as it opens, since one of them is likely next. Opening it
 * is the cue rather than its rendering, which repeats while it stays open.
 */
export function warmScopesOnOpen(scopes: BackofficeRouteScope[]): void {
  for (const scope of scopes.slice(0, WARMED_ON_OPEN)) {
    warmScope(scope);
  }
}
