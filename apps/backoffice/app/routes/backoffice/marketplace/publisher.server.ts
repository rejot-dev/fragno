import type { MarketplaceOwner, MarketplaceVisibility } from "@leyway/api/v0/marketplace";
import type { BackofficeOrganizationContextScope } from "@leyway/api/v0/shared/scope";
import type { RouterContextProvider } from "react-router";

import type { BackofficeObjectRegistry } from "@/backoffice-runtime/object-registry";
import type { BackofficeMeData } from "@/fragno/auth/contracts";
import { marketplaceScopeForVisibility } from "@/fragno/marketplace/owner";
import {
  getBackofficeShellRequest,
  requireScopeSelection,
} from "@/layouts/backoffice-shell-request.server";

type MarketplaceOrganizationOwner = MarketplaceOwner & {
  scope: { kind: "org"; orgId: string };
};

export const marketplaceOwnerForOrganization = (
  me: BackofficeMeData,
  organizationId: string,
): MarketplaceOrganizationOwner | null => {
  const organization = me.organizations.find(
    ({ organization: candidate }) => candidate.id === organizationId,
  )?.organization;
  if (!organization || !me.user) {
    return null;
  }

  return {
    scope: { kind: "org", orgId: organization.id },
    publisherName: organization.name,
  };
};

/** Publisher pages manage listings in the Marketplace their visibility names. */
export const marketplaceForPublisher = (
  objects: BackofficeObjectRegistry,
  organization: BackofficeOrganizationContextScope,
  visibility: MarketplaceVisibility,
) => objects.marketplace.for(marketplaceScopeForVisibility(visibility, organization)).commands;

/**
 * The organization whose workspace the route is in, which publishes every listing managed there.
 * A `publisher` from the URL must name that same organization.
 */
export function requireWorkspacePublisher(
  context: Readonly<RouterContextProvider>,
  publisher: string | null,
): {
  organization: BackofficeMeData["organizations"][number]["organization"];
  owner: MarketplaceOrganizationOwner;
} {
  const { me } = getBackofficeShellRequest(context);
  const selection = requireScopeSelection(context);
  if (selection.kind !== "org") {
    throw new Response("Only organizations publish to the Marketplace.", { status: 404 });
  }
  const organization = me.organizations.find(
    ({ organization: candidate }) => candidate.id === selection.organization.id,
  )?.organization;
  const owner = marketplaceOwnerForOrganization(me, selection.organization.id);
  if (!organization || !owner || (publisher !== null && publisher !== `@${organization.slug}`)) {
    throw new Response("Not Found", { status: 404 });
  }
  return { organization, owner };
}
