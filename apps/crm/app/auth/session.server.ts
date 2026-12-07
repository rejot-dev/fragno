import { env } from "cloudflare:workers";
import { redirect } from "react-router";

import type { SessionUser } from "../../workers/auth/auth";

export async function getSessionUser(request: Request): Promise<SessionUser | null> {
  return await env.AUTH.getByName("auth").getSessionUser(request.headers.get("cookie") ?? "");
}

/** The signed-in person. Without a session, they sign in and come back here. */
export async function requireUser(request: Request): Promise<SessionUser> {
  const user = await getSessionUser(request);
  if (!user) {
    const url = new URL(request.url);
    throw redirect(`/login?returnTo=${encodeURIComponent(url.pathname + url.search)}`);
  }
  return user;
}

/** The signed-in CRM admin; anyone else finds nothing here. */
export async function requireAdmin(request: Request): Promise<SessionUser> {
  const user = await requireUser(request);
  if (user.role !== "admin") {
    throw new Response("Not Found", { status: 404 });
  }
  return user;
}

/** A path on the CRM's own origin to continue to, or `/` for anything else. */
export function safeReturnTo(value: string | null): string {
  if (value === null || !value.startsWith("/")) {
    return "/";
  }
  const origin = new URL(env.CRM_BASE_URL).origin;
  const url = new URL(value, origin);
  // `/.//evil.test` resolves here but normalizes to `//evil.test`, which browsers read as a host.
  return url.origin === origin && !url.pathname.startsWith("//") ? url.pathname + url.search : "/";
}

/** Session cookies are SameSite=Lax; this also rejects same-site cross-origin submissions. */
export function assertSameOrigin(request: Request): void {
  if (request.headers.get("origin") !== new URL(env.CRM_BASE_URL).origin) {
    throw new Response("Cross-origin submissions are not allowed.", { status: 403 });
  }
}
