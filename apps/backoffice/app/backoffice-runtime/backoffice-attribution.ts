import type { AutomationActor, AutomationActors } from "@leyway/api/v0/automation";
import type { BackofficeContextScope } from "@leyway/api/v0/shared/scope";

import { automationRouteFromActor } from "@/fragno/automation/authority";
import { AUTOMATION_SCHEDULE_ACTOR_TYPE } from "@/fragno/automation/route-triggers";

import { backofficeScopeFields } from "./backoffice-telemetry";

/**
 * Whose doing a piece of work is, for analytics. A person's own work counts as their activity. An
 * automation's does not: it names the person who set the automation up, when one did, without
 * making them look active each time it runs.
 */
export type BackofficeAttribution =
  | { kind: "person"; userId: string }
  | { kind: "automation"; ownerUserId: string | null };

/** Work nobody set up, such as a workflow we ship. */
export const UNOWNED_AUTOMATION: BackofficeAttribution = { kind: "automation", ownerUserId: null };

export type BackofficeAttributor = (actors: AutomationActors) => Promise<BackofficeAttribution>;

/** Reads who created a route; null for a route that is gone or one a package or app wrote. */
export type AutomationRouteCreatorLookup = (route: {
  scope: BackofficeContextScope;
  routeId: string;
}) => Promise<AutomationActors | null>;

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
 * Attributes work done in `scope` from the actors it ran with. A route never changes its creator,
 * so each route is looked up once per runtime; a failed lookup is tried again by the next run.
 */
export function createBackofficeAttributor(
  scope: BackofficeContextScope,
  lookupRouteCreator: AutomationRouteCreatorLookup,
): BackofficeAttributor {
  const owners = new Map<string, Promise<string | null>>();
  return async function attribute(actors) {
    const userId = actingUserId(actors);
    if (userId !== null) {
      return { kind: "person", userId };
    }
    const route = automationRouteOf(actors);
    if (route === null) {
      return UNOWNED_AUTOMATION;
    }
    // Identities from before actors named their route's scope act in the scope the route is in.
    const routeScope = route.routeScope ?? scope;
    const key = `${backofficeScopeFields(routeScope).scope}/${route.routeId}`;
    let owner = owners.get(key);
    if (!owner) {
      owner = lookupRouteCreator({ scope: routeScope, routeId: route.routeId }).then(
        (creators) => (creators === null ? null : actingUserId(creators)),
        // Attribution only describes the work, so a failed lookup never fails it.
        () => {
          owners.delete(key);
          return null;
        },
      );
      owners.set(key, owner);
    }
    return { kind: "automation", ownerUserId: await owner };
  };
}

/** The properties an attributed event carries; `user_id` and `owner_user_id` are never both set. */
export function backofficeAttributionProperties(attribution: BackofficeAttribution) {
  return attribution.kind === "person"
    ? { triggered_by: "person", user_id: attribution.userId, owner_user_id: null }
    : { triggered_by: "automation", user_id: null, owner_user_id: attribution.ownerUserId };
}
