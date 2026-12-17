import type { BackofficeExecutionContext } from "@/backoffice-runtime/context";
import type { BackofficeObjectRegistry } from "@/backoffice-runtime/object-registry";

import { installedAppIdOfActors } from "./authority";

/**
 * Where an installed app's pages open Backoffice's sockets with a ticket: the origins it signs
 * people in on, its OAuth redirect URIs'. None for work through no app.
 */
export async function installedAppBrowserOrigins(
  objects: Pick<BackofficeObjectRegistry, "apps" | "auth">,
  execution: BackofficeExecutionContext,
): Promise<string[]> {
  const appId = installedAppIdOfActors(execution.actors);
  const app = appId === null ? null : await objects.apps.singleton().commands.getApp({ appId });
  const client = app
    ? await objects.auth.singleton().commands.getOAuthClientFacts({ clientId: app.oauthClientId })
    : null;
  return [...new Set(client?.redirectUris.map((uri) => new URL(uri).origin))];
}
