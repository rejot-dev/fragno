import type {
  AutomationActor,
  AutomationActors,
  AutomationRouteSteward,
} from "@leyway/api/v0/automation";
import type { BackofficeContextScope } from "@leyway/api/v0/shared/scope";

import { AUTOMATION_SYSTEM_INITIATOR } from "@/fragno/automation/actors";
import { automationRouteFromActor } from "@/fragno/automation/authority";
import { AUTOMATION_SCHEDULE_ACTOR_TYPE } from "@/fragno/automation/route-triggers";

import { backofficeScopeFields } from "./backoffice-telemetry";

/**
 * What set off work that ran on its own:
 *
 * - `route`: a route the scope's members maintain, such as a schedule someone created.
 * - `package`: a route an installed Marketplace package maintains.
 * - `app`: a route an installed app wrote.
 * - `product`: work Backoffice does itself, such as a workflow we ship.
 * - `deleted_route`: a route that is gone, so nothing more is known about it.
 * - `unknown`: anything else, such as a service that names no route.
 */
export type BackofficeAutomationSource =
  | "route"
  | "package"
  | "app"
  | "product"
  | "deleted_route"
  | "unknown";

/**
 * Whose doing a piece of work is, for analytics. A person's own work counts as their activity. An
 * automation's does not: it names what set it off and the person who set that up, when one did,
 * without making them look active each time it runs.
 */
export type BackofficeAttribution =
  | { kind: "person"; userId: string }
  | { kind: "automation"; source: BackofficeAutomationSource; ownerUserId: string | null };

/** Work Backoffice does itself, such as a workflow we ship. */
export const PRODUCT_AUTOMATION: BackofficeAttribution = {
  kind: "automation",
  source: "product",
  ownerUserId: null,
};

export type BackofficeAttributor = (actors: AutomationActors) => Promise<BackofficeAttribution>;

/** Who maintains a route and who created it; null for a route that is gone. */
export type AutomationRouteProvenance = {
  steward: AutomationRouteSteward;
  createdByActors: AutomationActors | null;
};

export type AutomationRouteProvenanceLookup = (route: {
  scope: BackofficeContextScope;
  routeId: string;
}) => Promise<AutomationRouteProvenance | null>;

const ROUTE_PROVENANCE_LIFETIME_MS = 5 * 60 * 1000;

const ROUTE_SOURCE = {
  members: "route",
  package: "package",
  app: "app",
} as const satisfies Record<AutomationRouteSteward["kind"], BackofficeAutomationSource>;

function userIdOf(actor: AutomationActor | null): string | null {
  return actor?.scope === "internal" && actor.type === "user" ? actor.id : null;
}

/**
 * The person the work is done for. A principal that is not a person, such as a route's own
 * identity, means the work runs on its own, whoever's event set it off.
 */
function actingUserId(actors: AutomationActors): string | null {
  return actors.principal === null ? userIdOf(actors.initiator) : userIdOf(actors.principal);
}

/** The route the work runs for: the one it acts as, or the one whose schedule started it. */
function automationRouteOf(
  actors: AutomationActors,
): { routeId: string; routeScope: BackofficeContextScope | null } | null {
  for (const actor of [...(actors.principal ? [actors.principal] : []), ...actors.delegation]) {
    if (actor.role === "assistant") {
      continue;
    }
    const route = automationRouteFromActor(actor);
    if (route) {
      return route;
    }
  }
  const { initiator } = actors;
  return initiator.scope === "internal" && initiator.type === AUTOMATION_SCHEDULE_ACTOR_TYPE
    ? { routeId: initiator.id, routeScope: null }
    : null;
}

/**
 * Attributes work done in `scope` from the actors it ran with. A route is looked up at most once
 * every few minutes per runtime: a package can take a route over, and a deleted route's ID can be
 * used again, so an answer is not kept for good. A failed lookup is tried again by the next run.
 */
export function createBackofficeAttributor(
  scope: BackofficeContextScope,
  lookupRouteProvenance: AutomationRouteProvenanceLookup,
): BackofficeAttributor {
  type Origin = { source: BackofficeAutomationSource; ownerUserId: string | null };
  const origins = new Map<string, { origin: Promise<Origin>; expiresAt: number }>();
  return async function attribute(actors) {
    const userId = actingUserId(actors);
    if (userId !== null) {
      return { kind: "person", userId };
    }
    const route = automationRouteOf(actors);
    if (route === null) {
      // The system acting for nobody is Backoffice's own work.
      return actors.principal === null && actors.initiator.type === AUTOMATION_SYSTEM_INITIATOR.type
        ? PRODUCT_AUTOMATION
        : { kind: "automation", source: "unknown", ownerUserId: null };
    }
    // Identities from before actors named their route's scope act in the scope the route is in.
    const routeScope = route.routeScope ?? scope;
    const key = `${backofficeScopeFields(routeScope).scope}/${route.routeId}`;
    const known = origins.get(key);
    let origin = known && known.expiresAt > Date.now() ? known.origin : null;
    if (!origin) {
      origin = lookupRouteProvenance({ scope: routeScope, routeId: route.routeId }).then(
        (provenance): Origin =>
          provenance === null
            ? { source: "deleted_route", ownerUserId: null }
            : {
                source: ROUTE_SOURCE[provenance.steward.kind],
                ownerUserId:
                  provenance.createdByActors === null
                    ? null
                    : actingUserId(provenance.createdByActors),
              },
        // Attribution only describes the work, so a failed lookup never fails it.
        (): Origin => {
          origins.delete(key);
          return { source: "unknown", ownerUserId: null };
        },
      );
      origins.set(key, { origin, expiresAt: Date.now() + ROUTE_PROVENANCE_LIFETIME_MS });
    }
    return { kind: "automation", ...(await origin) };
  };
}

/**
 * The properties an attributed event carries. `user_id` and `owner_user_id` are never both set, and
 * `automation_source` is null for a person's work.
 */
export function backofficeAttributionProperties(attribution: BackofficeAttribution) {
  return attribution.kind === "person"
    ? {
        triggered_by: "person",
        user_id: attribution.userId,
        owner_user_id: null,
        automation_source: null,
      }
    : {
        triggered_by: "automation",
        user_id: null,
        owner_user_id: attribution.ownerUserId,
        automation_source: attribution.source,
      };
}
