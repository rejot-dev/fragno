import type { BackofficeContextScope } from "@leyway/api/v0/shared/scope";
import type { ArtifactSiteServing } from "@leyway/design-system/artifacts/artifacts-view";
import { z } from "zod";

import { siteStoreForServing } from "@/artifacts/sites/assets.server";
import { publicSiteHost, siteHostOrigin, siteUrl } from "@/artifacts/sites/site-host-names";
import { runtimeSiteHosts } from "@/artifacts/sites/site-hosts.server";
import { isSitePath } from "@/artifacts/sites/site-path";
import type { BackofficeRuntimeServices } from "@/backoffice-runtime/runtime-services";
import { requireRouteScope } from "@/layouts/backoffice-shell-request.server";
import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

import type { Route } from "./+types/site-servings";
import { SITE_SERVINGS_LIMIT, type SiteServings } from "./site-servings-request";

/**
 * What each site the body names serves, by path. Builds are kept in R2, so the browser, which
 * lists the sites from its Upload replica, asks for them here.
 */
export async function action({ request, context }: Route.ActionArgs): Promise<SiteServings> {
  const { runtime } = context.get(BackofficeWorkerContext);
  const { scope } = requireRouteScope(context).execution;
  const sitePaths = z
    .array(z.string().refine(isSitePath))
    .max(SITE_SERVINGS_LIMIT)
    .safeParse(await request.json().catch(() => null));
  if (!sitePaths.success) {
    throw new Response(`The body must list at most ${SITE_SERVINGS_LIMIT} site paths.`, {
      status: 400,
    });
  }
  return await siteServings(runtime, scope, new Set(sitePaths.data));
}

async function siteServings(
  runtime: BackofficeRuntimeServices,
  scope: BackofficeContextScope,
  sitePaths: ReadonlySet<string>,
): Promise<SiteServings> {
  const sites = runtime.config.sites ? runtimeSiteHosts(runtime) : null;
  if (sites === null) {
    throw new Response("This deployment serves no sites.", { status: 404 });
  }
  // Asking for a scope's host claims one, so only a built site, which was served at it, asks.
  let host: Promise<string> | undefined;
  const serving = async (sitePath: string): Promise<ArtifactSiteServing> => {
    const read = await siteStoreForServing({
      runtime,
      scope,
      sitePath,
      cache: null,
    }).readPointer();
    switch (read.status) {
      case "none":
        return { kind: "unbuilt" };
      case "unreadable":
        return { kind: "unreadable", message: read.message };
      case "built": {
        const isPublic = read.pointer.served.public;
        const claimed = await (host ??= sites.hosts.hostFor(scope));
        const origin = siteHostOrigin(isPublic ? publicSiteHost(claimed) : claimed, sites.domain);
        return { kind: "built", public: isPublic, url: siteUrl(origin, sitePath) };
      }
      default:
        throw new Error("Unknown site pointer.", { cause: read satisfies never });
    }
  };
  return Object.fromEntries(
    await Promise.all(
      Array.from(sitePaths, async (sitePath) => [sitePath, await serving(sitePath)] as const),
    ),
  );
}
