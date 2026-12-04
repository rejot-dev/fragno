import type { Organization } from "../../workers/directory/directory";
import { organizationNotFound, requireOrganization } from "../organizations/access.server";

/**
 * The firm's client at `slug`, as the books are opened: Backoffice confirms the person reaches it,
 * and that the firm still manages it. A client moved to another firm, or no longer managed, is
 * not the firm's, whatever its ledger still holds; its books, which name what the firm's work was
 * about, are no longer the firm's to read.
 */
export async function requireFirmClient(
  request: Request,
  firmId: string,
  slug: string,
): Promise<Organization> {
  const { organization: client } = await requireOrganization(request, slug, "client");
  if (client.kind !== "client" || client.firmId !== firmId) {
    throw organizationNotFound();
  }
  return client;
}
