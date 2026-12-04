import { canManage } from "../../workers/directory/membership";
import { requireOrganization } from "../organizations/access.server";

/**
 * The client whose usage a page shows, for its owners and admins: what its assistants cost is the
 * client's money, which its other members do not manage.
 */
export async function requireClientUsage(request: Request, slug: string) {
  const { organization, roles } = await requireOrganization(request, slug, "client");
  if (!canManage(roles)) {
    throw new Response("Only owners and admins see what the workspace's AI cost.", {
      status: 403,
    });
  }
  return organization;
}
